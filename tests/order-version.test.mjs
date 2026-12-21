import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { saveInvoice } from '../src/lib/invoiceSave.ts'

// Ephemeral PostgreSQL: never connects to Supabase. Built like the live database, which never got
// 20261115_reliability.sql, so orders has no "version" column (or, with reliability, has everything).
async function setup(t, extra) {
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
 for (const m of extra) await db.exec(read(`migrations/${m}.sql`))
 await db.exec("insert into orders(order_ref,customer_name,customer_phone,customer_address,items,created_at) select 'r'||n,'C'||n,'923001234567','A','[]','2026-12-15T08:46:00Z' from generate_series(1,3) n")
 const login = async () => { await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'ahwmb1965@gmail.com'})]); await db.exec('set role authenticated') }
 // The few supabase-js calls the save uses, run as SQL.
 const calls = []
 const run = async (sql, args) => { try { return { data: (await db.query(sql, args)).rows[0] ?? null, error: null } } catch (e) { return { data: null, error: { code: e.code === '42883' ? 'PGRST202' : e.code, message: e.message } } } }
 const client = {
  rpc: (fn, a) => { calls.push(fn); const k = Object.keys(a); return run(`select * from public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')})`, k.map(x => x === 'p_items' ? JSON.stringify(a[x]) : a[x])) },
  from: () => ({ update: v => ({ eq: (_k, id) => ({ select: () => ({ maybeSingle: () => { calls.push('direct'); return run('update orders set created_at=$1 where id=$2 returning *', [v.created_at, id]) } }) }) }) }),
 }
 const id = (await db.query("select id from orders where order_ref='r1'")).rows[0].id
 const all = async () => (await db.query('select * from orders order by order_ref')).rows
 return { db, read, login, client, calls, id, all }
}
const items = [{ sr: 1, name: 'Chawal', quantity: '10 kg', quantity_value: 10, unit_type: 'KG', unit_price: 250, total: 2500 }]
const invoice = (id, date, version) => ({ id, version, items, balance: 100, deposit: 0, date: new Date(date) })
const strip = ({ version, ...o }) => o

test('live database without orders.version: the date saves before the update, and in one step after it', async t => {
 const { db, read, login, client, calls, id, all } = await setup(t, ['20261116_save_order_invoice','20261127_activity_log','20261207_order_invoice_date'])
 await login()
 await assert.rejects(db.query('select * from set_order_date($1,null,now())',[id]), /column "version" does not exist/) // the reported error
 const r = await saveInvoice(client, invoice(id, '2026-12-12T08:46:00Z'))
 assert.equal(r.dateError, null)
 assert.deepEqual(calls, ['save_order_invoice_dated','save_order_invoice','set_order_date','direct'])
 assert.equal(new Date((await all())[0].created_at).toISOString(), '2026-12-12T08:46:00.000Z')

 // The update: every order keeps every value and gets version 1. Safe to run twice.
 await db.exec('reset role')
 const before = await all(), log = (await db.query('select count(*)::int n from activity_log')).rows[0].n
 await db.exec(read('migrations/20261210_order_version_and_date.sql'))
 await db.exec(read('migrations/20261210_order_version_and_date.sql'))
 const after = await all()
 assert.deepEqual(after.map(strip), before)
 assert.deepEqual(after.map(o => o.version), [1, 1, 1])
 assert.equal((await db.query('select count(*)::int n from activity_log')).rows[0].n, log)

 await login(); calls.length = 0
 const s = await saveInvoice(client, invoice(id, '2026-12-10T05:00:00Z', 1))
 assert.equal(s.dateError, null)
 assert.deepEqual(calls, ['save_order_invoice_dated'])
 assert.equal(new Date(s.order.created_at).toISOString(), '2026-12-10T05:00:00.000Z')
 assert.equal(Number(s.order.grand_total), 2600)
 assert.deepEqual((await all()).slice(1), after.slice(1), 'other orders untouched')
 // A failed save changes neither the items nor the date.
 const kept = await all()
 await assert.rejects(saveInvoice(client, { ...invoice(id, '2026-12-01T05:00:00Z', 1), items: [] }), e => /at least one item/.test(e.message))
 assert.deepEqual(await all(), kept)
 // Without a date change nothing about the date is touched.
 calls.length = 0
 await saveInvoice(client, { ...invoice(id, 0, 1), date: null })
 assert.deepEqual(calls, ['save_order_invoice','save_order_invoice'])
 assert.deepEqual((await all())[0].created_at, kept[0].created_at)
 // Only staff may use it.
 await db.exec('reset role'); await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated',email:'someone@example.com'})]); await db.exec('set role authenticated')
 await assert.rejects(saveInvoice(client, invoice(id, '2026-12-01T05:00:00Z', 1)), e => /Not authorized/.test(e.message))
})

test('database with version counting: the update keeps the conflict check', async t => {
 const { db, read, login, client, id, all } = await setup(t, ['20261115_reliability','20261116_save_order_invoice','20261207_order_invoice_date','20261210_order_version_and_date'])
 await login()
 const r = await saveInvoice(client, invoice(id, '2026-12-12T08:46:00Z', 1))
 assert.equal(r.dateError, null)
 const kept = await all()
 assert.equal(r.order.version, kept[0].version)
 await assert.rejects(saveInvoice(client, invoice(id, '2026-12-01T00:00:00Z', 1)), e => /changed in another tab/.test(e.message))
 assert.deepEqual(await all(), kept)
})
