import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ArrowRight, Check, History, Pencil, Plus, Printer, Search, Trash2, Truck, X } from 'lucide-react'
import { friendlyError } from '../lib/errors'
import { ddmmyyyy, ddmmyyyyTime } from '../lib/dates'
import { supabase } from '../lib/supabase'
import { isMobileDevice, printDocument } from '../lib/print'

const LOCATIONS = ['Site Area Godown', 'Jodia Bazaar Godown', 'Shop'] as const
type Location = (typeof LOCATIONS)[number]
// Allowed transfers: Site Area -> Jodia Bazaar; Jodia Bazaar -> Site Area or Shop.
// The Shop is never a source. The source is always the godown being viewed.
const GODOWNS: Location[] = ['Site Area Godown', 'Jodia Bazaar Godown']
const isGodown = (l: Location) => GODOWNS.includes(l)
// Jodia Bazaar -> Site Area or Shop; Site Area -> Shop only (database rule: migration 20261118_transfer_routes).
const TRANSFER_TARGETS: Record<Location, Location[]> = { 'Site Area Godown': ['Jodia Bazaar Godown', 'Shop'], 'Jodia Bazaar Godown': ['Site Area Godown', 'Shop'], Shop: [] }
const transferTargets = (from: Location) => TRANSFER_TARGETS[from].filter(to => to !== from)
const LOCATION_LABEL: Record<Location, string> = { 'Site Area Godown': 'Site Area Godown', 'Jodia Bazaar Godown': 'Jodia Bazaar Godown', Shop: 'Shop' }
// Older browser-only data used these names.
const LEGACY_LOCATION: Record<string, Location> = { 'Jodia Bazaar': 'Jodia Bazaar Godown', 'Godam Site': 'Site Area Godown' }

/** saved=false means the row is open for editing (Edit clicked, or a new row); original = values to restore on Cancel. */
type StockRow = { id: string; location: Location; item: string; weight: string; quantity: string; saved: boolean; original?: { item: string; weight: string; quantity: string } }
type TransferLine = { item: string; to_item?: string; weight: number | null; quantity: number; bags: number | null }
type Transfer = { id: string; from_location: Location; to_location: Location; lines: TransferLine[]; total_quantity: number; created_at: string; edited_at?: string | null; cancelled_at?: string | null }
type DraftLine = { key: string; item: string; quantity: string; bags: string; toItem: string }

const num = (v: string) => Number(v || 0)
const kg = (n: number) => `${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })} kg`
const bagsFor = (quantity: number, weight: number | null) => (weight && weight > 0 ? Math.ceil(quantity / weight) : null)
const monthKey = (iso: string) => iso.slice(0, 7)
const monthLabel = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })
const newDraftLine = (): DraftLine => ({ key: crypto.randomUUID(), item: '', quantity: '', bags: '', toItem: '' })

// Same rules as the database (_norm_item): ignore capitals, extra spaces and punctuation.
export const normItem = (s: string) => s.toLowerCase().replace(/[\s\-_.,()/\\:;'"+&]+/g, ' ').trim()
/** Best existing destination item for a source item: same name (normalised) first; otherwise one whose
 *  words start the same way ("b2 toota" ~ "b2 toota basmati"), needing at least 2 matching words and only
 *  when there is a single clear candidate (preferring the same bag weight). '' = none. */
export function suggestDestination(item: string, weight: number | null, dest: { item: string; weight: number | null }[]) {
  const n = normItem(item)
  if (!n) return ''
  const exact = dest.find(d => normItem(d.item) === n)
  if (exact) return exact.item
  const words = n.split(' ')
  const startsWith = (a: string[], b: string[]) => b.length >= 2 && b.length <= a.length && b.every((w, i) => a[i] === w)
  let found = dest.filter(d => { const w = normItem(d.item).split(' '); return startsWith(words, w) || startsWith(w, words) })
  if (found.length > 1 && weight) found = found.filter(d => d.weight === weight)
  return found.length === 1 ? found[0].item : ''
}
const errorText = (e: unknown) => friendlyError(e)

/**
 * Calls onChange when any of the tables change (Supabase Realtime), and again when the tab
 * becomes visible or the device comes back online, in case live events were missed.
 * Bursts (a transfer touches several rows) are collapsed into one refresh.
 */
function useLiveTable(tables: string[], onChange: () => void) {
  const key = tables.join(',')
  const callback = useRef(onChange)
  callback.current = onChange
  useEffect(() => {
    if (!supabase) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => callback.current(), 250) }
    let channel = supabase.channel(`live-${key}-${crypto.randomUUID()}`)
    for (const table of key.split(',')) channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, refresh)
    channel.subscribe()
    // Catch up after the phone wakes / tab returns, at most every 30 s (realtime covers the rest).
    let last = Date.now()
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - last > 30_000) { last = Date.now(); refresh() } }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', refresh)
      void supabase?.removeChannel(channel)
    }
  }, [key])
}

/**
 * Undo / Redo / Cut are switched off on the stock screens (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z, Ctrl+X, Cmd on Mac,
 * and the right-click / phone "Undo" and "Cut" menu), so typed stock can never jump back to an old value.
 */
function useBlockUndo() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'z' || k === 'y' || k === 'x' || e.code === 'KeyZ' || e.code === 'KeyY' || e.code === 'KeyX') { e.preventDefault(); e.stopPropagation() }
    }
    const onBeforeInput = (e: InputEvent) => { if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo' || e.inputType === 'deleteByCut') { e.preventDefault(); e.stopPropagation() } }
    const onCut = (e: ClipboardEvent) => e.preventDefault()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('beforeinput', onBeforeInput, true)
    window.addEventListener('cut', onCut, true)
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('beforeinput', onBeforeInput, true); window.removeEventListener('cut', onCut, true) }
  }, [])
}

/** canEdit = Stock Report permission (add/edit/delete stock); canTransfer = Stock Transfer permission. */
export function StockReport({ canEdit = true, canTransfer = true }: { canEdit?: boolean; canTransfer?: boolean }) {
  useBlockUndo()
  const [location, setLocation] = useState<Location>('Site Area Godown')
  const [rows, setRows] = useState<StockRow[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<{ text: string; type: 'ok' | 'error' } | null>(null)
  const [view, setView] = useState<'stock' | 'transfer' | 'history'>('stock')
  const [transfer, setTransfer] = useState<{ from: Location; to: Location } | null>(null)
  const [legacyCount, setLegacyCount] = useState(0)

  const notify = (text: string, type: 'ok' | 'error' = 'ok') => setMessage({ text, type })

  // Rows come back in the order they were entered / transferred (sort_order), never re-sorted A-Z.
  // Rows the user is still editing (unsaved) are kept as typed, so a live update never wipes them.
  const load = useCallback(async (quiet = false) => {
    if (!supabase) return
    if (!quiet) setLoading(true)
    const { data, error } = await supabase.from('stock_items').select('id,location,item,weight,quantity,sort_order').order('sort_order').order('created_at')
    if (!quiet) setLoading(false)
    if (error) { if (!quiet) notify(`Could not load stock: ${friendlyError(error)}`, 'error'); return }
    const fresh: StockRow[] = (data || []).map(r => ({ id: r.id, location: r.location, item: r.item, weight: r.weight == null ? '' : String(r.weight), quantity: String(r.quantity), saved: true }))
    setRows(current => {
      const editing = new Map(current.filter(r => !r.saved).map(r => [r.id, r]))
      const merged = fresh.map(r => editing.get(r.id) ?? r)
      const unsavedNew = current.filter(r => !r.saved && r.id.startsWith('new-'))
      return [...merged, ...unsavedNew]
    })
  }, [])

  useEffect(() => { void load() }, [load])

  // Live sync: any change on any device (stock edits or transfers) refreshes this screen.
  useLiveTable(['stock_items', 'stock_transfers'], () => void load(true))

  // Offer a one-time import of stock that was only saved in this browser before.
  useEffect(() => {
    try {
      const legacy = JSON.parse(localStorage.getItem('ahwmb-stock-report') || '{}') as Record<string, { item: string }[]>
      setLegacyCount(Object.values(legacy).flat().filter(r => r.item?.trim()).length)
    } catch { setLegacyCount(0) }
  }, [])

  const importLegacy = async () => {
    if (!supabase) return
    try {
      const legacy = JSON.parse(localStorage.getItem('ahwmb-stock-report') || '{}') as Record<string, { item: string; weight: string; quantity: string }[]>
      const payload = Object.entries(legacy).flatMap(([site, list]) => list
        .filter(r => r.item?.trim())
        .map(r => ({ location: LEGACY_LOCATION[site] || 'Site Area Godown', item: r.item.trim(), weight: num(r.weight) > 0 ? num(r.weight) : null, quantity: Math.max(0, num(r.quantity)) })))
      let imported = 0, skipped = 0
      for (const row of payload) {
        const { error } = await supabase.from('stock_items').insert(row)
        if (!error) imported++
        else if (error.code === '23505') skipped++ // already in the database
        else throw error
      }
      localStorage.removeItem('ahwmb-stock-report')
      setLegacyCount(0)
      notify(`Imported ${imported} items into the database${skipped ? ` (${skipped} already existed)` : ''}.`)
      await load()
    } catch (e) { notify(`Import failed: ${errorText(e)}`, 'error') }
  }

  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const atLocation = rows.filter(r => r.location === location)
  // Search by item name. Rows still being typed (unsaved) always stay visible.
  const visible = query ? atLocation.filter(r => !r.saved || r.item.toLowerCase().includes(query)) : atLocation

  // Typing only changes the one row that is open for editing; nothing is saved until "Save".
  const editRow = (id: string, key: 'item' | 'weight' | 'quantity', value: string) =>
    setRows(current => current.map(r => (r.id === id && !r.saved ? { ...r, [key]: value } : r)))

  /** "Edit": opens only this row, remembering its values for Cancel. */
  const startEdit = (id: string) =>
    setRows(current => current.map(r => (r.id === id && r.saved ? { ...r, saved: false, original: { item: r.item, weight: r.weight, quantity: r.quantity } } : r)))

  /** "Cancel": puts this row back exactly as it was (a new, unsaved row is simply removed). */
  const cancelEdit = (row: StockRow) =>
    setRows(current => row.id.startsWith('new-')
      ? current.filter(r => r.id !== row.id)
      : current.map(r => (r.id === row.id ? { ...r, ...(r.original ?? {}), saved: true, original: undefined } : r)))

  const [savingId, setSavingId] = useState<string | null>(null)
  const saveRow = async (row: StockRow) => {
    if (!supabase || row.saved || savingId) return
    if (!row.item.trim()) { notify('Enter the item name before saving.', 'error'); return }
    if (row.quantity.trim() !== '' && (!Number.isFinite(Number(row.quantity)) || Number(row.quantity) < 0)) { notify('Quantity must be 0 or more.', 'error'); return }
    setSavingId(row.id)
    try { await persistRow(row) } finally { setSavingId(null) }
  }
  const persistRow = async (row: StockRow) => {
    if (!supabase) return
    const payload = { location: row.location, item: row.item.trim(), weight: num(row.weight) > 0 ? num(row.weight) : null, quantity: Math.max(0, num(row.quantity)), updated_at: new Date().toISOString() }
    const isNew = row.id.startsWith('new-')
    const { data, error } = isNew
      ? await supabase.from('stock_items').insert(payload).select('id').single()
      : await supabase.from('stock_items').update(payload).eq('id', row.id).select('id').single()
    if (error) {
      notify(error.code === '23505' ? `${row.item} already exists in ${LOCATION_LABEL[row.location]}.` : `Could not save ${row.item}: ${error.message}. Your typing is kept; try Save again.`, 'error')
      return
    }
    // Only this row is updated on screen; every other row stays exactly as it is.
    setRows(current => current.map(r => (r.id === row.id ? { ...r, id: data.id, item: payload.item, saved: true, original: undefined } : r)))
    notify(`✓ Saved ${payload.item}.`)
  }

  const addRow = () => setRows(current => [...current, { id: `new-${crypto.randomUUID()}`, location, item: '', weight: '', quantity: '', saved: false }])

  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)

  const deleteRow = (row: StockRow) => {
    // A blank row that was never saved is just removed.
    if (row.id.startsWith('new-')) { setRows(current => current.filter(r => r.id !== row.id)); return }
    setConfirm({
      title: 'Are you sure you want to delete this item?',
      detail: `${row.item || 'This item'} (${kg(num(row.quantity))}) will be removed from ${LOCATION_LABEL[row.location]}.`,
      onConfirm: async () => {
        const { data: removed, error } = await supabase!.from('stock_items').delete().eq('id', row.id).select('id')
        if (error) throw error
        if (!removed?.length) throw new Error('Item was not deleted: the database did not remove it (no permission, or it was already removed). Refresh and try again.')
        setRows(current => current.filter(r => r.id !== row.id))
        notify(`✓ Deleted ${row.item} from ${LOCATION_LABEL[row.location]}.`)
      },
    })
  }

  const startTransfer = (to: Location) => {
    // Guard: source = viewed godown, destination = another godown, never the Shop.
    if (!canTransfer || !isGodown(location) || !transferTargets(location).includes(to)) return
    setTransfer({ from: location, to })
    setMessage(null)
    setView('transfer')
  }

  if (view === 'transfer' && transfer) {
    return <TransferForm from={transfer.from} target={transfer.to} rows={rows} onCancel={() => setView('stock')} onDone={async text => { notify(text); setView('stock'); await load(true) }} />
  }
  if (view === 'history') return <TransferHistory location={location} canDelete={canEdit} canChange={canTransfer} onBack={() => setView('stock')} />

  return <section className="panel report-panel">
    <div className="report-heading">
      <div><p className="admin-eyebrow">Daily Basket</p><h2 className="admin-heading">Stock Report</h2><p className="panel-sub">Choose a godown to see its stock. Add or edit items, or send stock to another place.</p></div>
      <div className="stock-heading-actions">
        <button type="button" className="btn-secondary stock-print-btn" onClick={() => printStockReport(location, atLocation.filter(r => r.saved && r.item.trim()))} disabled={loading}><Printer size={17} /> Print</button>
      </div>
    </div>
    <div className="stock-godown-tabs" role="tablist" aria-label="Godown">
      {GODOWNS.map(l => <button key={l} type="button" role="tab" aria-selected={location === l} className={`stock-godown-tab${location === l ? ' is-active' : ''}`} onClick={() => setLocation(l)}>
        <span>{LOCATION_LABEL[l]}</span><small>{rows.filter(r => r.location === l && r.saved).length} items</small>
      </button>)}
    </div>
    {message && <p className={`stock-message stock-message--${message.type}`} role="status">{message.text}</p>}
    {legacyCount > 0 && <div className="stock-legacy"><span>{legacyCount} stock items are saved only in this browser.</span><button type="button" className="btn-secondary" onClick={() => void importLegacy()}>Move them to the database</button></div>}
    {canTransfer && isGodown(location) && <div className="stock-transfer-bar">
      <div className="stock-transfer-bar__text"><Truck size={22} aria-hidden="true" /><div><strong>Send stock from {LOCATION_LABEL[location]}</strong><span>Choose where it goes. The quantity is removed here and added there.</span></div></div>
      <div className="stock-transfer-bar__actions">
        {transferTargets(location).map(to => <button key={to} type="button" className="stock-send-btn" onClick={() => startTransfer(to)}>To {LOCATION_LABEL[to]} <ArrowRight size={16} aria-hidden="true" /></button>)}
      </div>
    </div>}
    <div className="stock-toolbar">
      <label className="stock-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setSearch('') }}
          placeholder={`Search items in ${LOCATION_LABEL[location]}…`} aria-label={`Search items in ${LOCATION_LABEL[location]}`} />
        {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={15} /></button>}
      </label>
      <button type="button" className="btn-secondary stock-history-btn" onClick={() => setView('history')}><History size={16} /> Transfer History</button>
      {canEdit && <button type="button" className="btn-submit report-add" onClick={addRow}><Plus size={17} /> Add Item</button>}
    </div>
    <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Item</th><th>Weight (kg / bag)</th><th>Quantity (kg)</th><th>Bags</th><th aria-label="Actions" /></tr></thead><tbody>
      {loading && <tr><td colSpan={5} className="stock-empty">Loading stock…</td></tr>}
      {!loading && visible.length === 0 && <tr><td colSpan={5} className="stock-empty">{query && atLocation.length ? `No item matching “${search.trim()}” in ${LOCATION_LABEL[location]}.` : `No stock in ${LOCATION_LABEL[location]} yet. Click “Add Item”.`}</td></tr>}
      {visible.map(row => <tr key={row.id}>
        {(() => {
          const open = canEdit && !row.saved
          const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void saveRow(row) } else if (e.key === 'Escape') cancelEdit(row) }
          return <>
            <td data-label="Item"><input className="report-cell-input" value={row.item} onChange={e => editRow(row.id, 'item', e.target.value)} onKeyDown={onEnter} placeholder="e.g. Chana Dal" readOnly={!open} /></td>
            <td data-label="Weight (kg / bag)"><input className="report-cell-input" type="number" min="1" value={row.weight} onChange={e => editRow(row.id, 'weight', e.target.value)} onKeyDown={onEnter} placeholder="50" readOnly={!open} /></td>
            <td data-label="Quantity (kg)"><input className="report-cell-input" type="number" min="0" value={row.quantity} onChange={e => editRow(row.id, 'quantity', e.target.value)} onKeyDown={onEnter} placeholder="500" readOnly={!open} /></td>
            <td data-label="Bags"><input className="report-cell-input stock-bags" value={bagsFor(num(row.quantity), num(row.weight) || null) ?? '—'} readOnly aria-label="Auto calculated bags" /></td>
            <td data-label="Actions" className="stock-row-actions">{canEdit && (open
              ? <>
                <button type="button" className="ledger-edit-btn" onClick={() => void saveRow(row)} disabled={savingId !== null}>{savingId === row.id ? 'Saving…' : 'Save'}</button>
                <button type="button" className="ledger-delete-btn" onClick={() => cancelEdit(row)} disabled={savingId === row.id}>Cancel</button>
              </>
              : <>
                <button type="button" className="ledger-edit-btn" onClick={() => startEdit(row.id)}>Edit</button>
                <button type="button" className="ledger-delete-btn" onClick={() => deleteRow(row)} aria-label={`Delete ${row.item}`}><Trash2 size={14} /> Delete</button>
              </>)}</td>
          </>
        })()}
      </tr>)}
    </tbody></table></div>
    {confirm && <ConfirmModal request={confirm} onClose={() => setConfirm(null)} />}
  </section>
}

function TransferForm({ from, target, rows, onCancel, onDone }: { from: Location; target: Location; rows: StockRow[]; onCancel: () => void; onDone: (text: string) => void }) {
  const [lines, setLines] = useState<DraftLine[]>([newDraftLine()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const available = useMemo(() => rows.filter(r => r.location === from && r.saved && num(r.quantity) > 0), [rows, from])
  const destItems = useMemo(() => rows.filter(r => r.location === target && r.saved && r.item.trim()).map(r => ({ item: r.item, weight: num(r.weight || '') || null })), [rows, target])
  const stockOf = (item: string) => available.find(r => r.item === item)

  const setLine = (key: string, patch: Partial<DraftLine>) => setLines(current => current.map(l => {
    if (l.key !== key) return l
    const next = { ...l, ...patch }
    const weight = num(stockOf(next.item)?.weight || '') || null
    // Keep quantity (kg) and bags in sync when the item has a bag weight.
    if ('quantity' in patch) next.bags = weight ? String(bagsFor(num(next.quantity), weight) ?? '') : ''
    if ('bags' in patch && weight) next.quantity = next.bags ? String(num(next.bags) * weight) : ''
    if ('item' in patch) { next.quantity = ''; next.bags = ''; next.toItem = suggestDestination(next.item, weight, destItems) }
    return next
  }))

  // The same item may appear on several lines; together they may not exceed the stock.
  const totalFor = (item: string) => lines.filter(l => l.item === item).reduce((a, l) => a + num(l.quantity), 0)
  const problems = lines.map(l => {
    if (!l.item) return 'Choose an item'
    const stock = stockOf(l.item)
    if (!stock) return 'Not available here'
    if (num(l.quantity) <= 0) return 'Enter a quantity'
    if (totalFor(l.item) > num(stock.quantity)) return `Only ${kg(num(stock.quantity))} available${lines.filter(o => o.item === l.item).length > 1 ? ' (all lines of this item together)' : ''}`
    return ''
  })
  const total = lines.reduce((s, l) => s + num(l.quantity), 0)
  const validRoute = transferTargets(from).includes(target)
  const canConfirm = validRoute && !busy && lines.length > 0 && problems.every(p => !p)

  const confirm = async () => {
    if (!supabase || !canConfirm) return
    setBusy(true); setError('')
    const { error: rpcError } = await supabase.rpc('transfer_stock', { p_from: from, p_to: target, p_lines: lines.map(l => ({ item: l.item, quantity: num(l.quantity), ...(l.toItem ? { to_item: l.toItem } : {}) })) })
    setBusy(false)
    if (rpcError) { setError(friendlyError(rpcError)); return }
    onDone(`✓ ${lines.length} item${lines.length === 1 ? '' : 's'} (${kg(total)}) shifted from ${LOCATION_LABEL[from]} to ${LOCATION_LABEL[target]}.`)
  }

  return <section className="panel report-panel">
    <div className="report-heading">
      <div><p className="admin-eyebrow">STOCK TRANSFER</p><h2 className="admin-heading">{LOCATION_LABEL[from]} → {LOCATION_LABEL[target]}</h2>
        <p className="panel-sub">List every item moving from {LOCATION_LABEL[from]} to {LOCATION_LABEL[target]}, then confirm.</p></div>
      <button type="button" className="btn-secondary" onClick={onCancel}><X size={16} /> Cancel</button>
    </div>
    <div className="transfer-route">
      <label>From<span className="transfer-source">{LOCATION_LABEL[from]}</span></label>
      <ArrowRight size={22} aria-hidden="true" />
      <label>To<span className="transfer-target">{LOCATION_LABEL[target]}</span></label>
    </div>
    {available.length === 0
      ? <p className="stock-empty">There is no stock in {LOCATION_LABEL[from]} to shift. Add stock there first.</p>
      : <>
        <div className="report-table-wrap"><table className="report-table transfer-table"><thead><tr><th>Item</th><th>Available</th><th>Quantity (kg)</th><th>Bags</th><th aria-label="Remove" /></tr></thead><tbody>
          {lines.map((l, i) => {
            const stock = stockOf(l.item)
            const weight = num(stock?.weight || '') || null
            return <tr key={l.key}>
              <td data-label="Item"><ItemPicker value={l.item} onChange={item => setLine(l.key, { item })}
                options={available.map(r => ({ item: r.item, hint: kg(num(r.quantity)) }))} /></td>
              <td data-label="Available" className="transfer-available">{stock ? `${kg(num(stock.quantity))}${weight ? ` · ${bagsFor(num(stock.quantity), weight)} bags` : ''}` : '—'}</td>
              <td data-label="Quantity (kg)"><input className="report-cell-input" type="number" min="0" value={l.quantity} disabled={!l.item} onChange={e => setLine(l.key, { quantity: e.target.value })} placeholder="kg" />
                {problems[i] && l.item && l.quantity && <small className="transfer-problem">{problems[i]}</small>}</td>
              <td data-label="Bags"><input className="report-cell-input" type="number" min="0" value={l.bags} disabled={!weight} onChange={e => setLine(l.key, { bags: e.target.value })} placeholder={weight ? 'bags' : '—'} /></td>
              <td data-label="Remove" className="stock-row-actions"><button type="button" className="ledger-delete-btn"
                // Several lines: remove only this one. Last line: clear it (item, kg and bags) so a fresh item can be picked.
                onClick={() => setLines(c => c.length > 1 ? c.filter(x => x.key !== l.key) : [newDraftLine()])}
                aria-label={lines.length > 1 ? 'Remove this line (not saved yet)' : 'Clear this line (not saved yet)'}><X size={14} /> Remove</button></td>
            </tr>
          })}
        </tbody></table></div>
        <button type="button" className="btn-secondary transfer-add" onClick={() => setLines(c => [...c, newDraftLine()])} ><Plus size={16} /> Add another item</button>
      </>}
    {error && <p className="stock-message stock-message--error" role="alert">{error}</p>}
    <div className="transfer-confirm-bar">
      <div><span>Total moving</span><strong>{kg(total)}</strong><small>{LOCATION_LABEL[from]} → {LOCATION_LABEL[target]}</small></div>
      <button type="button" className="btn-submit" disabled={!canConfirm} onClick={() => void confirm()}><Truck size={18} /> {busy ? 'Shifting…' : 'Confirm Transfer'}</button>
    </div>
  </section>
}

const LAST_10_DAYS = 'last-10-days'
const ALL_TIME = 'all'

function TransferHistory({ location, onBack, canDelete, canChange }: { location: Location; onBack: () => void; canDelete: boolean; canChange: boolean }) {
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [month, setMonth] = useState('')
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [itemSearch, setItemSearch] = useState('')

  const load = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    const all: Transfer[] = []
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from('stock_transfers').select('*').eq('from_location', location).order('created_at', { ascending: false }).range(offset, offset + 999)
      if (error) { setMessage(`Could not load history: ${friendlyError(error)}`); break }
      all.push(...(data as Transfer[]))
      if (!data || data.length < 1000) break
    }
    setTransfers(all)
    setLoading(false)
  }, [location])
  useEffect(() => { void load() }, [load])
  useLiveTable(['stock_transfers'], () => void load())

  const months = useMemo(() => [...new Set(transfers.map(t => monthKey(t.created_at)))], [transfers])
  useEffect(() => { if (month !== LAST_10_DAYS && month !== ALL_TIME && !months.includes(month)) setMonth(months[0] || '') }, [months, month])
  // Period: one month, the last 10 days (today and the 9 days before it, across month ends) or everything.
  const tenDaysFrom = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 9); return d.getTime() }, [transfers])
  const inPeriod = transfers.filter(t => month === ALL_TIME ? true : month === LAST_10_DAYS ? new Date(t.created_at).getTime() >= tenDaysFrom : monthKey(t.created_at) === month)
  // Item search: case-insensitive part of the item name (or the item it went into), in any line of a transfer.
  const query = normItem(itemSearch)
  const lineMatches = (l: TransferLine) => !!query && (normItem(l.item).includes(query) || (!!l.to_item && normItem(l.to_item).includes(query)))
  const shown = query ? inPeriod.filter(t => t.lines.some(lineMatches)) : inPeriod
  // Summary for the searched item: reversed transfers are listed but not counted (their stock went back).
  const counted = shown.filter(t => !t.cancelled_at)
  const matchKg = counted.reduce((a, t) => a + t.lines.filter(lineMatches).reduce((b, l) => b + (Number(l.quantity) || 0), 0), 0)
  const matchBags = counted.reduce((a, t) => a + t.lines.filter(lineMatches).reduce((b, l) => b + (Number(l.bags) || 0), 0), 0)
  const reversedCount = shown.length - counted.length
  const periodLabel = month === ALL_TIME ? 'all time' : month === LAST_10_DAYS ? 'the last 10 days' : monthLabel(month)


  return <section className="panel report-panel">
    <div className="report-heading">
      <div><p className="admin-eyebrow">STOCK</p><h2 className="admin-heading">{LOCATION_LABEL[location]} — Transfer History</h2><p className="panel-sub">Only transfers sent from {LOCATION_LABEL[location]}. Every confirmed transfer is preserved with its reversal history.</p></div>
      <button type="button" className="btn-secondary" onClick={onBack}>← Back to Stock</button>
    </div>
    {message && <p className="stock-message stock-message--ok" role="status">{message}</p>}
    {loading ? <p className="stock-empty">Loading…</p> : months.length === 0 ? <p className="stock-empty">No transfers yet.</p> : <>
      <div className="site-tabs stock-toolbar">
        <select className="stock-location-select" value={month} onChange={e => setMonth(e.target.value)} aria-label="Period">
          <option value={LAST_10_DAYS}>Last 10 Days</option>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          <option value={ALL_TIME}>All</option>
        </select>
        <label className="stock-search transfer-item-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" value={itemSearch} onChange={e => setItemSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setItemSearch('') }}
            placeholder="Search item name (e.g. Mujhahid basmati, Laal lobia)..." aria-label="Search transfers by item name" />
          {itemSearch && <button type="button" onClick={() => setItemSearch('')} aria-label="Clear item search"><X size={15} /></button>}
        </label>
        <span className="stock-location-label">{shown.length} transfer{shown.length === 1 ? '' : 's'}</span>
      </div>
      {query && <div className="transfer-search-summary" role="status">
        <span><b>{counted.length}</b> transfer{counted.length === 1 ? '' : 's'} of “{itemSearch.trim()}” in {periodLabel}</span>
        <span>Total deducted <b>{kg(matchKg)}</b></span>
        <span><b>{matchBags ? matchBags.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}</b> bags</span>
        {reversedCount > 0 && <small>{reversedCount} reversed transfer{reversedCount === 1 ? '' : 's'} shown but not counted</small>}
      </div>}
      <div className="transfer-history">
        {shown.length === 0 && <p className="stock-empty">{query ? `No transfers of “${itemSearch.trim()}” in ${periodLabel}.` : `No transfers in ${periodLabel}.`}</p>}
        {shown.map(t => <TransferCard key={t.id} transfer={t} canChange={canChange} isMatch={lineMatches} onConfirm={setConfirm} onChanged={text => { setMessage(text); void load() }} />)}
      </div>
    </>}
    {confirm && <ConfirmModal request={confirm} onClose={() => setConfirm(null)} />}
  </section>
}

const when = (iso: string) => ddmmyyyyTime(iso)
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
/** Item name for print/PDF: the whole name (brackets included), Urdu kept as one right-to-left run in a proper Urdu font. */
const nameHtml = (v: string) => `<span class="nm">${escapeHtml(v.trim()).replace(/[\u0600-\u06ff](?:[\u0600-\u06ff\u200c\u200d \d.,،-]*[\u0600-\u06ff])?/g, run => `<span class="ur" dir="rtl" lang="ur">${run}</span>`)}</span>`
/** Quantity for print/PDF: plain digits and "kg" kept together on one line. */
const kgPrint = (n: number) => `${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 })}&nbsp;kg`

/** Printable transfer slip (gate pass), printed through a hidden same-origin frame. */
function printTransfer(t: Transfer) {
  const rows = t.lines.map((l, i) => `<tr><td class="n">${i + 1}</td><td>${nameHtml(l.item)}</td><td class="r">${kgPrint(Number(l.quantity))}</td><td class="r">${l.bags ?? '—'}</td></tr>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=block"><title>Stock Transfer — ${escapeHtml(when(t.created_at))}</title><style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; color: #000; font: 600 14px/1.5 Arial, Helvetica, "Noto Naskh Arabic", sans-serif; } .nm { overflow-wrap: anywhere; } .ur { font-family: "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif; font-weight: 700; direction: rtl; unicode-bidi: isolate; } .r { white-space: nowrap; }
    .sheet { margin: 14mm; border: 2px solid #000; padding: 10mm; }
    .head { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #000; padding-bottom: 6mm; margin-bottom: 6mm; }
    .head img { width: 18mm; height: 18mm; border-radius: 50%; filter: grayscale(1) contrast(1.4); }
    h1 { margin: 0; font-size: 24px; letter-spacing: 1px; }
    .sub { margin: 2px 0 0; font-size: 13px; }
    .route { display: flex; justify-content: space-between; gap: 10px; padding: 4mm 5mm; border: 1.5px solid #000; margin-bottom: 6mm; font-size: 16px; }
    .route b { font-size: 17px; }
    .meta { margin-bottom: 5mm; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #000; padding: 7px 10px; text-align: left; }
    th { background: #000; color: #fff; }
    td.n { width: 12mm; text-align: center; } .r { text-align: right; }
    tfoot td { font-size: 16px; background: #eee; }
    .sign { display: flex; justify-content: space-between; gap: 20mm; margin-top: 22mm; }
    .sign div { flex: 1; border-top: 1.5px solid #000; padding-top: 2mm; text-align: center; font-size: 13px; }
  </style></head><body><div class="sheet">
    <div class="head"><img src="${window.location.origin}/logo.png" alt=""><div><h1>STOCK TRANSFER SLIP</h1><p class="sub">AHWMB · Jodia Bazaar, Karachi</p></div></div>
    <div class="route"><span>From<br><b>${escapeHtml(LOCATION_LABEL[t.from_location] ?? t.from_location)}</b></span><span style="text-align:right">To<br><b>${escapeHtml(LOCATION_LABEL[t.to_location] ?? t.to_location)}</b></span></div>
    <div class="meta">Date: <b>${escapeHtml(when(t.created_at))}</b>${t.edited_at ? ` &nbsp;·&nbsp; Edited: ${escapeHtml(when(t.edited_at))}` : ''} &nbsp;·&nbsp; Ref: <b>${t.id.slice(0, 8).toUpperCase()}</b></div>
    <table><thead><tr><th>#</th><th>Item</th><th class="r">Quantity</th><th class="r">Bags</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td></td><td>Total</td><td class="r">${kgPrint(Number(t.total_quantity))}</td><td class="r">${t.lines.reduce((a, l) => a + (Number(l.bags) || 0), 0) || '—'}</td></tr></tfoot></table>
    <div class="sign"><div>Sent by</div><div>Received by</div></div>
  </div></body></html>`
  printHtml(html, `stock-transfer-${t.created_at.slice(0, 10)}.pdf`)
}

type EditLine = { key: string; item: string; quantity: string }

/** One transfer in the history, with Edit / Delete / Print. Edit and Delete keep stock correct. */
function TransferCard({ transfer: t, canChange, onChanged, onConfirm, isMatch }: { transfer: Transfer; canChange: boolean; onChanged: (text: string) => void; onConfirm: (request: ConfirmRequest) => void; isMatch?: (line: TransferLine) => boolean }) {
  const [editing, setEditing] = useState(false)
  const [lines, setLines] = useState<EditLine[]>([])
  const [sourceStock, setSourceStock] = useState<{ item: string; quantity: number }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const startEdit = async () => {
    setError('')
    setLines(t.lines.map(l => ({ key: crypto.randomUUID(), item: l.item, quantity: String(l.quantity) })))
    setEditing(true)
    const { data } = await supabase!.from('stock_items').select('item,quantity').eq('location', t.from_location).order('sort_order')
    setSourceStock((data || []).map(r => ({ item: r.item, quantity: Number(r.quantity) })))
  }

  // What can be sent for an item = what is left at the source + what this transfer already sent.
  const already = (item: string) => t.lines.filter(l => l.item.toLowerCase() === item.toLowerCase()).reduce((a, l) => a + Number(l.quantity), 0)
  const maxFor = (item: string) => (sourceStock.find(r => r.item.toLowerCase() === item.toLowerCase())?.quantity ?? 0) + already(item)
  const totalFor = (item: string) => lines.filter(l => l.item.toLowerCase() === item.toLowerCase()).reduce((a, l) => a + num(l.quantity), 0)
  const problems = lines.map(l => {
    if (!l.item) return 'Choose an item'
    if (num(l.quantity) <= 0) return 'Enter a quantity'
    if (sourceStock.length && totalFor(l.item) > maxFor(l.item)) return `Only ${kg(maxFor(l.item))} available`
    return ''
  })
  const canSave = !busy && lines.length > 0 && problems.every(p => !p)
  const choices = [...new Set([...t.lines.map(l => l.item), ...sourceStock.filter(r => r.quantity > 0).map(r => r.item)])]

  const save = async () => {
    if (!canSave) return
    setBusy(true); setError('')
    // Keep where each item went last time (e.g. "b2 toota basmati" -> "b2 toota").
    const into = (item: string) => t.lines.find(x => x.item.toLowerCase() === item.toLowerCase())?.to_item
    const { error: rpcError } = await supabase!.rpc('edit_transfer', { p_id: t.id, p_lines: lines.map(l => ({ item: l.item, quantity: num(l.quantity), ...(into(l.item) ? { to_item: into(l.item) } : {}) })) })
    setBusy(false)
    if (rpcError) { setError(friendlyError(rpcError)); return }
    setEditing(false)
    onChanged('✓ Transfer updated. Stock in both godowns was adjusted.')
  }

  const remove = () => {
    const source = LOCATION_LABEL[t.from_location] ?? t.from_location
    onConfirm({
      title: 'Reverse this transfer?',
      confirmLabel: 'Reverse transfer',
      detail: `The stock still in ${LOCATION_LABEL[t.to_location] ?? t.to_location} will be moved back to ${source}: ${t.lines.map(l => `${l.item} ${kg(Number(l.quantity))}`).join(', ')}. If there is insufficient stock, reversal will stop and nothing will change. The original record is retained.`,
      onConfirm: async () => {
        setError('')
        const { data, error: rpcError } = await supabase!.rpc('delete_transfer', { p_id: t.id })
        if (rpcError) throw rpcError
        // The new RPC reverses all lines atomically and retains the original record.
        const result = (data || {}) as { returned?: { item: string; quantity: number }[]; not_returned?: { item: string; quantity: number }[] }
        const returned = (result.returned || []).reduce((a, l) => a + Number(l.quantity), 0)
        const missing = result.not_returned || []
        onChanged(`✓ Transfer reversed. Original record retained.${returned ? ` ${kg(returned)} moved back to ${source}.` : ''}${missing.length ? ` Not returned (no longer in stock): ${missing.map(l => `${l.item} ${kg(Number(l.quantity))}`).join(', ')}.` : ''}`)
      },
    })
  }

  return <article className={`transfer-card${editing ? ' transfer-card--editing' : ''}`}>
    <header><strong>{LOCATION_LABEL[t.from_location] ?? t.from_location} <ArrowRight size={14} /> {LOCATION_LABEL[t.to_location] ?? t.to_location}</strong>
      <span>{when(t.created_at)}{t.edited_at ? ` · edited ${when(t.edited_at)}` : ''}</span></header>
    {!editing
      ? <ul>{t.lines.map((l, i) => <li key={`${i}-${l.item}`} className={isMatch?.(l) ? 'transfer-line--match' : undefined}><span>{l.item}{l.to_item && normItem(l.to_item) !== normItem(l.item) ? ` → ${l.to_item}` : ''}</span><span>{kg(Number(l.quantity))}{l.bags ? ` · ${l.bags} bags` : ''}</span></li>)}</ul>
      : <div className="transfer-edit">
        {lines.map((l, i) => <div key={l.key} className="transfer-edit-row">
          <ItemPicker value={l.item} onChange={item => setLines(c => c.map(x => x.key === l.key ? { ...x, item } : x))}
            options={choices.map(item => ({ item, hint: sourceStock.length ? kg(maxFor(item)) : undefined }))} />
          <input className="report-cell-input" type="number" min="0" value={l.quantity} onChange={e => setLines(c => c.map(x => x.key === l.key ? { ...x, quantity: e.target.value } : x))} placeholder="kg" aria-label="Quantity (kg)" />
          <button type="button" className="ledger-delete-btn" onClick={() => setLines(c => c.filter(x => x.key !== l.key))} disabled={lines.length === 1} aria-label="Remove this line (not saved yet)"><X size={14} /> Remove</button>
          {problems[i] && l.item && <small className="transfer-problem">{problems[i]}</small>}
        </div>)}
        <button type="button" className="btn-secondary transfer-add" onClick={() => setLines(c => [...c, { key: crypto.randomUUID(), item: '', quantity: '' }])}><Plus size={15} /> Add item</button>
      </div>}
    {error && <p className="stock-message stock-message--error" role="alert">{error}</p>}
    <footer>
      <span className="transfer-total"><Check size={14} /> Total {editing ? kg(lines.reduce((a, l) => a + num(l.quantity), 0)) : kg(Number(t.total_quantity))}</span>
      <span className="transfer-actions">
        {editing ? <>
          <button type="button" className="btn-secondary" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
          <button type="button" className="btn-submit" onClick={() => void save()} disabled={!canSave}>{busy ? 'Saving…' : 'Save changes'}</button>
        </> : <>
          {t.cancelled_at && <span className="stock-message">Reversed — history retained</span>}
          {canChange && !t.cancelled_at && <button type="button" className="ledger-edit-btn" onClick={() => void startEdit()} disabled={busy}><Pencil size={14} /> Edit</button>}
          {canChange && !t.cancelled_at && <button type="button" className="ledger-delete-btn" onClick={remove} disabled={busy}><Trash2 size={14} /> Reverse</button>}
          <button type="button" className="ledger-print-btn" onClick={() => printTransfer(t)}><Printer size={14} /> Print</button>
        </>}
      </span>
    </footer>
  </article>
}

/** Prints a standalone document (only it reaches paper: no buttons, menus or headers). Works on phones too. */
const printHtml = (html: string, filename?: string, format?: 'a4' | 'a5', pdf?: () => Promise<Blob>) => printDocument(html, null, { filename, format, pdf })

/** Month-end stock audit sheet for one godown: Item, Weight, Quantity (kg), Bags, with totals. */
function printStockReport(location: Location, rows: StockRow[]) {
  const now = new Date()
  // Computer: open the premium PDF in a new tab (the browser's PDF viewer has Print and Download).
  if (!isMobileDevice()) {
    const tab = window.open('', '_blank') // opened at the click so it isn't blocked
    if (tab) {
      tab.document.write('<!doctype html><title>Stock Report</title><p style="font:16px Arial;padding:24px">Preparing the Stock Report PDF…</p>')
      void import('../lib/stockPdf')
        .then(m => m.buildStockReportPdf(LOCATION_LABEL[location], rows.map(r => ({ item: r.item, weight: num(r.weight) || null, quantity: num(r.quantity), bags: bagsFor(num(r.quantity), num(r.weight) || null) })), now))
        .then(blob => { tab.location.href = URL.createObjectURL(blob) })
        .catch(() => { tab.close() })
      return
    }
  }
  const totalKg = rows.reduce((a, r) => a + num(r.quantity), 0)
  const totalBags = rows.reduce((a, r) => a + (bagsFor(num(r.quantity), num(r.weight) || null) ?? 0), 0)
  const body = rows.length
    ? rows.map((r, i) => {
      const bags = bagsFor(num(r.quantity), num(r.weight) || null)
      return `<tr><td class="n">${i + 1}</td><td>${nameHtml(r.item)}</td><td class="r">${r.weight ? kgPrint(num(r.weight)) : '-'}</td><td class="r">${kgPrint(num(r.quantity))}</td><td class="r">${bags ?? '—'}</td></tr>`
    }).join('')
    : '<tr><td colspan="5" class="empty">No stock recorded</td></tr>'
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=block"><title>Stock Report — ${escapeHtml(LOCATION_LABEL[location])}</title><style>
    /* margin 0 removes the browser's own URL/date header and footer; .sheet adds the page margin. */
    @page { size: A5 portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; color: #000; font: 600 10.5px/1.35 Arial, Helvetica, "Noto Naskh Arabic", sans-serif; } .nm { overflow-wrap: anywhere; } .ur { font-family: "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif; font-weight: 700; direction: rtl; unicode-bidi: isolate; } .r { white-space: nowrap; }
    .sheet { margin: 7mm; border: 1.5px solid #000; padding: 5mm; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    .head { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #000; padding-bottom: 3mm; margin-bottom: 3mm; }
    .head img { width: 12mm; height: 12mm; border-radius: 50%; filter: grayscale(1) contrast(1.4); }
    h1 { margin: 0; font-size: 17px; letter-spacing: 1px; }
    .sub { margin: 1px 0 0; font-size: 10px; }
    .meta { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 3mm; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    table { table-layout: fixed; } th, td { border: 1px solid #000; padding: 3px 5px; text-align: left; word-break: break-word; }
    th { background: #000; color: #fff; font-size: 9.5px; text-transform: uppercase; letter-spacing: .4px; }
    th:nth-child(1), td.n { width: 7mm; text-align: center; } th:nth-child(3) { width: 21mm; } th:nth-child(4) { width: 25mm; } th:nth-child(5) { width: 13mm; } .r { text-align: right; font-variant-numeric: tabular-nums; }
    td.empty { text-align: center; padding: 14px; }
    tr.total td { background: #eee; font-size: 12px; border-top: 2px solid #000; }
    .sign { display: flex; justify-content: space-between; gap: 12mm; margin-top: 12mm; break-inside: avoid; }
    .sign div { flex: 1; border-top: 1.5px solid #000; padding-top: 1.5mm; text-align: center; font-size: 10px; }
  </style></head><body><div class="sheet">
    <div class="head"><img src="${window.location.origin}/logo.png" alt=""><div><h1>STOCK REPORT</h1><p class="sub">AHWMB · Jodia Bazaar, Karachi</p></div></div>
    <div class="meta"><span>Location: <b>${escapeHtml(LOCATION_LABEL[location])}</b></span><span>Date: <b>${escapeHtml(ddmmyyyy(now))}</b>, ${escapeHtml(now.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' }))}</span></div>
    <table>
      <thead><tr><th>#</th><th>Item Name</th><th class="r">Weight (kg/bag)</th><th class="r">Total Qty (kg)</th><th class="r">Bags</th></tr></thead>
      <tbody>${body}${rows.length ? `<tr class="total"><td></td><td>Total (${rows.length} item${rows.length === 1 ? '' : 's'})</td><td></td><td class="r">${kgPrint(totalKg)}</td><td class="r">${totalBags || '—'}</td></tr>` : ''}</tbody>
    </table>
    <div class="sign"><div>Checked by</div><div>Approved by</div></div>
  </div></body></html>`, `stock-report-${location}-${new Date().toISOString().slice(0, 10)}.pdf`, 'a5', () => import('../lib/stockPdf').then(m => m.buildStockReportPdf(LOCATION_LABEL[location], rows.map(r => ({ item: r.item, weight: num(r.weight) || null, quantity: num(r.quantity), bags: bagsFor(num(r.quantity), num(r.weight) || null) })), now)))
}

type ConfirmRequest = { title: string; detail?: string; confirmLabel?: string; onConfirm: () => Promise<void> }

/** Cancel / Delete confirmation pop-up. Esc or clicking outside cancels. */
function ConfirmModal({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancelRef.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  const confirm = async () => {
    setBusy(true); setError('')
    try { await request.onConfirm(); onClose() }
    catch (e) { setError(errorText(e)); setBusy(false) }
  }
  return <div className="confirm-overlay" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" onClick={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
    <div className="confirm-modal">
      <div className="confirm-icon" aria-hidden="true"><AlertTriangle size={26} /></div>
      <h3 id="confirm-title">{request.title}</h3>
      {request.detail && <p>{request.detail}</p>}
      {error && <p className="stock-message stock-message--error" role="alert">{error}</p>}
      <div className="confirm-actions">
        <button ref={cancelRef} type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="confirm-delete" onClick={() => void confirm()} disabled={busy}><Trash2 size={16} /> {busy ? 'Deleting…' : request.confirmLabel || 'Delete'}</button>
      </div>
    </div>
  </div>
}

/**
 * Searchable item picker. The list floats above the page (position: fixed), so it is never
 * cut off by the scrolling table, with a solid background, its own scroll and keyboard support.
 * Every item can be picked on any line, as often as needed.
 */
function ItemPicker({ value, onChange, options, placeholder = 'Select or type item…' }: {
  value: string
  onChange: (item: string) => void
  options: { item: string; hint?: string }[]
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const [box, setBox] = useState<{ left: number; top: number; width: number; maxHeight: number; above: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const q = text.trim().toLowerCase()
  const filtered = q ? options.filter(o => o.item.toLowerCase().includes(q)) : options

  const place = useCallback(() => {
    const rect = inputRef.current?.getBoundingClientRect()
    if (!rect) return
    const viewH = window.visualViewport?.height ?? window.innerHeight
    const below = viewH - rect.bottom - 12
    const above = rect.top - 12
    const showAbove = below < 220 && above > below
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - 16)
    setBox({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width, top: showAbove ? rect.top - 4 : rect.bottom + 4, maxHeight: Math.min(320, showAbove ? above : below), above: showAbove })
  }, [])

  useEffect(() => {
    if (!open) return
    place()
    const onMove = () => place()
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!inputRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false)
    }
    // Phones: the on-screen keyboard resizes/scrolls the visual viewport; follow it.
    const vv = window.visualViewport
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    vv?.addEventListener('resize', onMove)
    vv?.addEventListener('scroll', onMove)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
      vv?.removeEventListener('resize', onMove)
      vv?.removeEventListener('scroll', onMove)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open, place])

  useEffect(() => { listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const choose = (item: string) => { onChange(item); setText(''); setOpen(false) }
  const openList = () => { setText(''); setActive(Math.max(0, options.findIndex(o => o.item === value))); setOpen(true) }

  return <div className="item-picker">
    <input ref={inputRef} className="report-cell-input item-picker-input" value={open ? text : value} placeholder={open && value ? value : placeholder}
      onFocus={openList} onClick={() => { if (!open) openList() }}
      onChange={e => { setText(e.target.value); setActive(0); if (!open) setOpen(true) }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) openList(); else setActive(a => Math.min(a + 1, filtered.length - 1)) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
        else if (e.key === 'Enter') { if (open && filtered[active]) { e.preventDefault(); choose(filtered[active].item) } }
        else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
      }}
      role="combobox" aria-expanded={open} aria-autocomplete="list" aria-label="Item" autoComplete="off" />
    {open && box && createPortal(<ul ref={listRef} className="item-picker-list" role="listbox"
      style={{ left: box.left, width: box.width, maxHeight: box.maxHeight, ...(box.above ? { bottom: (window.visualViewport?.height ?? window.innerHeight) - box.top } : { top: box.top }) }}>
      {filtered.length === 0 && <li className="item-picker-empty">No item matches “{text.trim()}”</li>}
      {filtered.map((o, i) => <li key={o.item} role="option" aria-selected={o.item === value} data-active={i === active}
        className={`item-picker-option${i === active ? ' is-active' : ''}${o.item === value ? ' is-selected' : ''}`}
        onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(o.item)}>
        <span>{o.item}</span>{o.hint && <small>{o.hint}</small>}
      </li>)}
    </ul>, document.body)}
  </div>
}
