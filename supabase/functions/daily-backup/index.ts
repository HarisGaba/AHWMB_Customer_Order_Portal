// ═══════════════════════════════════════════════════
// AHWMB — Data Backup (order portal + POS)
// ═══════════════════════════════════════════════════
//
// Two ways in:
// 1. Nightly (pg_cron): POST with header x-backup-secret = BACKUP_SECRET.
//    Emails the full backup as a JSON attachment to ahwmb1965@gmail.com,
//    so a copy survives even if this Supabase project is lost.
// 2. Admin "Download Backup" button: POST with the admin's login token.
//    Returns the backup JSON directly.
//
// Secrets: BACKUP_SECRET, RESEND_API_KEY, NOTIFY_FROM_EMAIL
// Deploy:  supabase functions deploy daily-backup --no-verify-jwt
//          (the function checks the secret / admin token itself)
// ═══════════════════════════════════════════════════
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || ''
const BACKUP_SECRET = Deno.env.get('BACKUP_SECRET') || ''
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const FROM_EMAIL = Deno.env.get('NOTIFY_FROM_EMAIL') || ''
const TO_EMAIL = 'ahwmb1965@gmail.com'

// Every table that exists in the database is backed up: the list is read from the database itself
// each night, so new modules are included automatically and tables that were never created
// (e.g. the optional auth_logs) are not reported as errors.
// KNOWN_TABLES is only the fallback if that list cannot be read; a table in it that does not exist is skipped.
const KNOWN_TABLES = [
  'orders', 'order_items', 'customers', 'customer_ledger', 'customer_profiles', 'products', 'items',
  'daily_expenses', 'stock_items', 'stock_transfers', 'sales',
  'purchases', 'purchase_deposits', 'purchase_accounts', 'purchase_lines', 'purchase_account_deposits',
  'app_users', 'activity_log', 'push_subscriptions',
]
const PAGE = 1000

/** All tables the database API exposes (read with the service key, so nothing is hidden). null = could not read the list. */
async function discoverTables(): Promise<string[] | null> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Accept: 'application/openapi+json' } })
    if (!res.ok) return null
    const spec = await res.json() as { paths?: Record<string, unknown> }
    const names = Object.keys(spec.paths || {}).map(p => p.replace(/^\//, '')).filter(p => /^[a-z0-9_]+$/i.test(p))
    return names.length ? names : null
  } catch { return null }
}

/** "This table does not exist" (never created) — skipped, not a backup problem. Any other error is reported. */
const isMissingTable = (error: { code?: string; message?: string } | null, status?: number) =>
  !!error && (['PGRST205', '42P01', 'PGRST106'].includes(error.code || '') || status === 404 ||
    /could not find the table|does not exist|schema cache/i.test(error.message || ''))

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** Constant-time compare so the secret can't be guessed by timing. */
function safeEqual(a: string, b: string) {
  if (!a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function isAdmin(authHeader: string | null) {
  if (!authHeader?.startsWith('Bearer ')) return false
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } })
  const { data, error } = await userClient.rpc('is_ahwmb_admin')
  return !error && data === true
}

async function buildBackup() {
  const db = createClient(SUPABASE_URL, SERVICE_KEY)
  const discovered = await discoverTables()
  // The database's own list when available (plus the known tables, in case the list is ever incomplete).
  const names = [...new Set([...KNOWN_TABLES, ...(discovered || [])])].sort()
  const tables: Record<string, unknown[]> = {}
  const counts: Record<string, number> = {}
  const problems: Record<string, string> = {}
  const skipped: string[] = []
  for (const table of names) {
    try {
      // Total row count first, so the backup can prove it is complete.
      const head = await db.from(table).select('*', { count: 'exact', head: true })
      if (head.error) {
        // A count-only request has no error text, so ask once more with a normal read to see the real reason.
        const probe = await db.from(table).select('*').limit(1)
        const err = probe.error || head.error
        const listed = !!discovered?.includes(table)
        if (isMissingTable(err, probe.status) && !listed) { skipped.push(table); continue } // never created: nothing to back up
        if (!listed && !KNOWN_TABLES.includes(table)) { skipped.push(table); continue } // not a readable table (e.g. a view)
        throw new Error(err.message || `could not be read (HTTP ${probe.status || head.status})`)
      }
      const total = head.count ?? 0
      // Stable order for paging: by id when the table has one, otherwise by every column.
      let ordered = true
      const rows: unknown[] = []
      for (let from = 0; from < Math.max(total, 1); from += PAGE) {
        let q = db.from(table).select('*').range(from, from + PAGE - 1)
        if (ordered) q = q.order('id')
        let { data, error } = await q
        if (error && ordered && /id/i.test(error.message)) { ordered = false; ({ data, error } = await db.from(table).select('*').range(from, from + PAGE - 1)) }
        if (error) throw new Error(error.message)
        rows.push(...(data || []))
        if (!data || data.length < PAGE) break
      }
      tables[table] = rows
      counts[table] = rows.length
      if (rows.length !== total) problems[table] = `read ${rows.length} of ${total} rows (rows changed during the backup?)`
    } catch (e) {
      problems[table] = e instanceof Error ? e.message : String(e)
    }
  }
  const totalRows = Object.values(counts).reduce((n, c) => n + c, 0)
  return { app: 'AHWMB', created_at: new Date().toISOString(), table_count: Object.keys(tables).length, total_rows: totalRows, counts, problems, skipped, tables }
}

const karachiDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) // yyyy-mm-dd

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors })

  try {
    const fromCron = safeEqual(req.headers.get('x-backup-secret') || '', BACKUP_SECRET)
    if (!fromCron && !(await isAdmin(req.headers.get('Authorization')))) {
      return json({ error: 'Not authorized' }, 401)
    }

    const backup = await buildBackup()
    if (!fromCron) return json(backup)

    if (!RESEND_API_KEY || !FROM_EMAIL) return json({ error: 'Email service is not configured' }, 503)
    const date = karachiDate()
    const summary = Object.entries(backup.counts).map(([t, n]) => `<tr><td style="padding:4px 12px 4px 0">${t}</td><td style="text-align:right">${n}</td></tr>`).join('')
      + `<tr><td style="padding:8px 12px 4px 0;border-top:1px solid #d1d5db"><b>${backup.table_count} tables, total rows</b></td><td style="text-align:right;border-top:1px solid #d1d5db"><b>${backup.total_rows}</b></td></tr>`
    const issues = Object.entries(backup.problems).map(([t, m]) => `<li>${t}: ${m.replace(/[<>&]/g, '')}</li>`).join('')
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `backup/${date}` },
      body: JSON.stringify({
        from: `Daily Basket Backup <${FROM_EMAIL}>`,
        to: [TO_EMAIL],
        subject: `Daily Basket daily backup - ${date} (${backup.table_count} tables, ${backup.total_rows} rows)${Object.keys(backup.problems).length ? ' - CHECK' : ''}`,
        html: `<div style="font-family:Arial,sans-serif;color:#073d25">
          <h2 style="margin:0 0 8px">Daily Basket daily backup</h2>
          <p style="margin:0 0 12px;color:#374151">The attached file is a full copy of the order portal and POS data for ${date}. Keep these emails — they are your backup.</p>
          <table style="font-size:14px;color:#374151">${summary}</table>${issues ? `<p style="color:#b42318;margin:12px 0 4px"><b>Tables that could not be read completely:</b></p><ul style="color:#b42318">${issues}</ul>` : '<p style="color:#15803d;margin:12px 0 0">Every table was read completely.</p>'}</div>`,
        attachments: [{ filename: `ahwmb-backup-${date}.json`, content: toBase64(JSON.stringify(backup)) }],
      }),
    })
    if (!res.ok) {
      const detail = await res.text()
      console.error('[AHWMB] Backup email failed:', detail)
      return json({ error: 'Backup email failed', detail }, 502)
    }
    return json({ success: true, table_count: backup.table_count, total_rows: backup.total_rows, counts: backup.counts, problems: backup.problems })
  } catch (err) {
    console.error('[AHWMB] Backup error:', err)
    return json({ error: String(err) }, 500)
  }
})
