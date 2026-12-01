-- Project Planner: database for accounts, sharing and live sync.
-- Paste this whole file into Supabase → SQL Editor → New query → Run. It is safe to run again.

-- ───────────── tables ─────────────
create table if not exists public.projects (
  id          text primary key,
  owner       uuid not null default auth.uid() references auth.users on delete cascade,
  data        jsonb not null default '{}',      -- name, date, budget, currency, categories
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
  sees_budget boolean not null default true,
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

-- ───────────── helpers ─────────────
create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- The signed-in person's role in a project: 'owner', 'editor', 'viewer' or null.
create or replace function public.project_role(pid text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from projects p where p.id = pid and p.owner = auth.uid()) then 'owner'
    else (select m.role from members m
          where m.project_id = pid and (m.user_id = auth.uid() or lower(m.email) = public.my_email())
          order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end limit 1)
  end
$$;

create or replace function public.can_see_budget(pid text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.project_role(pid) = 'owner' or exists (
    select 1 from members m
    where m.project_id = pid and m.sees_budget
      and (m.user_id = auth.uid() or lower(m.email) = public.my_email()))
$$;

-- Link invites sent to my email to my account, and keep my display name current.
create or replace function public.claim_invites(display_name text default null) returns void
language sql security definer set search_path = public as $$
  update members set user_id = auth.uid(), name = coalesce(nullif(display_name, ''), name)
  where lower(email) = public.my_email() and auth.uid() is not null;
$$;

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
  using (public.project_role(project_id) is not null);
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
  using (public.project_role(project_id) is not null and (kind <> 'expense' or public.can_see_budget(project_id)));
drop policy if exists "owners and editors add items" on public.entities;
create policy "owners and editors add items" on public.entities for insert to authenticated
  with check (public.project_role(project_id) in ('owner', 'editor') and (kind <> 'expense' or public.can_see_budget(project_id)));
drop policy if exists "owners and editors change items" on public.entities;
create policy "owners and editors change items" on public.entities for update to authenticated
  using (public.project_role(project_id) in ('owner', 'editor') and (kind <> 'expense' or public.can_see_budget(project_id)));

grant select, insert, update, delete on public.projects, public.members, public.entities to authenticated;
grant execute on function public.claim_invites(text), public.project_role(text), public.can_see_budget(text), public.my_email() to authenticated;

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
