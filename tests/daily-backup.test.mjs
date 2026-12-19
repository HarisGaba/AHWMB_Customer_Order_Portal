import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

// Runs the real daily-backup edge function code against a fake database (no network, no Supabase).
const source = stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/daily-backup/index.ts', import.meta.url), 'utf8'))
 .replace(/^import .*$/gm, '')

function makeDb(tables, broken = {}) {
 return {
  from(name) {
   const q = { _range: null, _head: false, _limit: null,
    select(_c, opts) { if (opts?.head) q._head = true; return q },
    order() { return q }, range(a, b) { q._range = [a, b]; return q }, limit(n) { q._limit = n; return q },
    then(resolve) {
     if (broken[name]) return resolve({ data: null, count: null, error: q._head ? { message: '' } : { code: 'XX000', message: broken[name] }, status: 500 })
     if (!(name in tables)) return resolve({ data: null, count: null, status: 404, error: q._head ? { message: '' } : { code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` } })
     const rows = tables[name]
     if (q._head) return resolve({ data: null, count: rows.length, error: null, status: 200 })
     const [a, b] = q._range ?? [0, (q._limit ?? rows.length) - 1]
     return resolve({ data: rows.slice(a, b + 1), error: null, status: 200 })
    } }
   return q
  },
  rpc: async () => ({ data: false, error: null }),
 }
}

async function runBackup(tables, listed, broken = {}) {
 let handler, email
 const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon', BACKUP_SECRET: 'secret', RESEND_API_KEY: 're', NOTIFY_FROM_EMAIL: 'from@example.com' }
 const fetchMock = async (url, init) => {
  if (String(url).endsWith('/rest/v1/')) return { ok: true, json: async () => ({ paths: Object.fromEntries([...listed.map(t => [`/${t}`, {}]), ['/rpc/some_function', {}]]) }) }
  email = JSON.parse(init.body); return { ok: true, text: async () => '' }
 }
 const run = new Function('Deno', 'serve', 'createClient', 'fetch', `${source}`)
 run({ env: { get: k => env[k] } }, h => { handler = h }, () => makeDb(tables, broken), fetchMock)
 const res = await handler(new Request('https://f/daily-backup', { method: 'POST', headers: { 'x-backup-secret': 'secret' } }))
 return { body: await res.json(), email }
}

const rows = n => Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(6, '0') }))

test('backup skips tables that were never created (auth_logs) and still reads every existing table completely', async () => {
 const tables = { activity_log: rows(8967), daily_expenses: rows(1294), items: rows(87), products: rows(3), orders: rows(42) }
 const { body, email } = await runBackup(tables, Object.keys(tables))
 assert.equal(body.success, true)
 assert.deepEqual(body.problems, {}, 'no failures when every existing table reads fine')
 assert.equal(body.counts.activity_log, 8967) // paged in 1000-row batches
 assert.equal(body.counts.daily_expenses, 1294)
 assert.equal(body.counts.items, 87)
 assert.equal(body.counts.products, 3)
 assert.equal(body.total_rows, 8967 + 1294 + 87 + 3 + 42)
 assert.equal('auth_logs' in body.counts, false)
 assert.doesNotMatch(email.html, /auth_logs|schema cache|could not be read/i)
 assert.match(email.html, /Every table was read completely/)
 assert.doesNotMatch(email.subject, /CHECK/)
 const attached = JSON.parse(Buffer.from(email.attachments[0].content, 'base64').toString('utf8'))
 assert.equal(attached.tables.activity_log.length, 8967)
 assert.ok(attached.skipped.includes('customer_profiles')) // known table not created in this fake database
})

test('a real error on an existing table is still reported', async () => {
 const tables = { orders: rows(5), sales: rows(2) }
 const { body, email } = await runBackup(tables, ['orders', 'sales'], { sales: 'permission denied for table sales' })
 assert.match(body.problems.sales, /permission denied/)
 assert.match(email.html, /Tables that could not be read completely/)
 assert.match(email.subject, /CHECK/)
 assert.equal(body.counts.orders, 5)
})

test('if the table list cannot be read, known tables are used and missing ones are skipped', async () => {
 const tables = { orders: rows(3) }
 let handler
 const { body } = await (async () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon', BACKUP_SECRET: 'secret', RESEND_API_KEY: 're', NOTIFY_FROM_EMAIL: 'f@e.com' }
  const run = new Function('Deno', 'serve', 'createClient', 'fetch', source)
  run({ env: { get: k => env[k] } }, h => { handler = h }, () => makeDb(tables), async url => String(url).endsWith('/rest/v1/') ? { ok: false } : { ok: true, text: async () => '' })
  const res = await handler(new Request('https://f/daily-backup', { method: 'POST', headers: { 'x-backup-secret': 'secret' } }))
  return { body: await res.json() }
 })()
 assert.deepEqual(body.problems, {})
 assert.equal(body.counts.orders, 3)
})
