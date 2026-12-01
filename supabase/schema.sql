-- Project Planner: database for accounts, sharing and live sync.
-- Paste this whole file into Supabase → SQL Editor → New query → Run. It is safe to run again.

begin;

-- ───────────── tables ─────────────
create table if not exists public.projects (
  id          text primary key,
  owner       uuid not null default auth.uid() references auth.users on delete cascade,
  data        jsonb not null default '{}',      -- shared project details
  deleted     boolean not null default false,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);

create table if not exists public.members (
  project_id  text not null references public.projects on delete cascade,
  id          text not null,                     -- used by tasks/checklist "assigned to"
  email       text not null,
  user_id     uuid references auth.users on delete set null,
  name        text,
  role        text not null check (role in ('owner', 'editor', 'viewer')),
  sees_budget boolean not null default false,
  note        text,
  created_at  timestamptz not null default now(),
  primary key (project_id, id),
  unique (project_id, email)
);

create table if not exists public.entities (
  project_id  text not null references public.projects on delete cascade,
  id          text not null,
  kind        text not null check (kind in ('expense', 'task', 'item', 'guest', 'activity')),
  data        jsonb not null,
  deleted     boolean not null default false,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  primary key (project_id, id)
);
create index if not exists entities_project_idx on public.entities (project_id);
create index if not exists members_user_idx on public.members (user_id);
create index if not exists members_email_idx on public.members (lower(email));

alter table public.members alter column sees_budget set default false;

-- Keep shared rows free of budget values, including in Realtime payloads.
create table if not exists public.project_finances (
  project_id text primary key references public.projects(id) on delete cascade deferrable initially deferred,
  budget jsonb not null
);
create table if not exists public.item_finances (
  project_id text not null,
  id text not null,
  data jsonb not null default '{}',
  primary key (project_id, id),
  foreign key (project_id, id) references public.entities(project_id, id) on delete cascade deferrable initially deferred
);

-- ───────────── helpers ─────────────
create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- The signed-in person's role in a project: 'owner', 'editor', 'viewer' or null.
create or replace function public.project_role(pid text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from projects p where p.id = pid and p.owner = auth.uid()) then 'owner'
    else (select m.role from members m
          where m.project_id = pid and m.user_id = auth.uid()
          order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end limit 1)
  end
$$;

create or replace function public.can_see_budget(pid text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.project_role(pid) = 'owner' or exists (
    select 1 from members m
    where m.project_id = pid and m.sees_budget
      and m.user_id = auth.uid())
$$;

-- A version marker prevents older clients from overwriting private values they no longer receive.
create or replace function public.save_project_finances() returns trigger
language plpgsql security definer set search_path = public as $$
declare existing_owner uuid;
begin
  if new.data ? 'budget' then
    if auth.uid() is not null then
      select owner into existing_owner from public.projects where id = new.id;
      if existing_owner is null then
        if new.owner is distinct from auth.uid() then raise exception 'Permission denied for project budget'; end if;
      elsif public.can_see_budget(new.id) is not true
        or coalesce(public.project_role(new.id), '') not in ('owner', 'editor') then
        raise exception 'Permission denied for project budget';
      end if;
      if new.data ->> '_budgetVersion' is distinct from '1' then
        raise exception 'Update Plot before changing budget information';
      end if;
    end if;
    insert into public.project_finances(project_id, budget) values (new.id, new.data -> 'budget')
      on conflict (project_id) do update set budget = excluded.budget;
  end if;
  new.data := new.data - 'budget' - '_budgetVersion';
  return new;
end $$;

create or replace function public.save_item_finances() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'item' then
    if new.data ?| array['price', 'rate', 'expenseId'] then
      if auth.uid() is not null then
        if public.can_see_budget(new.project_id) is not true
          or coalesce(public.project_role(new.project_id), '') not in ('owner', 'editor') then
          raise exception 'Permission denied for shopping prices';
        end if;
        if new.data ->> '_budgetVersion' is distinct from '1' then
          raise exception 'Update Plot before changing shopping prices';
        end if;
      end if;
      insert into public.item_finances(project_id, id, data)
        values (new.project_id, new.id, jsonb_strip_nulls(jsonb_build_object(
          'price', new.data -> 'price', 'rate', new.data -> 'rate', 'expenseId', new.data -> 'expenseId')))
        on conflict (project_id, id) do update set data = excluded.data;
    end if;
    new.data := new.data - 'price' - 'rate' - 'expenseId' - '_budgetVersion';
  end if;
  return new;
end $$;

-- Keep linked budget entries in sync without exposing prices to editors.
create or replace function public.sync_private_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare expense_id text;
begin
  if new.kind <> 'item' or auth.uid() is null then return new; end if;
  if new.deleted is not distinct from old.deleted
    and new.data -> 'name' is not distinct from old.data -> 'name'
    and new.data -> 'store' is not distinct from old.data -> 'store'
    and new.data -> 'bought' is not distinct from old.data -> 'bought' then return new; end if;
  select data ->> 'expenseId' into expense_id from public.item_finances
    where project_id = new.project_id and id = new.id;
  if expense_id is null then return new; end if;
  if new.deleted then
    if public.can_see_budget(new.project_id) is true then return new; end if;
    update public.entities set data = data - 'itemId'
      where project_id = new.project_id and id = expense_id and kind = 'expense' and data ->> 'itemId' = new.id;
    delete from public.item_finances where project_id = new.project_id and id = new.id;
  else
    update public.entities set data = data || jsonb_build_object(
      'name', new.data ->> 'name',
      'status', case when new.data -> 'bought' = 'true'::jsonb then 'paid' else 'unpaid' end,
      'vendor', coalesce(nullif(new.data ->> 'store', ''), data ->> 'vendor', ''))
      where project_id = new.project_id and id = expense_id and kind = 'expense' and not deleted
        and data ->> 'itemId' = new.id
        and (data ->> 'name' is distinct from new.data ->> 'name'
          or data ->> 'status' is distinct from case when new.data -> 'bought' = 'true'::jsonb then 'paid' else 'unpaid' end
          or data ->> 'vendor' is distinct from coalesce(nullif(new.data ->> 'store', ''), data ->> 'vendor', ''));
  end if;
  return new;
end $$;

-- Migrate existing data atomically without sending change notifications for the migration.
lock table public.projects, public.entities, public.project_finances, public.item_finances in share row exclusive mode;
create temporary table plot_privacy_triggers on commit drop as
  select c.relname as table_name, t.tgname as trigger_name, t.tgenabled
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and (c.relname, t.tgname) in (
    ('projects', 'projects_push'), ('entities', 'entities_push'),
    ('project_finances', 'project_finances_push'), ('item_finances', 'item_finances_push'))
    and t.tgenabled <> 'D';
do $$ declare t record; begin
  for t in select * from plot_privacy_triggers loop
    execute format('alter table public.%I disable trigger %I', t.table_name, t.trigger_name);
  end loop;
end $$;

insert into public.project_finances(project_id, budget)
  select id, data -> 'budget' from public.projects where data ? 'budget'
  on conflict (project_id) do nothing;
insert into public.item_finances(project_id, id, data)
  select project_id, id, jsonb_strip_nulls(jsonb_build_object(
    'price', data -> 'price', 'rate', data -> 'rate', 'expenseId', data -> 'expenseId'))
  from public.entities where kind = 'item' and data ?| array['price', 'rate', 'expenseId']
  on conflict (project_id, id) do nothing;
set constraints all immediate;
update public.projects set data = data - 'budget' - '_budgetVersion' where data ?| array['budget', '_budgetVersion'];
update public.entities set data = data - 'price' - 'rate' - 'expenseId' - '_budgetVersion'
  where kind = 'item' and data ?| array['price', 'rate', 'expenseId', '_budgetVersion'];

drop trigger if exists projects_save_finances on public.projects;
create trigger projects_save_finances before insert or update on public.projects
  for each row execute function public.save_project_finances();
drop trigger if exists items_save_finances on public.entities;
create trigger items_save_finances before insert or update on public.entities
  for each row execute function public.save_item_finances();
drop trigger if exists items_sync_private on public.entities;
create trigger items_sync_private after update on public.entities
  for each row execute function public.sync_private_item();
do $$ declare t record; begin
  for t in select * from plot_privacy_triggers loop
    execute format('alter table public.%I enable %s trigger %I', t.table_name,
      case t.tgenabled when 'A' then 'always' when 'R' then 'replica' else '' end, t.trigger_name);
  end loop;
end $$;

-- Keep the display name current for memberships already accepted.
create or replace function public.claim_invites(display_name text default null) returns void
language sql security definer set search_path = public as $$
  update members set name = coalesce(nullif(display_name, ''), name)
  where user_id = auth.uid() and auth.uid() is not null;
$$;

-- Pending invitees can see only the information needed to decide whether to join.
create or replace function public.pending_invites()
returns table (project_id text, member_id text, project_name text, role text, sees_budget boolean)
language sql stable security definer set search_path = public as $$
  select m.project_id, m.id, coalesce(p.data ->> 'name', 'Untitled project'), m.role, m.sees_budget
  from members m join projects p on p.id = m.project_id
  where auth.uid() is not null and public.my_email() <> ''
    and lower(m.email) = public.my_email() and m.user_id is null and not p.deleted;
$$;

create or replace function public.accept_invite(pid text, member_id text, display_name text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update members m set user_id = auth.uid(), name = coalesce(nullif(display_name, ''), m.name)
  where m.project_id = pid and m.id = member_id and m.user_id is null
    and auth.uid() is not null and public.my_email() <> '' and lower(m.email) = public.my_email()
    and exists (select 1 from projects p where p.id = m.project_id and not p.deleted);
  if not found then raise exception 'Invitation is no longer available'; end if;
end $$;

-- An owner editing a stale member row must not undo an acceptance.
create or replace function public.preserve_member_user() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and public.project_role(old.project_id) = 'owner'
    and old.user_id is not null and new.user_id is null and lower(new.email) = lower(old.email) then
    new.user_id := old.user_id;
  end if;
  return new;
end $$;
drop trigger if exists members_preserve_user on public.members;
create trigger members_preserve_user before update on public.members for each row execute function public.preserve_member_user();

create or replace function public.touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- Editors may change a project's details, but only the owner can delete it or hand it over.
create or replace function public.protect_project() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner <> old.owner then raise exception 'Only the owner can change the owner'; end if;
  if new.deleted <> old.deleted and old.owner <> auth.uid() then
    raise exception 'Only the owner can delete this project';
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists projects_protect on public.projects;
create trigger projects_protect before update on public.projects for each row execute function public.protect_project();
drop trigger if exists entities_touch on public.entities;
create trigger entities_touch before update on public.entities for each row execute function public.touch();

-- ───────────── access rules ─────────────
alter table public.projects enable row level security;
alter table public.members  enable row level security;
alter table public.entities enable row level security;
alter table public.project_finances enable row level security;
alter table public.item_finances enable row level security;

revoke all on public.project_finances, public.item_finances from public, anon, authenticated;
grant select on public.project_finances, public.item_finances to authenticated;
drop policy if exists "see allowed project finances" on public.project_finances;
create policy "see allowed project finances" on public.project_finances for select to authenticated
  using (public.can_see_budget(project_id));
drop policy if exists "see allowed item finances" on public.item_finances;
create policy "see allowed item finances" on public.item_finances for select to authenticated
  using (public.can_see_budget(project_id));

drop policy if exists "see projects I belong to" on public.projects;
create policy "see projects I belong to" on public.projects for select to authenticated
  using (owner = auth.uid() or public.project_role(id) is not null);
drop policy if exists "create my own projects" on public.projects;
create policy "create my own projects" on public.projects for insert to authenticated
  with check (owner = auth.uid());
drop policy if exists "owners and editors update projects" on public.projects;
create policy "owners and editors update projects" on public.projects for update to authenticated
  using (public.project_role(id) in ('owner', 'editor'));
drop policy if exists "owners delete projects" on public.projects;
create policy "owners delete projects" on public.projects for delete to authenticated
  using (owner = auth.uid());

drop policy if exists "see people in my projects" on public.members;
create policy "see people in my projects" on public.members for select to authenticated
  using (public.project_role(project_id) is not null or
    (user_id is null and public.my_email() <> '' and lower(email) = public.my_email()));
drop policy if exists "owners add people" on public.members;
create policy "owners add people" on public.members for insert to authenticated
  with check (public.project_role(project_id) = 'owner' and (role <> 'owner' or lower(email) = public.my_email()));
drop policy if exists "owners change people" on public.members;
create policy "owners change people" on public.members for update to authenticated
  using (public.project_role(project_id) = 'owner')
  with check (role <> 'owner' or lower(email) = public.my_email());
drop policy if exists "owners remove people" on public.members;
create policy "owners remove people" on public.members for delete to authenticated
  using (public.project_role(project_id) = 'owner' and lower(email) <> public.my_email());

-- Budget lines are hidden from people the owner has switched "Can see the budget" off for.
drop policy if exists "see project items" on public.entities;
create policy "see project items" on public.entities for select to authenticated
  using (public.project_role(project_id) is not null
    and (kind <> 'expense' or public.can_see_budget(project_id))
    and (kind <> 'activity' or data -> 'budgetPrivate' = 'false'::jsonb or public.can_see_budget(project_id)));
drop policy if exists "owners and editors add items" on public.entities;
create policy "owners and editors add items" on public.entities for insert to authenticated
  with check (public.project_role(project_id) in ('owner', 'editor')
    and (kind <> 'expense' or public.can_see_budget(project_id))
    and (kind <> 'activity' or data -> 'budgetPrivate' = 'false'::jsonb or public.can_see_budget(project_id)));
drop policy if exists "owners and editors change items" on public.entities;
create policy "owners and editors change items" on public.entities for update to authenticated
  using (public.project_role(project_id) in ('owner', 'editor')
    and (kind <> 'expense' or public.can_see_budget(project_id))
    and (kind <> 'activity' or data -> 'budgetPrivate' = 'false'::jsonb or public.can_see_budget(project_id)))
  with check (public.project_role(project_id) in ('owner', 'editor')
    and (kind <> 'expense' or public.can_see_budget(project_id))
    and (kind <> 'activity' or data -> 'budgetPrivate' = 'false'::jsonb or public.can_see_budget(project_id)));

grant select, insert, update, delete on public.projects, public.members, public.entities to authenticated;
grant execute on function public.claim_invites(text), public.project_role(text), public.can_see_budget(text), public.my_email() to authenticated;
revoke all on function public.pending_invites(), public.accept_invite(text, text, text) from public;
grant execute on function public.pending_invites(), public.accept_invite(text, text, text) to authenticated;

-- ───────────── live updates ─────────────
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.projects; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.members;  exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.entities; exception when duplicate_object then null; end;
  end if;
end $$;

-- ───────────── receipt photos ─────────────
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false) on conflict (id) do nothing;
  end if;
end $$;

-- Files are stored as <project id>/<file>; access follows the project's budget rules.
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    drop policy if exists "receipts read" on storage.objects;
    create policy "receipts read" on storage.objects for select to authenticated
      using (bucket_id = 'receipts' and public.can_see_budget((storage.foldername(name))[1]));
    drop policy if exists "receipts write" on storage.objects;
    create policy "receipts write" on storage.objects for insert to authenticated
      with check (bucket_id = 'receipts' and public.project_role((storage.foldername(name))[1]) in ('owner', 'editor')
                  and public.can_see_budget((storage.foldername(name))[1]));
  end if;
end $$;

commit;
