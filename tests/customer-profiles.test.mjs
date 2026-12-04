import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// An ephemeral PostgreSQL instance: never connects to Supabase or production.
test('customer accounts: sign up, sign in, edit own profile only', async t => {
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
 await db.exec(read('migrations/20261206_customer_profiles.sql')); await db.exec(read('migrations/20261206_customer_profiles.sql'))
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'anon'})])
 await db.exec('set role anon')
 const call = (sql, args) => db.query(sql, args).then(r => Object.values(r.rows[0])[0])
 const me = await call('select customer_signup($1,$2,$3)', ['Kapa Altaf', '0300 1234567', 'Port Qasim'])
 assert.equal(me.phone, '923001234567')
 const again = await call('select customer_signin($1,$2)', ['+92 300 1234567', 'kapa altaf'])
 assert.equal(again.token, me.token)
 await assert.rejects(call('select customer_signin($1,$2)', ['03001234567', 'Someone Else']), /No account found/)
 await assert.rejects(call('select customer_signup($1,$2,$3)', ['Someone Else', '03001234567', 'X']), /already has an account/)
 const upd = await call('select customer_profile_update($1,$2,$3,$4)', [me.token, 'Kapa Altaf Co', '03001234567', 'Bin Qasim'])
 assert.deepEqual([upd.name, upd.address], ['Kapa Altaf Co', 'Bin Qasim'])
 const other = await call('select customer_signup($1,$2,$3)', ['Ahmed Store', '03111111111', 'Manzoor Colony'])
 await assert.rejects(call('select customer_profile_update($1,$2,$3,$4)', [other.token, 'Ahmed Store', '03001234567', 'x']), /Another account/)
 await assert.rejects(db.query('select * from customer_profiles'), /permission denied/)
 assert.equal(await call('select customer_profile_get($1)', ['00000000-0000-0000-0000-000000000000']), null)
 await db.exec('reset role')
})
