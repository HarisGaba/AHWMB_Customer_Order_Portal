import type { SupabaseClient } from '@supabase/supabase-js'

type DbError = { code?: string; message?: string }
export type InvoiceSave = { id: string; version?: number; items: unknown[]; balance: number; deposit: number; date: Date | null }
export type SavedOrder = { created_at: string; version?: number }

/** The database does not have this function/column (yet): use the next way to save instead of failing. */
export const isMissingSchema = (e: DbError | null) => !!e && ['PGRST202', 'PGRST204', '42703', '42883'].includes(e.code || '')

/**
 * Saves an invoice and, when it was edited, its date. With 20261210 installed both are saved in one step.
 * On a database without it: the items first, then the date through set_order_date or a direct update.
 * Throws when the items were not saved. `dateError` = items are saved but the date is not.
 */
export async function saveInvoice(db: SupabaseClient, s: InvoiceSave): Promise<{ order: SavedOrder; dateError: DbError | null }> {
  const base = { p_id: s.id, p_items: s.items, p_balance: s.balance, p_deposit: s.deposit }
  const p_version = typeof s.version === 'number' ? s.version : null
  const p_date = s.date?.toISOString()

  if (p_date) {
    const r = await db.rpc('save_order_invoice_dated', { ...base, p_date, p_version })
    if (!r.error && r.data) return { order: r.data, dateError: null }
    if (r.error && !isMissingSchema(r.error)) throw r.error // nothing was saved
  }

  let saved = p_version === null ? await db.rpc('save_order_invoice', base) : await db.rpc('save_order_invoice', { ...base, p_version })
  if (p_version !== null && isMissingSchema(saved.error)) saved = await db.rpc('save_order_invoice', base)
  if (saved.error) throw saved.error
  if (!saved.data) throw new Error('The order was not updated. Refresh the order list and try again.')
  const order = saved.data as SavedOrder
  if (!p_date) return { order, dateError: null }

  try {
    let dated: { data: SavedOrder | null; error: DbError | null } = await db.rpc('set_order_date', { p_id: s.id, p_version: order.version ?? null, p_date })
    if (isMissingSchema(dated.error)) dated = await db.from('orders').update({ created_at: p_date }).eq('id', s.id).select('*').maybeSingle()
    if (dated.data && !dated.error) return { order: dated.data, dateError: null }
    return { order, dateError: dated.error ?? { message: 'The order was not found. Refresh the order list and try again.' } }
  } catch (e) { return { order, dateError: e as DbError } }
}
