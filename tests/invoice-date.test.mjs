import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// An ephemeral PostgreSQL instance: never connects to Supabase or production.
// The Invoice Editor saves the items (save_order_invoice), then the edited date with the same version guard.
test('invoice date edit: staff can change only the date; old date kept in the activity log; stale screens are refused', async t => {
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
 for (const m of ['20261115_reliability','20261121_audit_fixes','20261123_admin_orders','20261207_order_invoice_date','20261207_order_invoice_date']) await db.exec(read(`migrations/${m}.sql`))
 const items = [{ sr: 1, name: 'Chawal', quantity: '10 kg', quantity_value: 10, unit_type: 'KG', unit_price: 250, total: 2500 }]
 const id = (await db.query(`insert into public.orders(order_ref,customer_name,customer_phone,customer_address,items,created_at)
  values('ref-1','Aziz ur Rehman','923001234567','Address',$1,'2026-12-15T08:46:00Z') returning id`, [JSON.stringify(items)])).rows[0].id

 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'ahwmb1965@gmail.com'})])
 await db.exec('set role authenticated')
 const row = async () => (await db.query('select created_at,version,items,grand_total,customer_name from public.orders where id=$1',[id])).rows[0]

 // 1) Save the invoice (new rate), exactly like the app.
 const start = await row()
 const repriced = [{ ...items[0], unit_price: 300, total: 3000 }]
 const saved = (await db.query('select * from public.save_order_invoice($1,$2,$3,0,0)', [id, start.version, JSON.stringify(repriced)])).rows[0]
 assert.equal(Number(saved.grand_total), 3000)

 // 2) Then the date, guarded by the version the save returned.
 // Direct updates of the date stay blocked for staff (only name/phone/address are updatable).
 await assert.rejects(db.query('update public.orders set created_at=now() where id=$1',[id]), /permission denied/)
 const dated = (await db.query('select * from public.set_order_date($1,$2,$3)', [id, saved.version, '2026-12-12T08:46:00Z'])).rows[0]
 assert.ok(dated, 'date update must succeed for staff')
 assert.equal(new Date(dated.created_at).toISOString(), '2026-12-12T08:46:00.000Z')
 const after = await row()
 assert.equal(Number(after.grand_total), 3000, 'saved amounts unchanged by the date edit')
 assert.equal(after.customer_name, 'Aziz ur Rehman')
 assert.deepEqual(after.items, repriced, 'saved items unchanged by the date edit')

 // A screen holding an older version cannot overwrite (nothing changes).
 await assert.rejects(db.query('select * from public.set_order_date($1,$2,$3)', [id, saved.version, '2026-01-01T00:00:00Z']), /changed in another tab/)
 await assert.rejects(db.query('select * from public.set_order_date($1,$2,$3)', [id, dated.version, null]), /valid invoice date/)
 assert.equal(new Date((await row()).created_at).toISOString(), '2026-12-12T08:46:00.000Z')

 // The original date is not lost: the activity log keeps the before/after of the change.
 await db.exec('reset role')
 const log = (await db.query(`select before_data->>'created_at' as before, after_data->>'created_at' as after from public.activity_log
  where entity='orders' and record_id=$1 and (before_data->>'created_at') is distinct from (after_data->>'created_at') and action='UPDATE'`, [id])).rows
 assert.equal(log.length, 1)
 assert.equal(new Date(log[0].before).toISOString(), '2026-12-15T08:46:00.000Z')

 // The order list's From/To filter follows the new date (Karachi days).
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'ahwmb1965@gmail.com'})])
 await db.exec('set role authenticated')
 const inRange = async (from, to) => (await db.query("select (public.search_orders('', 'all', $1::date, $2::date, 0))->>'total' as n", [from, to])).rows[0].n
 assert.equal(await inRange('2026-12-12', '2026-12-12'), '1')
 assert.equal(await inRange('2026-12-15', '2026-12-15'), '0')
})

test('invoice date function: people without the orders permission cannot change dates', async t => {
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
 for (const m of ['20261115_reliability','20261121_audit_fixes','20261207_order_invoice_date']) await db.exec(read(`migrations/${m}.sql`))
 const id = (await db.query(`insert into public.orders(order_ref,customer_name,customer_phone,customer_address,items) values('r','N','923001234567','A','[]') returning id`)).rows[0].id
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'someone@example.com'})])
 await db.exec('set role authenticated')
 await assert.rejects(db.query('select * from public.set_order_date($1,null,now())',[id]), /Not authorized/)
 await db.exec('reset role')
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'anon'})])
 await db.exec('set role anon')
 await assert.rejects(db.query('select * from public.set_order_date($1,null,now())',[id]), /permission denied/)
})
