-- Run after schema.sql. See SETUP.md for Vault secrets, the Edge Function and VAPID keys.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  check (coalesce(subscription ->> 'endpoint' = endpoint and jsonb_typeof(subscription -> 'keys') = 'object', false))
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "manage my push subscriptions" on public.push_subscriptions;
create policy "manage my push subscriptions" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, delete on public.push_subscriptions to service_role;

create table if not exists public.push_events (
  id bigint generated always as identity primary key,
  project_id text not null,
  actor uuid,
  kind text not null check (kind in ('invite', 'change')),
  member_id text,
  entity_kind text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
alter table public.push_events enable row level security;
revoke all on public.push_events from anon, authenticated;

-- Only the service-role Edge Function can claim a job or see its recipients.
create or replace function public.claim_push_event(event_id bigint) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare ev public.push_events%rowtype; recipients jsonb;
begin
  update public.push_events set claimed_at = now()
  where id = event_id and (claimed_at is null or claimed_at < now() - interval '5 minutes')
    and created_at > now() - interval '1 day'
  returning * into ev;
  if not found then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'subscription', s.subscription)), '[]'::jsonb) into recipients
  from public.push_subscriptions s
  where s.user_id is distinct from ev.actor and (
    (ev.kind = 'invite' and exists (
      select 1 from public.members m join public.projects p on p.id = m.project_id
      join auth.users u on lower(u.email) = lower(m.email)
      where m.project_id = ev.project_id and m.id = ev.member_id
        and m.user_id is null and not p.deleted and u.id = s.user_id
    )) or
    (ev.kind = 'change' and (
      exists (select 1 from public.projects p where p.id = ev.project_id and p.owner = s.user_id)
      or exists (select 1 from public.members m where m.project_id = ev.project_id
        and m.user_id = s.user_id and (ev.entity_kind is distinct from 'expense' or m.sees_budget))
    ))
  );
  return jsonb_build_object('kind', ev.kind, 'subscriptions', recipients);
end $$;

create or replace function public.finish_push_event(event_id bigint, succeeded boolean) returns void
language sql security definer set search_path = public as $$
  delete from public.push_events where id = event_id and succeeded;
  update public.push_events set claimed_at = null where id = event_id and not succeeded;
$$;
revoke all on function public.claim_push_event(bigint), public.finish_push_event(bigint, boolean) from public, anon, authenticated;
grant execute on function public.claim_push_event(bigint), public.finish_push_event(bigint, boolean) to service_role;

-- Vault keeps the webhook credential out of the database trigger and source code.
create or replace function public.dispatch_push_event(event_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare endpoint text; secret text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'plot_push_url' limit 1;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'plot_push_secret' limit 1;
  if endpoint is null or secret is null then
    raise warning 'Plot push is not configured in Vault';
    return;
  end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || secret),
    body := jsonb_build_object('event_id', event_id), timeout_milliseconds := 10000);
exception when others then
  raise warning 'Plot push dispatch failed: %', sqlerrm;
end $$;

create or replace function public.dispatch_new_push_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.dispatch_push_event(new.id);
  return new;
end $$;
drop trigger if exists dispatch_new_push_event on public.push_events;
create trigger dispatch_new_push_event after insert on public.push_events for each row execute function public.dispatch_new_push_event();

create or replace function public.retry_push_events() returns void
language plpgsql security definer set search_path = public as $$
declare event record;
begin
  delete from public.push_events where created_at < now() - interval '1 day';
  for event in select id from public.push_events where created_at < now() - interval '1 minute'
    and (claimed_at is null or claimed_at < now() - interval '5 minutes') order by id limit 100
  loop
    perform public.dispatch_push_event(event.id);
  end loop;
end $$;
revoke all on function public.dispatch_push_event(bigint), public.retry_push_events() from public, anon, authenticated;
select cron.schedule('plot-push-retry', '* * * * *', 'select public.retry_push_events()');

create or replace function public.queue_project_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid text; member text; entity text;
begin
  if tg_table_name = 'projects' then
    if tg_op <> 'UPDATE' or (new.data is not distinct from old.data and new.deleted is not distinct from old.deleted) then return new; end if;
    pid := new.id;
  elsif tg_table_name = 'entities' then
    if new.kind = 'activity' then return new; end if;
    if tg_op = 'UPDATE' and new.data is not distinct from old.data and new.deleted is not distinct from old.deleted then return new; end if;
    pid := new.project_id; entity := new.kind;
  else
    if tg_op = 'DELETE' then pid := old.project_id; member := old.id;
    else pid := new.project_id; member := new.id; end if;
    if tg_op = 'INSERT' then
      if new.role = 'owner' then return new; end if;
      if new.user_id is null then
        insert into public.push_events(project_id, actor, kind, member_id) values (pid, auth.uid(), 'invite', member);
      end if;
    elsif tg_op = 'UPDATE' and new.role is not distinct from old.role and new.sees_budget is not distinct from old.sees_budget
      and new.user_id is not distinct from old.user_id then
      return new;
    end if;
  end if;
  insert into public.push_events(project_id, actor, kind, member_id, entity_kind) values (pid, auth.uid(), 'change', member, entity);
  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;
drop trigger if exists projects_push on public.projects;
create trigger projects_push after update on public.projects for each row execute function public.queue_project_push();
drop trigger if exists entities_push on public.entities;
create trigger entities_push after insert or update on public.entities for each row execute function public.queue_project_push();
drop trigger if exists members_push on public.members;
create trigger members_push after insert or update or delete on public.members for each row execute function public.queue_project_push();

create or replace function public.queue_finance_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if tg_table_name = 'project_finances' then
      if new.budget is not distinct from old.budget then return new; end if;
    elsif tg_table_name = 'item_finances' then
      if new.data is not distinct from old.data then return new; end if;
    end if;
  end if;
  insert into public.push_events(project_id, actor, kind, entity_kind)
    values (new.project_id, auth.uid(), 'change', 'expense');
  return new;
end $$;
drop trigger if exists project_finances_push on public.project_finances;
create trigger project_finances_push after insert or update on public.project_finances
  for each row execute function public.queue_finance_push();
drop trigger if exists item_finances_push on public.item_finances;
create trigger item_finances_push after insert or update on public.item_finances
  for each row execute function public.queue_finance_push();
