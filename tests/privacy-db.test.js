'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); }
catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND' || !e.message.includes("'@electric-sql/pglite'")) throw e;
}

test('database migration and budget permissions protect existing and new data', {
  skip: PGlite ? false : 'Install @electric-sql/pglite to run PostgreSQL privacy tests',
}, async () => {
  const db = new PGlite();
  const owner = '00000000-0000-0000-0000-000000000001';
  const editor = '00000000-0000-0000-0000-000000000002';
  const viewer = '00000000-0000-0000-0000-000000000003';
  async function as(id) {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await db.exec('set role authenticated');
  }
  const rows = async sql => (await db.query(sql)).rows;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      grant usage on schema public, auth, storage to authenticated, service_role;
      create table auth.users(id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create table storage.buckets(id text primary key, name text, public boolean);
      create table storage.objects(bucket_id text, name text);
      create function storage.foldername(text) returns text[] language sql immutable as $$ select string_to_array($1, '/') $$;
      alter table storage.objects enable row level security;
      grant select, insert on storage.objects to authenticated;
      create table public.projects (
        id text primary key, owner uuid not null default auth.uid() references auth.users,
        data jsonb not null default '{}', deleted boolean not null default false,
        updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
      );
      create table public.members (
        project_id text not null references public.projects on delete cascade, id text not null,
        email text not null, user_id uuid references auth.users on delete set null, name text,
        role text not null, sees_budget boolean not null default true, note text,
        created_at timestamptz not null default now(), primary key(project_id,id), unique(project_id,email)
      );
      create table public.entities (
        project_id text not null references public.projects on delete cascade, id text not null,
        kind text not null, data jsonb not null, deleted boolean not null default false,
        updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
        primary key(project_id,id)
      );
      create table public.migration_notifications(id integer generated always as identity);
      create function public.fake_push() returns trigger language plpgsql security definer as $$
        begin insert into public.migration_notifications default values; return new; end $$;
      create trigger projects_push after update on public.projects for each row execute function public.fake_push();
      create trigger entities_push after update on public.entities for each row execute function public.fake_push();
    `);
    await db.query('insert into auth.users values ($1,$2),($3,$4),($5,$6)',
      [owner, 'owner@example.test', editor, 'editor@example.test', viewer, 'viewer@example.test']);
    await db.query(`insert into public.projects(id,owner,data) values ('p',$1,'{"name":"Private","budget":123456,"currency":"USD"}')`, [owner]);
    await db.query(`insert into public.members(project_id,id,email,user_id,role,sees_budget) values
      ('p','editor','editor@example.test',$1,'editor',false),('p','viewer','viewer@example.test',$2,'viewer',false)`, [editor, viewer]);
    await db.exec(`
      insert into public.entities(project_id,id,kind,data) values
        ('p','i','item','{"id":"i","name":"Chairs","store":"Shop","bought":false,"price":987.65,"rate":1,"expenseId":"e"}'),
        ('p','e','expense','{"id":"e","itemId":"i","name":"Chairs","amount":987.65,"status":"unpaid"}'),
        ('p','old','activity','{"id":"old","text":"Added private expense"}'),
        ('p','shared','activity','{"id":"shared","text":"Added task","budgetPrivate":false}');
      insert into storage.objects values ('receipts','p/receipt.jpg');
    `);

    const schema = fs.readFileSync('supabase/schema.sql', 'utf8');
    await db.exec(schema);
    assert.equal((await rows('select * from public.migration_notifications')).length, 0);
    assert.equal((await rows("select tgenabled from pg_trigger where tgname='projects_push'"))[0].tgenabled, 'O');
    await db.exec(schema);
    assert.equal((await rows("select budget from public.project_finances where project_id='p'"))[0].budget, 123456);

    await as(editor);
    let project = (await rows("select data from public.projects where id='p'"))[0].data;
    let item = (await rows("select data from public.entities where id='i'"))[0].data;
    assert.equal('budget' in project, false);
    for (const field of ['price', 'rate', 'expenseId']) assert.equal(field in item, false);
    assert.equal((await rows('select * from public.project_finances')).length, 0);
    assert.equal((await rows('select * from public.item_finances')).length, 0);
    assert.deepEqual((await rows("select id from public.entities where kind='activity'")).map(r => r.id), ['shared']);
    assert.equal((await rows("select * from public.entities where kind='expense'")).length, 0);
    assert.equal((await rows('select * from storage.objects')).length, 0);
    await assert.rejects(db.exec("insert into public.project_finances values ('p','999')"), /permission denied/i);
    await assert.rejects(db.exec(`update public.projects set data='{"name":"P","budget":1,"_budgetVersion":1}' where id='p'`), /permission denied/i);
    await assert.rejects(db.exec(`update public.entities set data='{"name":"Chairs","price":1,"_budgetVersion":1}' where project_id='p' and id='i'`), /permission denied/i);
    await assert.rejects(db.exec(`insert into public.entities(project_id,id,kind,data)
      values ('p','private','activity','{"text":"private","budgetPrivate":true}')`), /row-level security/i);
    await assert.rejects(db.exec(`insert into public.entities(project_id,id,kind,data)
      values ('p','legacy','activity','{"text":"legacy"}')`), /row-level security/i);
    await assert.rejects(db.exec(`update public.entities set kind='expense' where project_id='p' and id='shared'`), /row-level security/i);

    await as(owner);
    await assert.rejects(db.exec(`update public.projects set data='{"name":"P","budget":1}' where id='p'`), /Update Plot/);
    await assert.rejects(db.exec(`update public.entities set data='{"name":"Chairs","price":1}' where project_id='p' and id='i'`), /Update Plot/);
    await db.exec("update public.members set sees_budget=true where project_id='p' and id='viewer'");
    await as(viewer);
    assert.equal((await rows('select budget from public.project_finances'))[0].budget, 123456);
    assert.equal((await rows('select data from public.item_finances'))[0].data.price, 987.65);
    assert.equal((await rows("select * from public.entities where kind='expense'")).length, 1);
    assert.equal((await rows('select * from storage.objects')).length, 1);
    await assert.rejects(db.exec("update public.project_finances set budget='1'"), /permission denied/i);

    await as(owner);
    await db.exec("update public.members set sees_budget=false where project_id='p' and id='viewer'");
    await as(viewer);
    assert.equal((await rows('select * from public.project_finances')).length, 0);
    assert.equal((await rows('select * from storage.objects')).length, 0);

    await as(owner);
    await db.exec("update public.members set sees_budget=true where project_id='p' and id='editor'");
    await as(editor);
    await db.exec(`update public.entities set data='{"id":"i","name":"Chairs","store":"Shop","bought":true}'
      where project_id='p' and id='i'`);
    assert.equal((await rows("select data from public.entities where id='e'"))[0].data.status, 'paid');
    assert.equal((await rows("select data from public.item_finances where id='i'"))[0].data.price, 987.65);
    await db.exec(`insert into public.projects(id,data) values ('p','{"name":"Changed","budget":150000,"_budgetVersion":1}')
      on conflict (id) do update set data=excluded.data`);
    assert.equal((await rows("select budget from public.project_finances where project_id='p'"))[0].budget, 150000);
    await db.exec(`insert into public.entities(project_id,id,kind,data)
      values ('p','i','item','{"id":"i","name":"Chairs","store":"Shop","bought":false,"price":750,"rate":1,"expenseId":"e","_budgetVersion":1}')
      on conflict (project_id,id) do update set data=excluded.data`);
    assert.equal((await rows("select data from public.item_finances where id='i'"))[0].data.price, 750);

    await as(owner);
    await db.exec("update public.members set sees_budget=false where project_id='p' and id='editor'");
    await as(editor);
    await db.exec(`update public.projects set data='{"name":"New title"}' where id='p';
      update public.entities set data='{"id":"i","name":"Chairs","store":"Shop","bought":true}'
      where project_id='p' and id='i'`);
    assert.equal((await rows('select * from public.project_finances')).length, 0);
    await as(owner);
    assert.equal((await rows("select budget from public.project_finances where project_id='p'"))[0].budget, 150000);
    assert.equal((await rows("select data from public.item_finances where id='i'"))[0].data.price, 750);
    assert.equal((await rows("select data from public.entities where id='e'"))[0].data.status, 'paid');
    await as(editor);
    await db.exec("update public.entities set deleted=true where project_id='p' and id='i'");
    await as(owner);
    item = (await rows("select data from public.entities where id='e'"))[0].data;
    assert.equal(item.amount, 987.65);
    assert.equal('itemId' in item, false);
    assert.equal((await rows("select * from public.item_finances where id='i'")).length, 0);

    await db.exec(`insert into public.projects(id,data) values ('new','{"name":"New","budget":42,"_budgetVersion":1}');
      insert into public.entities(project_id,id,kind,data) values
        ('new','i','item','{"name":"New item","price":9,"_budgetVersion":1}')`);
    project = (await rows("select data from public.projects where id='new'"))[0].data;
    assert.equal('budget' in project, false);
    assert.equal((await rows("select budget from public.project_finances where project_id='new'"))[0].budget, 42);
    assert.equal((await rows("select data from public.item_finances where project_id='new'"))[0].data.price, 9);

    await db.exec(`reset role;
      create schema extensions; create schema net; create schema cron; create schema vault;
      create table vault.decrypted_secrets(name text, decrypted_secret text);
      insert into vault.decrypted_secrets values ('plot_push_url','https://example.test/'), ('plot_push_secret','secret');
      create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint
        language sql as $$ select 1::bigint $$;
      create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;`);
    const push = fs.readFileSync('supabase/push.sql', 'utf8')
      .replace(/create extension if not exists pg_(?:net|cron) with schema \w+;/g, '');
    await db.exec(push);
    await db.query(`insert into public.push_subscriptions(endpoint,user_id,subscription) values
      ('editor',$1,'{"endpoint":"editor","keys":{}}'),('viewer',$2,'{"endpoint":"viewer","keys":{}}')`, [editor, viewer]);
    await as(owner);
    await db.exec(`update public.members set sees_budget=true where project_id='p' and id='editor';
      update public.projects set data='{"name":"Private","budget":155000,"_budgetVersion":1}' where id='p';
      insert into public.entities(project_id,id,kind,data)
        values ('p','i2','item','{"id":"i2","name":"New chairs","price":80,"_budgetVersion":1}')`);
    await db.exec('reset role');
    const events = await rows("select id from public.push_events where entity_kind='expense' order by id");
    assert.equal(events.length, 2);
    await db.exec('set role service_role');
    for (const event of events) {
      const recipients = (await db.query('select public.claim_push_event($1) as event', [event.id])).rows[0].event.subscriptions;
      assert.deepEqual(recipients.map(r => r.endpoint), ['editor']);
    }
  } finally {
    await db.close();
  }
});
