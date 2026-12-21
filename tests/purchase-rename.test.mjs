import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// An ephemeral PostgreSQL instance: never connects to Supabase or production.
test('renaming a supplier account keeps its bills, deposits and balance, also for later Purchase Report edits', async t => {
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
  try { await db.exec(read('migrations/'+name)) } catch(e) { throw new Error(`${name}: ${e.message}`) }
 }
 for (const m of ['20261126_purchase_deposits','20261127_activity_log','20261128_purchase_quantity','20261129_deposit_method','20261201_purchase_accounts','20261203_purchase_account_link','20261204_sync_suppliers_to_accounts']) await db.exec(read(`migrations/${m}.sql`))
 const buy = async (party, amount) => (await db.query("insert into purchases(id,party,area,item,quantity,amount,date) values(gen_random_uuid(),$1,'','Dal','10',$2,'2026-12-01') returning id", [party, amount])).rows[0].id
 const pay = (id, amount) => db.query("insert into purchase_deposits(purchase_id,date,amount) values($1,'2026-12-02',$2)", [id, amount])
 const rows = async table => (await db.query(`select * from ${table} order by id`)).rows
 const sheet = async () => Object.fromEntries((await db.query(`select a.name, coalesce((select sum(amount) from purchase_lines where account_id=a.id and archived_at is null),0)::float bill,
  coalesce((select sum(amount) from purchase_account_deposits where account_id=a.id and archived_at is null),0)::float paid from purchase_accounts a where archived_at is null`)).rows.map(r => [r.name, [r.bill, r.paid]]))
 const first = await buy('Test Mill ', 1000); await pay(first, 400); await buy('Other Mill', 50)
 const acc = (await db.query("select id from purchase_accounts where name='Test Mill'")).rows[0].id

 // Without the update: rename, then edit an old purchase -> the bill moves to a second account. (Rolled back.)
 await db.exec("begin; update purchase_accounts set name='New Mill' where name='Test Mill'; update purchases set amount=1100 where party='Test Mill '")
 assert.deepEqual((await sheet())['Test Mill'], [1100, 0]); await db.exec('rollback')

 const tables = ['purchase_accounts','purchase_lines','purchase_account_deposits','purchases','purchase_deposits']
 const before = await Promise.all(tables.map(rows))
 await db.exec(read('migrations/20261211_rename_purchase_account.sql'))
 await db.exec(read('migrations/20261211_rename_purchase_account.sql')) // safe to run twice
 assert.deepEqual(await Promise.all(tables.map(rows)), before, 'the update changes no row')

 const as = async email => { await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email})]); await db.exec('set role authenticated') }
 await as('someone@example.com')
 await assert.rejects(db.query('select * from rename_purchase_account($1,$2,$3)',[acc,'X','']), /Not authorized/)
 await db.exec('reset role'); await as('ahwmb1965@gmail.com')
 await assert.rejects(db.query('select * from rename_purchase_account($1,$2,$3)',[acc,' ','']), /supplier/)
 await assert.rejects(db.query('select * from rename_purchase_account($1,$2,$3)',[acc,'other mill','']), /duplicate key/)
 const r = (await db.query('select * from rename_purchase_account($1,$2,$3)',[acc,' New Mill ','hyderabad'])).rows[0]
 assert.deepEqual([r.name, r.area], ['New Mill', 'hyderabad'])
 await db.exec('reset role')
 assert.deepEqual((await Promise.all(tables.slice(1).map(rows))), before.slice(1), 'bills, deposits and purchases untouched')
 assert.deepEqual(await sheet(), { 'New Mill': [1000, 400], 'Other Mill': [50, 0] })

 // Later Purchase Report work under the old name stays on the renamed account.
 await db.query('update purchases set amount=1100 where id=$1',[first]); await pay(first, 100); await buy('test mill', 10)
 assert.deepEqual(await sheet(), { 'New Mill': [1110, 500], 'Other Mill': [50, 0] })
 // Correcting a purchase to another supplier still moves it; deleting still hides it; new suppliers still get an account.
 const wrong = await buy('test mill', 7); await db.query("update purchases set party='Other Mill' where id=$1",[wrong])
 assert.deepEqual(await sheet(), { 'New Mill': [1110, 500], 'Other Mill': [57, 0] })
 await db.query('update purchases set archived_at=now() where id=$1',[wrong]); await buy('Third Mill', 5)
 assert.deepEqual(await sheet(), { 'New Mill': [1110, 500], 'Other Mill': [50, 0], 'Third Mill': [5, 0] })
})
