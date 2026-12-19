import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// An ephemeral PostgreSQL instance: never connects to Supabase or production.
test('B.C / W.C: optional column, safe to run twice, existing lines untouched, staff can set and change it', async t => {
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

 // An existing ledger line from before the update.
 const { rows: [acc] } = await db.query("insert into purchase_accounts(name) values('Haji Traders') returning id")
 const { rows: [old] } = await db.query("insert into purchase_lines(account_id,date,item,quantity,rate,bags,amount) values($1,'2026-12-01','Chana Dal',1000,250,20,250000) returning *",[acc.id])

 await db.exec(read('migrations/20261208_purchase_line_bc_wc.sql'))
 await db.exec(read('migrations/20261208_purchase_line_bc_wc.sql')) // safe to run twice
 const after = (await db.query('select * from purchase_lines where id=$1',[old.id])).rows[0]
 assert.equal(after.bc_wc, null, 'older lines have no value yet')
 for (const k of ['date','item','quantity','rate','bags','amount','note','created_at','archived_at','cleared_at']) assert.deepEqual(after[k], old[k], `${k} unchanged`)

 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'ahwmb1965@gmail.com'})])
 await db.exec('set role authenticated')
 // The app's add and edit calls.
 const { rows: [added] } = await db.query("insert into purchase_lines(account_id,date,item,quantity,rate,bags,amount,bc_wc) values($1,'2026-12-18','Mash Dal',500,300,10,150000,'B.C') returning bc_wc",[acc.id])
 assert.equal(added.bc_wc, 'B.C')
 await db.query("update purchase_lines set bc_wc='W.C' where id=$1",[old.id])
 assert.equal((await db.query('select bc_wc from purchase_lines where id=$1',[old.id])).rows[0].bc_wc, 'W.C')
 await db.query("update purchase_lines set bc_wc=null where id=$1",[old.id]) // back to "—"
 await assert.rejects(db.query("update purchase_lines set bc_wc='X' where id=$1",[old.id]), /check constraint/)
 // Totals are unaffected by B.C / W.C.
 assert.equal(Number((await db.query('select sum(amount) s from purchase_lines where account_id=$1',[acc.id])).rows[0].s), 400000)
})
