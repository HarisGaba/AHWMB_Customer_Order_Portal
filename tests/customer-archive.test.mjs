import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// An ephemeral PostgreSQL instance: never connects to Supabase or production.
test('Customer Report: delete hides the account and keeps bills; restore and rename keep them too', async t => {
 const db = new PGlite()
 t.after(() => db.close())
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; grant usage on schema public,auth to anon,authenticated,service_role;
 create table auth.users(id uuid primary key,email text);
 create function auth.jwt() returns jsonb language sql as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 create function auth.uid() returns uuid language sql as $$ select (auth.jwt()->>'sub')::uuid $$;
 create function auth.role() returns text language sql as $$ select auth.jwt()->>'role' $$;
 create publication supabase_realtime;
 create table public.daily_expenses(id uuid primary key default gen_random_uuid(),expense_date date,amount numeric);
 alter table public.daily_expenses enable row level security;`)
 const read = name => readFileSync(new URL('../supabase/'+name,import.meta.url),'utf8').replace(/create extension if not exists pgcrypto;/gi,'')
 await db.exec(read('schema.sql'))
 for (const name of readdirSync(new URL('../supabase/migrations',import.meta.url)).sort()) {
  if (name >= '20261115') break
  await db.exec(read('migrations/'+name))
 }
 for (const m of ['20261126_purchase_deposits','20261127_activity_log','20261128_purchase_quantity','20261129_deposit_method','20261201_purchase_accounts']) await db.exec(read(`migrations/${m}.sql`))

 await db.exec(`insert into customers(name,phone,address) values('Test Store A','0300','Karachi'),('Test Store B','','');
 insert into customer_ledger(customer_name,date,amount,type) values('Test Store A','2026-12-01',5000,'balance'),('Test Store A','2026-12-02',2000,'cash'),('Test Store B','2026-12-03',700,'balance');`)
 const ledger = async () => (await db.query('select id,date,amount,type,created_at from customer_ledger order by id')).rows
 const people = async () => (await db.query('select id,name,phone,address,created_at from customers order by id')).rows
 const before = await ledger(), peopleBefore = await people()
 await db.exec(read('migrations/20261209_customer_archive.sql'))
 await db.exec(read('migrations/20261209_customer_archive.sql')) // safe to run twice
 assert.deepEqual(await people(), peopleBefore, 'migration changes no customer')
 assert.equal((await db.query('select count(*)::int n from customers where archived_at is not null')).rows[0].n, 0)

 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'ahwmb1965@gmail.com'})])
 await db.exec('set role authenticated')
 // Delete: only this account is hidden; no customer or ledger row is lost.
 assert.equal((await db.query("update customers set archived_at=now() where name='Test Store A' returning name")).rows.length, 1)
 assert.deepEqual((await db.query('select name from customers where archived_at is not null')).rows, [{ name: 'Test Store A' }])
 assert.deepEqual(await ledger(), before)
 assert.deepEqual(await people(), peopleBefore)
 // Restore, then rename: bills and deposits follow the new name.
 await db.query("update customers set archived_at=null where name='Test Store A'")
 await db.query("update customers set name='Test Store A1',phone='0311',address='Lahore' where name='Test Store A'")
 assert.deepEqual(await ledger(), before)
 assert.equal((await db.query("select count(*)::int n from customer_ledger where customer_name='Test Store A1'")).rows[0].n, 2)
 assert.equal((await db.query("select count(*)::int n from customer_ledger where customer_name='Test Store B'")).rows[0].n, 1)
})
