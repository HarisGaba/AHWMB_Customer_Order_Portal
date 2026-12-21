import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { friendlyError } from '../lib/errors'
import { ddmmyyyy } from '../lib/dates'

type Customer = { name: string; phone: string; address: string }
type Kind = 'balance' | 'cash' // balance = bill (amount due), cash = deposit received (same values as before)
type Entry = { id: string; customer_name: string; date: string; amount: number; type: Kind; created_at?: string }

/** The customer form (card pop-up or inside the account). `original` = the saved name being edited. */
type CustomerEdit = Customer & { original: string }

const today = () => new Date().toLocaleDateString('en-CA')
const rs = (n: number) => `Rs. ${(Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`
const cents = (n: number) => Math.round((Number(n) || 0) * 100)
const SECTIONS: { kind: Kind; title: string; add: string; total: string; column: string }[] = [
  { kind: 'balance', title: 'Bill Amount', add: '+ Add bill', total: 'Total Billed', column: 'Bill Amount' },
  { kind: 'cash', title: 'Deposit Amount', add: '+ Add deposit', total: 'Total Deposited', column: 'Deposit Amount' },
]

/** Fetch every row of a table (PostgREST returns at most 1000 per request). */
async function fetchAll<T>(table: string, columns: string, order: string): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase!.from(table).select(columns).order(order).range(offset, offset + 999)
    if (error) throw error
    rows.push(...((data || []) as T[]))
    if (!data || data.length < 1000) return rows
  }
}

/**
 * Customer Report as customer accounts (same layout as Purchase Report → Accounts). Opening an account
 * shows two sections: Bill Amount (bills for that customer) and Deposit Amount (payments received),
 * each with add, inline edit and remove, and Total Billed / Total Deposited / Remaining Balance.
 * Uses the existing customers and customer_ledger tables unchanged ("balance" rows = bills, "cash" rows = deposits).
 */
export function CustomerAccounts() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [archived, setArchived] = useState<string[]>([]) // deleted accounts: hidden here, records kept
  const [entries, setEntries] = useState<Entry[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [openName, setOpenName] = useState<string | null>(null)
  const [newCustomer, setNewCustomer] = useState<Customer>({ name: '', phone: '', address: '' })
  const [drafts, setDrafts] = useState<Record<Kind, { date: string; amount: string }>>({ balance: { date: today(), amount: '' }, cash: { date: today(), amount: '' } })
  const [editRow, setEditRow] = useState<{ id: string; date: string; amount: string } | null>(null)
  const [editCustomer, setEditCustomer] = useState<CustomerEdit | null>(null)

  const load = useCallback(async () => {
    if (!supabase) { setState('error'); setMessage('Database unavailable. Customer accounts cannot load.'); return }
    try {
      const [c, e] = await Promise.all([
        fetchAll<{ name: string; phone: string | null; address: string | null; archived_at?: string | null }>('customers', '*', 'name'),
        fetchAll<Entry>('customer_ledger', '*', 'id'),
      ])
      setArchived(c.filter(x => x.archived_at).map(x => x.name))
      setCustomers(c.filter(x => !x.archived_at).map(x => ({ name: x.name, phone: x.phone || '', address: x.address || '' })).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })))
      setEntries(e.map(x => ({ ...x, amount: Number(x.amount) })))
      setState('ready')
    } catch (error) { setState('error'); setMessage(`Customer accounts could not load: ${friendlyError(error)}. Existing records are preserved.`) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const f = () => { if (!busy) void load() }; window.addEventListener('focus', f); return () => window.removeEventListener('focus', f) }, [load, busy])

  // Totals per customer. A row being edited counts with its typed amount, so totals update while typing.
  const amountOf = useCallback((e: Entry) => editRow?.id === e.id && Number(editRow.amount) > 0 ? Number(editRow.amount) : e.amount, [editRow])
  const totals = useMemo(() => {
    const m = new Map<string, { bill: number; paid: number }>()
    for (const e of entries) {
      const t = m.get(e.customer_name) ?? { bill: 0, paid: 0 }
      if (e.type === 'balance') t.bill += cents(amountOf(e)); else t.paid += cents(amountOf(e))
      m.set(e.customer_name, t)
    }
    return m
  }, [entries, amountOf])
  const totalFor = (name: string) => { const t = totals.get(name); return { bill: (t?.bill ?? 0) / 100, paid: (t?.paid ?? 0) / 100 } }

  const countFor = (name: string) => {
    const mine = entries.filter(e => e.customer_name === name)
    const bills = mine.filter(e => e.type === 'balance').length
    return { bills, deposits: mine.length - bills }
  }

  const run = async (fn: () => PromiseLike<{ error: unknown; data?: unknown }>, ok: string, mustChange = false) => {
    if (busy || !supabase) return false
    setBusy(true); setMessage('')
    try {
      const r = await fn()
      if (r.error) throw r.error
      if (mustChange && Array.isArray(r.data) && !r.data.length) throw new Error('Nothing was changed (no permission, or the entry no longer exists). Refresh and try again.')
      setMessage(ok); await load(); return true
    } catch (error) { setMessage(friendlyError(error)); return false }
    finally { setBusy(false) }
  }

  const addCustomer = async () => {
    const c = { name: newCustomer.name.trim(), phone: newCustomer.phone.trim(), address: newCustomer.address.trim() }
    if (!c.name) return setMessage('Enter the customer name.')
    if (customers.some(x => x.name.trim().toLowerCase() === c.name.toLowerCase())) return setMessage(`${c.name} already has an account.`)
    const old = archived.find(n => n.trim().toLowerCase() === c.name.toLowerCase())
    if (old) {
      const { bills, deposits } = countFor(old)
      if (!window.confirm(`"${old}" was deleted earlier. Restore the account with its ${bills} bill(s) and ${deposits} deposit(s)?`)) return
      const restored = { archived_at: null, ...(c.phone && { phone: c.phone }), ...(c.address && { address: c.address }) }
      if (await run(() => supabase!.from('customers').update(restored).eq('name', old).select('name'), `✓ Customer ${old} restored.`, true)) setNewCustomer({ name: '', phone: '', address: '' })
      return
    }
    if (await run(() => supabase!.from('customers').insert(c), `✓ Customer ${c.name} added.`)) setNewCustomer({ name: '', phone: '', address: '' })
  }
  const saveCustomer = async () => {
    if (!editCustomer) return
    const { original } = editCustomer
    const c = { name: editCustomer.name.trim(), phone: editCustomer.phone.trim(), address: editCustomer.address.trim() }
    if (!c.name) return setMessage('Customer name cannot be empty.')
    const taken = (name: string) => name !== original && name.trim().toLowerCase() === c.name.toLowerCase()
    if (customers.some(x => taken(x.name))) return setMessage(`A customer named ${c.name} already exists.`)
    if (archived.some(taken)) return setMessage(`${c.name} is the name of a deleted account. Use a different name.`)
    // Renaming keeps every ledger entry linked (the database carries the new name over to them).
    if (await run(() => supabase!.from('customers').update(c).eq('name', original).select('name'), `✓ ${c.name} updated.`, true)) { setOpenName(cur => cur === original ? c.name : cur); setEditCustomer(null) }
  }
  // Delete = hide the account from Customer Report. The customer, bills and deposits stay saved in the database.
  const deleteCustomer = (c: Customer) => {
    const { bills, deposits } = countFor(c.name), t = totalFor(c.name)
    const remaining = (cents(t.bill) - cents(t.paid)) / 100
    const warning = bills || deposits
      ? `WARNING: this account has ${bills} bill(s) (${rs(t.bill)}) and ${deposits} deposit(s) (${rs(t.paid)}). ${remaining < 0 ? 'Advance' : 'Remaining'}: ${rs(Math.abs(remaining))}.\n\n`
      : ''
    if (!window.confirm(`Delete the account "${c.name}"?\n\n${warning}It will be removed from Customer Report. Its records stay saved in the database, and adding the same name again restores it. Other accounts are not affected.`)) return
    void run(async () => {
      const r = await supabase!.from('customers').update({ archived_at: new Date().toISOString() }).eq('name', c.name).select('name')
      if (r.error && ['PGRST204', '42703'].includes(r.error.code)) throw new Error('Delete needs one database update first: run supabase/migrations/20261209_customer_archive.sql in the Supabase SQL Editor. Nothing was changed.')
      return r
    }, `✓ Account ${c.name} deleted.`, true)
  }

  const addEntry = async (kind: Kind) => {
    if (!openName) return
    const d = drafts[kind], amount = Number(d.amount)
    if (!d.date || !Number.isFinite(amount) || amount <= 0) return setMessage('Enter a date and an amount above 0.')
    const label = kind === 'balance' ? 'Bill' : 'Deposit'
    if (await run(() => supabase!.from('customer_ledger').insert({ customer_name: openName, date: d.date, amount, type: kind }), `✓ ${label} of ${rs(amount)} saved for ${openName}.`))
      setDrafts(cur => ({ ...cur, [kind]: { date: today(), amount: '' } }))
  }
  const saveEdit = async () => {
    if (!editRow) return
    const amount = Number(editRow.amount)
    if (!editRow.date || !Number.isFinite(amount) || amount <= 0) return setMessage('Enter a date and an amount above 0.')
    if (await run(() => supabase!.from('customer_ledger').update({ date: editRow.date, amount }).eq('id', editRow.id).select('id'), `✓ Entry updated to ${rs(amount)}.`, true)) setEditRow(null)
  }
  const removeEntry = (e: Entry) => {
    const label = e.type === 'balance' ? 'bill' : 'deposit'
    if (!window.confirm(`Remove the ${label} of ${rs(e.amount)} on ${ddmmyyyy(e.date)}? It stays in Activity history.`)) return
    void run(() => supabase!.from('customer_ledger').delete().eq('id', e.id).select('id'), `${label[0].toUpperCase()}${label.slice(1)} removed.`, true)
  }

  // ── One customer's account ──
  const open = openName ? customers.find(c => c.name === openName) ?? null : null
  if (open) {
    const t = totalFor(open.name)
    const remaining = (cents(t.bill) - cents(t.paid)) / 100
    const mine = entries.filter(e => e.customer_name === open.name).sort((a, b) => a.date.localeCompare(b.date) || String(a.created_at || '').localeCompare(String(b.created_at || '')) || a.id.localeCompare(b.id))
    const remainingLabel = remaining < 0 ? 'Advance' : 'Remaining'
    return <section className="panel report-panel">
      <div className="report-heading">
        <div><button type="button" className="btn-secondary" onClick={() => { setOpenName(null); setMessage(''); setEditRow(null); setEditCustomer(null) }}>← All customers</button>
          <h2 className="admin-heading" style={{ marginTop: 10 }}>{open.name}</h2><p className="panel-sub">{open.phone || 'No contact saved'}{open.address ? ` · ${open.address}` : ''}</p></div>
        <div className="acct-summary"><span>Total Billed <strong>{rs(t.bill)}</strong></span><span>Deposited <strong>{rs(t.paid)}</strong></span><span>{remainingLabel} <strong className={remaining > 0 ? 'money-negative' : 'money-positive'}>{rs(Math.abs(remaining))}</strong></span></div>
      </div>
      {message && <p className="form-message" role="status">{message}</p>}

      {SECTIONS.map(s => {
        const rows = mine.filter(e => e.type === s.kind)
        const sectionTotal = s.kind === 'balance' ? t.bill : t.paid
        const d = drafts[s.kind]
        return <div key={s.kind} className={`cust-section cust-section--${s.kind}`}>
          <h3 className="panel-title">{s.title}</h3>
          <form className="acct-line-form" onSubmit={e => { e.preventDefault(); void addEntry(s.kind) }}>
            <label className="field"><span className="field-label">Date</span><input className="field-input" type="date" value={d.date} onChange={e => setDrafts(cur => ({ ...cur, [s.kind]: { ...d, date: e.target.value } }))} /></label>
            <label className="field"><span className="field-label">{s.column}</span><input className="field-input" type="number" min={0} step="any" value={d.amount} onChange={e => setDrafts(cur => ({ ...cur, [s.kind]: { ...d, amount: e.target.value } }))} placeholder={s.kind === 'cash' && remaining > 0 ? `Remaining ${remaining.toLocaleString('en-PK')}` : 'Amount'} /></label>
            <button type="submit" className="btn-submit" disabled={busy || state !== 'ready'}>{busy ? 'Saving…' : s.add}</button>
          </form>
          <div className="report-table-wrap"><table className="report-table"><thead><tr><th>#</th><th>Date</th><th>{s.column}</th><th aria-label="Actions" /></tr></thead><tbody>
            {rows.map((e, i) => editRow?.id === e.id ? <tr key={e.id} className="acct-edit-row"><td>{i + 1}</td>
              <td><input className="report-cell-input" type="date" value={editRow.date} onChange={ev => setEditRow({ ...editRow, date: ev.target.value })} aria-label="Date" /></td>
              <td><input className="report-cell-input" type="number" min={0} step="any" value={editRow.amount} onChange={ev => setEditRow({ ...editRow, amount: ev.target.value })} aria-label={s.column} autoFocus /></td>
              <td className="acct-row-actions"><button type="button" className="btn-submit" disabled={busy} onClick={() => void saveEdit()}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditRow(null)}>Cancel</button></td></tr>
              : <tr key={e.id}><td>{i + 1}</td><td>{ddmmyyyy(e.date)}</td><td><strong className={s.kind === 'cash' ? 'money-positive' : undefined}>{rs(e.amount)}</strong></td>
                <td className="acct-row-actions"><button type="button" className="ledger-edit-btn" disabled={busy} onClick={() => { setMessage(''); setEditRow({ id: e.id, date: e.date, amount: String(e.amount) }) }}>Edit</button><button type="button" className="ledger-delete-btn" disabled={busy} onClick={() => removeEntry(e)}>Remove</button></td></tr>)}
          </tbody><tfoot><tr><td colSpan={2}><strong>{s.total}</strong></td><td colSpan={2}><strong>{rs(sectionTotal)}</strong></td></tr></tfoot></table>
            {!rows.length && <p className="empty-state">{s.kind === 'balance' ? 'No bills yet.' : 'No deposits yet.'}</p>}</div>
        </div>
      })}

      <div className="acct-totals"><span>Total Billed <strong>{rs(t.bill)}</strong></span><span>Total Deposited <strong>{rs(t.paid)}</strong></span><span>{remaining < 0 ? 'Advance (deposited more)' : 'Remaining Balance'} <strong className={remaining > 0 ? 'money-negative' : 'money-positive'}>{rs(Math.abs(remaining))}</strong></span>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditCustomer(editCustomer ? null : { ...open, original: open.name })}>{editCustomer ? 'Close' : 'Edit Customer'}</button></div>
      {editCustomer && <form className="acct-add" onSubmit={e => { e.preventDefault(); void saveCustomer() }}>
        <input className="field-input" value={editCustomer.name} onChange={e => setEditCustomer({ ...editCustomer, name: e.target.value })} placeholder="Customer name" aria-label="Customer name" />
        <input className="field-input" value={editCustomer.phone} onChange={e => setEditCustomer({ ...editCustomer, phone: e.target.value })} placeholder="Contact number" aria-label="Contact number" />
        <input className="field-input" value={editCustomer.address} onChange={e => setEditCustomer({ ...editCustomer, address: e.target.value })} placeholder="Address" aria-label="Address" />
        <button type="submit" className="btn-submit" disabled={busy}>{busy ? 'Saving…' : 'Update Customer'}</button>
      </form>}
    </section>
  }

  // ── Customer accounts list ──
  const term = search.trim().toLowerCase()
  const shown = customers.filter(c => `${c.name} ${c.phone} ${c.address}`.toLowerCase().includes(term))
  return <section className="panel report-panel">
    <div className="report-heading"><div><p className="admin-eyebrow">Daily Basket</p><h2 className="admin-heading">Customer Report</h2><p className="panel-sub">Customer accounts — open an account to see its Bill Amount and Deposit Amount.</p></div><span className="report-count">{customers.length} customers</span></div>
    <form className="acct-add" onSubmit={e => { e.preventDefault(); void addCustomer() }}>
      <input className="field-input" value={newCustomer.name} onChange={e => setNewCustomer({ ...newCustomer, name: e.target.value })} placeholder="New account: customer name" />
      <input className="field-input" value={newCustomer.phone} onChange={e => setNewCustomer({ ...newCustomer, phone: e.target.value })} placeholder="Contact number (optional)" />
      <input className="field-input" value={newCustomer.address} onChange={e => setNewCustomer({ ...newCustomer, address: e.target.value })} placeholder="Address (optional)" />
      <button type="submit" className="btn-submit" disabled={busy || state !== 'ready'}>+ Add Customer</button>
    </form>
    {message && <p className="form-message" role="status">{message}</p>}
    <input className="report-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search customer name, phone or address…" />
    {state === 'loading' && <p className="empty-state">Loading customer accounts…</p>}
    <div className="acct-grid">
      {shown.map(c => {
        const t = totalFor(c.name)
        const remaining = (cents(t.bill) - cents(t.paid)) / 100
        return <div key={c.name} className="acct-card-wrap">
          <button type="button" className="acct-card" onClick={() => { setOpenName(c.name); setMessage(''); setEditRow(null); setEditCustomer(null) }}>
            <strong className="acct-name">{c.name}</strong>{(c.address || c.phone) && <small>{c.address || c.phone}</small>}
            <span className="acct-row"><span>Total Bill</span><b>{rs(t.bill)}</b></span>
            <span className="acct-row"><span>{remaining < 0 ? 'Advance' : 'Remaining'}</span><b className={remaining > 0 ? 'money-negative' : 'money-positive'}>{rs(Math.abs(remaining))}</b></span>
          </button>
          <div className="acct-card-actions">
            <button type="button" className="acct-edit" disabled={busy} aria-label={`Edit account ${c.name}`} title="Edit account" onClick={e => { e.stopPropagation(); setMessage(''); setEditCustomer({ ...c, original: c.name }) }}>✎ Edit</button>
            <button type="button" className="acct-delete" disabled={busy} aria-label={`Delete account ${c.name}`} title="Delete account" onClick={e => { e.stopPropagation(); deleteCustomer(c) }}>🗑 Delete</button>
          </div>
        </div>
      })}
    </div>
    {editCustomer && createPortal(<div className="portal-embed purchase-portal"><div className="purchase-modal-backdrop" role="presentation">
      <form className="purchase-modal cust-edit-modal" role="dialog" aria-modal="true" aria-labelledby="cust-edit-title" onSubmit={e => { e.preventDefault(); void saveCustomer() }} onKeyDown={e => { if (e.key === 'Escape' && !busy) { setEditCustomer(null); setMessage('') } }}>
        <div className="purchase-modal-head"><h3 id="cust-edit-title">Edit {editCustomer.original}</h3></div>
        <label className="field"><span className="field-label">Customer name</span><input className="field-input" required autoFocus value={editCustomer.name} onChange={e => setEditCustomer({ ...editCustomer, name: e.target.value })} /></label>
        <label className="field"><span className="field-label">Contact number (optional)</span><input className="field-input" type="tel" value={editCustomer.phone} onChange={e => setEditCustomer({ ...editCustomer, phone: e.target.value })} /></label>
        <label className="field"><span className="field-label">Address (optional)</span><input className="field-input" value={editCustomer.address} onChange={e => setEditCustomer({ ...editCustomer, address: e.target.value })} /></label>
        {message && <p className="form-message" role="alert">{message}</p>}
        <div className="product-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={() => { setEditCustomer(null); setMessage('') }}>Cancel</button><button type="submit" className="btn-submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </div></div>, document.body)}
    {state === 'ready' && !shown.length && <p className="empty-state">{customers.length ? 'No customer matches.' : 'No customers yet — add your first customer above.'}</p>}
  </section>
}
