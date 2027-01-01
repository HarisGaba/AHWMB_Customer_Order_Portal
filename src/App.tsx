import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { jsPDF as JsPdf } from 'jspdf'
import {
  AlertCircle, Check, ChevronDown, FileDown, Info, Languages, LogIn, LogOut,
  MapPin, MessageCircle, Navigation, PackageCheck, Phone, Plus,
  ReceiptText, RefreshCw, Send, ShoppingBag, Trash2, UserRound, X,
  Truck, ShieldCheck, Headphones, Tag, LayoutGrid, Mail, Menu,
  CookingPot, Bean, Flame, Wheat, Sprout, Nut, Droplets, ChevronRight, Copy,
} from 'lucide-react'
import { checkClient, clientFor, openPosFromPortal, signOutEverywhere, supabase } from './lib/supabase'
import { isMobileDevice, openPrintTab, printDocument } from './lib/print'
import { can, fetchAccess, hasPortalAccess, hasPosAccess, homePathFor, useLiveAccess, type Access, type Permission } from './lib/access'
import { calculateFinancials, calculateLineTotal, canonicalCategory, multiplyCurrency, roundCurrency, PRODUCT_CATALOG, sumLineTotals, type CatalogProduct } from './lib/pricing'
import { validOrderQuantity, validCustomerUnit } from './lib/orderValidation'
import { ConnectionStatus } from './components/ConnectionStatus'
import { searchOrders } from './lib/searchOrders'
import { CustomerAccounts } from './components/CustomerAccounts'
import { saveCustomerOrder, saveStaffOrder } from './lib/saveRequests'
import { friendlyError } from './lib/errors'
import { saveInvoice } from './lib/invoiceSave'
import { CustomerAccount, localPhone, readCustomerProfile } from './components/CustomerAccount'
import { encodeOrderTag } from './lib/commission'
import { PurchaseReport } from './components/PurchaseReport'
export { PurchaseReport } from './components/PurchaseReport'
import { PurchaseSection } from './components/PurchaseAccounts'
export { PurchaseSection } from './components/PurchaseAccounts'
import { useUrlView } from './hooks/useUrlView'
/** A normal left click stays in this tab; Ctrl/Cmd/Shift-click and middle-click open a new tab as usual. */
const plainClick = (e: React.MouseEvent) => !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)
import { canLeaveScreen, useUnsavedChanges } from './hooks/useUnsavedChanges'
import { useDraftOrder } from './hooks/useDraftOrder'
import { InstallBanner } from './components/InstallBanner'
import { PushBanner } from './components/PushBanner'
import { AccessDenied, UsersAdmin } from './components/UsersAdmin'

let runtimeCatalog: CatalogProduct[] = [...PRODUCT_CATALOG]
/** Changes every time the product list is reloaded, so screens rebuild their category lists. */
let catalogRevision = 0
/** Products saved in the database (added, edited, or hidden by Delete). */
type DbProduct = { id: string; name: string; category: string; archived_at?: string | null; original_name?: string | null }
let dbProducts: DbProduct[] = []
const readLocalProducts = (): CatalogProduct[] => { try { return JSON.parse(localStorage.getItem('ahwmb-extra-products') || '[]') as CatalogProduct[] } catch { return [] } }
/** A product row with this category is "deleted" (hidden from menus, kept in the database). */
const HIDDEN_CATEGORY = '__HIDDEN__'
const isHiddenRow = (r: DbProduct) => r.category === HIDDEN_CATEGORY || !!r.archived_at
/** Saved products (edits/additions) come first and replace a built-in product of the same name;
 *  hidden rows remove that name; then the built-in list and products added on this device. */
const buildCatalog = (local: CatalogProduct[] = readLocalProducts(), rows: DbProduct[] = dbProducts): CatalogProduct[] => {
  const hidden = new Set<string>()
  for (const r of rows) { if (r.original_name) hidden.add(r.original_name.trim().toLowerCase()); if (isHiddenRow(r)) hidden.add(r.name.trim().toLowerCase()) }
  const active = rows.filter(r => !isHiddenRow(r)).map(r => ({ name: r.name, category: r.category }))
  const activeNames = new Set(active.map(p => p.name.trim().toLowerCase()))
  return [...active, ...[...PRODUCT_CATALOG, ...local].filter(p => !hidden.has(p.name.trim().toLowerCase()) && !activeNames.has(p.name.trim().toLowerCase()))]
    .filter((p, i, all) => all.findIndex(x => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()) === i)
    .map(p => ({ ...p, category: canonicalCategory(p.category) })) // older WHEAT / OIL rows show under the current names
}
/** Load database products (with edit/delete info when the 20261130 update is installed). */
const loadDbProducts = async (): Promise<boolean> => {
  if (!supabase) return false
  let result: { data: unknown[] | null; error: unknown } = await supabase.from('products').select('id,name,category,archived_at,original_name').order('name')
  if (result.error) result = await supabase.from('products').select('id,name,category').order('name')
  if (result.error) return false
  dbProducts = (result.data || []) as DbProduct[]
  runtimeCatalog = buildCatalog()
  catalogRevision++
  return true
}

// ─── Constants ────────────────────────────────────────────────────────────────
/** Free WhatsApp link (wa.me) to a customer's number with the message ready to send. '' if no valid number. */
type SavedDetails = { name: string; phone: string; address: string }
const SAVED_DETAILS_KEY = 'ahwmb-saved-details'
const readSavedDetails = (): SavedDetails | null => {
  try {
    const d = JSON.parse(localStorage.getItem(SAVED_DETAILS_KEY) || 'null')
    if (d && d.name) return d
    const p = readCustomerProfile() // details saved by the earlier account version
    return p ? { name: p.name, phone: localPhone(p.phone), address: p.address } : null
  } catch { return null }
}
const customerWhatsApp = (phone: string, text: string) => {
  let d = String(phone || '').replace(/\D/g, '')
  if (d.startsWith('0')) d = '92' + d.slice(1)
  if (d.length === 10 && d.startsWith('3')) d = '92' + d
  return /^92\d{10}$/.test(d) ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : ''
}
/** The shop's own WhatsApp number (same as its phone: +92 321 9229419). */
const SHOP_WHATSAPP = (import.meta.env.VITE_WHATSAPP_NUMBER || '923219229419').replace(/\D/g, '')
const SHOPKEEPER_NUMBER = import.meta.env.VITE_WHATSAPP_NUMBER || import.meta.env.VITE_SHOPKEEPER_WHATSAPP || '923219229419'
const SAVED_CUSTOMERS = [
  ['AHMED STORE', 'MANZOOR COLONY'], ['NAZAR KHAN', 'MANZOOR COLONY'], ['HAJI HAIDER GUL', 'CANT'],
  ['QAPAS ALTAF COMPANY', 'PORT QASIM'], ['DARAKSHAN/PEHALVI HOTEL', 'SADAR'], ['SAIFUULAH DEFENSE', 'DEFENCE'],
  ['ABDUL HADI DEFENSE', 'DEFENCE'], ['YOUSUF JABBAR', 'PECHS'], ['ISMAIL VAYANI', 'BMCHS'], ['ASHRAF VAYANI', 'GULSHAN E IQBAL'],
  ['SALMAN DEHLI COLONY', 'DEHLI COLONY'], ['MAMU BHANJA RESTURANT', 'PHASE 2 EXT'], ['FARHAN SHAH FAISAL', 'SHAH FASAL COLONY'],
  ['HAKEEM SHAH', 'TARIQ ROAD'], ['FAHIM GABA', 'GULSHAN E JAMAL'], ['IRFAN GABA', 'GULSHAN E JAMAL'], ['IMRAN GABA', 'GULSHAN E JAMAL'],
  ['JAWED MOSMIYAT', 'MOSMIYAT'], ['UMER BHATIYABAD', 'BHATIYABAD'], ['BAJAJ STORE', 'MIR PUR MATHELO'], ['JANNAT SUPER STORE', 'METROWIL'],
  ['UBAID MULANA', 'HUSAINABAD'], ['ILYAS BHATIYABAD', 'BHITAYABAD'], ['TAYYAB STORE', 'HUSAINABAD'], ['M RAFEEQ', 'MACHAR COLONY'],
  ['IDRESS BHAI', 'TARIQ ROAD'], ['IBRAHIM PASATA', ''], ['MAHRAJ', 'KARADAR'], ['BABA STORE', 'LIYAQTABAD'],
  ['FAROOQ TEA POINT', ''], ['INSAF HOTEL', 'JODIA BAZAR'], ['TARIQ BROTHERS', 'JODIA BAZAR'], ['GHULAM ALI', 'DEFENCE'],
  ['IQBAL MANZOOR ENTERPRISES', ''], ['KHUWAJA MALIR', 'MALIR'], ['ZAIQA FOODS', ''], ['IMRAN BABA BHIT', 'BHIT'],
  ['M ALI KHATRI', ''], ['KHALID MARRIOT ROAD', 'MARRIOT ROAD'], ['ANWAR BHITAYABAD', 'BHITAYABAD'], ['TAHIRA BAJI', 'PHASE 8'],
  ['HAJI MURAD', ''], ['KASHIF BUFERZONE', 'BUFERZONE'], ['HASHIM SHAMMIM', ''], ['NISAR FILTER', 'GHARO'],
].map(([name, address]) => ({ name, address }))

// ─── Types ────────────────────────────────────────────────────────────────────
type Language = 'en' | 'ur'
type UnitType = 'KG' | 'GRAMS' | 'LITRE' | 'PCS' | 'PACKETS' | 'BAGS' | 'NONE'
type OrderRow = { id: string; itemName: string; quantityValue: string; unitType: UnitType }
type OrderItem = {
  sr: number
  name: string
  quantity: string
  quantity_value: number
  unit_type: UnitType
  rate: number
  unit_price: number
  total: number
}
type OrderRecord = {
  id: string
  order_ref: string
  order_no?: number | null
  customer_name: string
  customer_phone: string
  customer_address: string
  notes?: string
  version: number
  location_link?: string | null
  items: OrderItem[]
  status: 'pending' | 'completed'
  grand_total: number
  total_amount?: number | null
  balance?: number | null
  total_balance?: number | null
  deposit?: number | null
  remaining_balance?: number | null
  created_at: string
}
type OrderBadge = {
  label: string
  labelUr: string
  color: 'green' | 'gold' | 'yellow' | 'red'
  emoji: string
}
type FormErrors = Partial<Record<'name' | 'phone' | 'address' | 'items', string>>
type ToastType = 'success' | 'error' | 'info'
type Toast = { id: string; message: string; type: ToastType }

const getOrderBadge = (order: OrderRecord): OrderBadge => {
  if (order.status === 'completed') return { label: 'Completed', labelUr: 'مکمل', color: 'green', emoji: '✅' }
  const ageHours = (Date.now() - new Date(order.created_at).getTime()) / 3600000
  if (ageHours < 2) return { label: 'New', labelUr: 'نیا', color: 'gold', emoji: '🟡' }
  if (ageHours <= 24) return { label: 'Pending', labelUr: 'زیر التوا', color: 'yellow', emoji: '⏳' }
  return { label: 'Urgent', labelUr: 'فوری', color: 'red', emoji: '🔴' }
}

const getInitials = (email: string) => {
  const localPart = email.split('@')[0] || ''
  const words = localPart.split(/[._\-\d]+/).filter(Boolean)
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase()
  return (words[0] || localPart || '?').slice(0, 2).toUpperCase()
}

const buildCustomerConfirmation = (order: { order_ref: string; customer_name: string; rows: OrderRow[]; language: Language }) => {
  const date = new Intl.DateTimeFormat(order.language === 'ur' ? 'ur-PK' : 'en-PK', { dateStyle: 'medium' }).format(new Date())
  const items = order.rows.filter(row => row.itemName.trim()).map((row, index) => `${index + 1}. ${row.itemName.trim()} — ${row.quantityValue} ${row.unitType}`).join('\n')
  if (order.language === 'ur') return `السلام علیکم! 🌿\n\nآپ کا آرڈر راشن مارٹ (RashanMart) کو موصول ہو گیا ✅\n\n📋 *آرڈر نمبر: ${order.order_ref}*\n📅 تاریخ: ${date}\n\n*آپ کا آرڈر:*\n${items}\n\nدکاندار جلد آپ سے قیمت کنفرم کرے گا۔\n\n*RashanMart*\nجوڑیا بازار، کراچی 🕌\n\n_آرڈر دینے کا شکریہ!_`
  return `Assalamoalaikum! 🌿\n\nYour order with RashanMart has been received ✅\n\n📋 *Order Reference: ${order.order_ref}*\n📅 Date: ${date}\n\n*Your Order:*\n${items}\n\nThe shopkeeper will review your order and contact you shortly to confirm pricing.\n\n*RashanMart*\nQuality Rashan, Har Ghar Tak.\nJodia Bazaar, Karachi 🕌\n\n_Thank you for your order!_`
}

// ─── Unit Options ─────────────────────────────────────────────────────────────
const UNIT_OPTIONS: { value: UnitType; en: string; ur: string }[] = [
  { value: 'NONE', en: 'Null / No unit', ur: 'کوئی اکائی نہیں' },
  { value: 'KG', en: 'KG', ur: 'کلو' },
  { value: 'GRAMS', en: 'Grams', ur: 'گرام' },
  { value: 'LITRE', en: 'Litre', ur: 'لیٹر' },
  { value: 'PCS', en: 'Pieces', ur: 'عدد' },
  { value: 'PACKETS', en: 'Packets', ur: 'پیکٹ' },
  { value: 'BAGS', en: 'Bags', ur: 'تھیلے' },
]

// ─── Pure helpers ─────────────────────────────────────────────────────────────
const createRow = (): OrderRow => ({ id: crypto.randomUUID(), itemName: '', quantityValue: '', unitType: 'NONE' })
const createDefaultRows = () => Array.from({ length: 8 }, createRow)

const normalizePhone = (value: string) => {
  const digits = value.replace(/\D/g, '')
  return digits.startsWith('0') ? `92${digits.slice(1)}` : digits
}
const isLikelyFakePhone = (value: string) => {
  const digits = normalizePhone(value).replace(/^92/, '')
  return new Set(digits).size <= 2 || /0123456789|1234567890|9876543210/.test(digits)
}
const validPhone = (value: string) => /^923\d{9}$/.test(normalizePhone(value)) && !isLikelyFakePhone(value)
const RATE_LIMIT_KEY = 'ahwmb_submit_times'
const RATE_LIMIT_MAX = 5
const RATE_LIMIT_WINDOW = 3600000
function checkRateLimit(phone: string, record = false): boolean {
  try {
    const key = `${RATE_LIMIT_KEY}_${normalizePhone(phone)}`
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    const now = Date.now()
    const recent = (Array.isArray(parsed) ? parsed : []).filter(t => typeof t === 'number' && Number.isFinite(t) && t <= now && now - t < RATE_LIMIT_WINDOW)
    if (recent.length >= RATE_LIMIT_MAX) return false
    if (record) localStorage.setItem(key, JSON.stringify([...recent, now]))
  } catch { /* Database rate limiting remains enforced when storage is unavailable. */ }
  return true
}

const formatMoney = (value: number) => `Rs. ${Math.round(value || 0).toLocaleString('en-PK')}`
/** Can the signed-in user open the admin panel (main admin, or staff with any portal page)? */

const readableError = (error: unknown): string => friendlyError(error, readableErrorRaw(error))
const readableErrorRaw = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    const details = [value.message, value.details, value.hint, value.code]
      .filter((part): part is string | number => typeof part === 'string' || typeof part === 'number')
      .map(String)
    if (details.length) return details.join(' — ')
    try { return JSON.stringify(error) } catch { /* fall through */ }
  }
  return String(error || 'Unknown error')
}

const formatDate = (value: string | Date) =>
  new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(value))

/** ISO time -> value for an <input type="datetime-local"> in the device's own time zone (YYYY-MM-DDTHH:mm). */
const toDateTimeInput = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const formatDateShort = (value: string | Date) =>
  new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(new Date(value))

const buildAdminWhatsAppLink = (order: OrderRecord) => {
  const message = `*RashanMart Order ${orderLabel(order)}*\nCustomer: ${order.customer_name}\nAddress: ${order.customer_address}\nDate: ${formatDateShort(order.created_at)}\n\nItems:\n${order.items.map((item, index) => `${index + 1}. ${item.name} - ${item.quantity_value} ${item.unit_type} x Rs.${item.unit_price} = Rs.${item.total}`).join('\n')}\n\n*Grand Total: Rs.${order.grand_total.toLocaleString('en-PK')}*\n\n_Sent from RashanMart Customer Order Portal_`
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}

const createOrderRef = () => `#AHWMB-${crypto.randomUUID()}`
/** Short order number for screens and printouts (#1, #2 …); the long reference stays internal. */
const orderLabel = (o: { order_no?: number | null; order_ref: string }) => (o.order_no ? `#${o.order_no}` : o.order_ref)
/** Look up the short number of an order just submitted (falls back to the reference). */
const lookupOrderLabel = async (ref: string) => {
  try {
    const { data } = await supabase!.rpc('order_number', { p_ref: ref })
    return typeof data === 'number' || (typeof data === 'string' && data) ? `#${data}` : ref
  } catch { return ref }
}
const parseQuantity = (value: string) => {
  const match = value.replace(',', '.').match(/\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : 0
}
const parseUnit = (value: string): UnitType =>
  /gram|g\b|گرام/i.test(value) ? 'GRAMS'
  : /litre|liter|(?:^|\s)l(?:\s|$)|لیتر/i.test(value) ? 'LITRE'
  : /packet|pack|پیکٹ/i.test(value) ? 'PACKETS'
  : /pcs|piece|عدد/i.test(value) ? 'PCS'
  : /bag|bags|تھیلا|تھیلے/i.test(value) ? 'BAGS'
  : 'NONE'

const unitLabel = (unit: UnitType, language: Language) =>
  UNIT_OPTIONS.find(o => o.value === unit)?.[language === 'ur' ? 'ur' : 'en'] || unit
const calculateAppLineTotal = (item: Pick<OrderItem, 'quantity_value' | 'unit_type' | 'unit_price' | 'rate'>) => {
  const quantity = Number(item.quantity_value) || 0
  const price = Number(item.unit_price ?? item.rate) || 0
  if (item.unit_type === 'NONE') return roundCurrency(price)
  if (item.unit_type === 'LITRE') return multiplyCurrency(quantity, price)
  return calculateLineTotal({ quantity_value: quantity, unit_type: item.unit_type, unit_price: price, rate: price })
}

const quantityText = (value: number, unit: UnitType, language: Language) =>
  unit === 'NONE' ? String(value || 0) : `${value || 0} ${unitLabel(unit, language)}`

const pdfQuantityText = (value: number, unit: UnitType) => {
  const qty = Number.isInteger(value) ? value : Number(value.toFixed(3))
  const label = unit === 'KG' ? 'kg' : unit === 'GRAMS' ? 'grams' : unit === 'LITRE' ? 'litres' : unit === 'PCS' ? 'pieces' : unit === 'PACKETS' ? 'packets' : unit === 'BAGS' ? 'bags' : ''
  return label ? `${qty} ${label}` : String(qty)
}

// Enter advances to the next item row without submitting the surrounding form.
// Tab is intentionally left native so the DOM order remains Item -> Qty -> Unit -> Rate.
function advanceItemRow(event: React.KeyboardEvent<HTMLElement>, addRow: () => void) {
  if (event.key !== 'Enter') return
  event.preventDefault()
  const row = event.currentTarget.closest('tr')
  const nextRow = row?.nextElementSibling
  const focusNext = () => {
    const target = nextRow?.querySelector<HTMLElement>('[data-item-name]')
      || row?.parentElement?.lastElementChild?.querySelector<HTMLElement>('[data-item-name]')
    target?.focus()
  }
  if (nextRow) focusNext()
  else { addRow(); window.setTimeout(focusNext, 0) }
}

function autoExpandTextarea(event: React.FormEvent<HTMLTextAreaElement>) {
  const textarea = event.currentTarget
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight}px`
}

function insertTextareaLineBreak(event: React.KeyboardEvent<HTMLTextAreaElement>, setValue: (value: string) => void) {
  if (event.key !== 'Enter') return
  event.preventDefault()
  event.stopPropagation()
  const textarea = event.currentTarget
  const start = textarea.selectionStart ?? textarea.value.length
  const end = textarea.selectionEnd ?? start
  const next = `${textarea.value.slice(0, start)}\n${textarea.value.slice(end)}`
  setValue(next)
  window.setTimeout(() => {
    textarea.selectionStart = start + 1
    textarea.selectionEnd = start + 1
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
  }, 0)
}

const unitRateLabel = (unit: UnitType) =>
  unit === 'PCS' ? 'Per Piece' : unit === 'PACKETS' ? 'Per Packet' : unit === 'BAGS' ? 'Per Bag' : unit === 'LITRE' ? 'Per Litre' : unit === 'NONE' ? 'Amount' : 'Per KG'

const productSuggestions = (query: string) => {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return runtimeCatalog.slice(0, 12)
  return runtimeCatalog
    .filter(product => product.name.toLowerCase().includes(normalized))
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(normalized) ? 0 : 1
      const bStarts = b.name.toLowerCase().startsWith(normalized) ? 0 : 1
      return aStarts - bStarts
    })
    .slice(0, 12)
}

function ProductSuggestionMenu({ query, onSelect }: { query: string; onSelect: (name: string) => void }) {
  const matches = productSuggestions(query)
  if (!matches.length) return null
  return <div className="item-suggestions" role="listbox">
    {matches.map(product => (
      <button key={product.name} type="button" role="option" onMouseDown={e => e.preventDefault()} onClick={() => onSelect(product.name)}>
        <span>{product.name}</span><small>{product.category}</small>
      </button>
    ))}
  </div>
}

const safeItems = (items: unknown): OrderItem[] => {
  if (!Array.isArray(items)) return []
  return items.map((item, index) => {
    const v = item as Partial<OrderItem>
    const rawQuantity = String(v.quantity || '')
    const quantityValue = Number(v.quantity_value) || parseQuantity(rawQuantity)
    const rawUnit = v.unit_type
    const candidateUnit = rawUnit === 'KG' || rawUnit === 'GRAMS' || rawUnit === 'LITRE' || rawUnit === 'PCS' || rawUnit === 'PACKETS' || rawUnit === 'BAGS' || rawUnit === 'NONE'
      ? rawUnit : parseUnit(rawQuantity)
    // Keep submissions aligned with the existing Supabase check constraint.
    const unitType: UnitType = candidateUnit === 'KG' || candidateUnit === 'GRAMS' || candidateUnit === 'LITRE' || candidateUnit === 'PCS' || candidateUnit === 'PACKETS' || candidateUnit === 'BAGS' || candidateUnit === 'NONE'
      ? candidateUnit : 'NONE'
    const unitPrice = Number(v.unit_price ?? v.rate) || 0
    const total = unitType === 'GRAMS'
      ? calculateAppLineTotal({ quantity_value: quantityValue, unit_type: unitType, unit_price: unitPrice, rate: unitPrice })
      : v.total !== undefined && v.total !== null && Number.isFinite(Number(v.total))
      ? Number(v.total)
      : calculateAppLineTotal({ quantity_value: quantityValue, unit_type: unitType, unit_price: unitPrice, rate: unitPrice })
    return {
      sr: Number(v.sr) || index + 1,
      name: String(v.name || ''),
      quantity: rawQuantity || `${quantityValue} ${unitType}`,
      quantity_value: quantityValue,
      unit_type: unitType,
      rate: unitPrice,
      unit_price: unitPrice,
      total,
    }
  }).filter(item => item.name || item.quantity)
}

// ─── Copy / i18n ──────────────────────────────────────────────────────────────
const copy = {
  en: {
    brand: 'Customer Order Portal', company: 'Quality Rashan, Har Ghar Tak.',
    easy: 'Easy Order', switch: 'اردو',
    login: 'Login', logout: 'Logout',
    welcome: 'Place Your Order', subtitle: 'Send your grocery order to the shopkeeper in a few simple steps.',
    customer: 'Customer Details', customerSub: 'Name, mobile number, and delivery address',
    name: 'Full Name', phone: 'Phone Number', address: 'Delivery Address',
    namePh: 'Enter your full name', phonePh: '0300-1234567', addressPh: 'Enter your complete home address',
    location: 'Pin / Current Location', locationPh: 'Paste a Google Maps link or use the button',
    locate: 'Share Location', locating: 'Finding...', locationReady: 'Location ready',
    locationError: 'Permission denied. Paste a Maps link instead.',
    items: 'Order Items', itemsSub: 'Select unit and enter quantity. Admin fills in the price.',
    number: 'No.', item: 'Item Name', quantity: 'Qty/Wt', unit: 'Unit', rate: 'Rate', total: 'Total',
    locked: 'Admin only', itemPh: 'e.g. Rice, Sugar', quantityPh: 'Quantity',
    quantityHelp: 'Weight rates use the per-KG price: grams are converted to kilograms · pieces use per-piece price',
    delete: 'Remove', add: '+ Add Item', rows: (n: number) => `${n} rows`,
    notes: 'Additional Notes', notesSub: 'Extra instructions or items', notesLabel: 'Notes',
    notesPh: 'Extra item or delivery instructions…',
    clear: 'Clear order', submit: 'Submit Order', submitting: 'Saving…',
    success: 'Order Submitted!', ref: 'Your order reference',
    send: 'Send via WhatsApp', adminTitle: 'Shopkeeper Dashboard',
    loginTitle: 'Admin Login', loginSub: 'Sign in to manage orders and print invoices.',
    email: 'Email', password: 'Password', signIn: 'Sign In', signingIn: 'Signing in…',
    back: 'Back to Customer Portal',
    orders: 'Orders', pending: 'Pending', completed: 'Completed', all: 'All',
    noOrders: 'No orders yet.', select: 'Select an order to start pricing.',
    price: 'Invoice Editor', priceSub: 'Enter the per-KG price for KG or grams, and the per-piece price for pieces. Example: 250 g at Rs 1,600/kg = Rs 400.',
    unitPrice: 'Rate Per Unit', lineTotal: 'Total', editTotal: 'You can manually override line totals',
    addAdmin: 'Add Item', remove: 'Remove',
    savePrint: 'Save & Print Invoice', sharePdf: 'Share PDF File', balance: 'Balance', deposit: 'Deposit', remaining: 'Remaining Balance', saving: 'Generating PDF…', refresh: 'Refresh', reports: 'Daily Reports', ordersView: 'Orders',
    grand: 'Grand Total', status: 'Status', created: 'Date',
    customerLabel: 'Customer', delivery: 'Address', itemCount: 'items',
    openLocation: 'Open map',
    successHint: 'Thank you for ordering with RashanMart!',
    errors: {
      name: 'Please enter your name.',
      phone: 'Enter a valid Pakistani mobile number (03xx-xxxxxxx).',
      address: 'Please enter your delivery address.',
      items: 'Fill in item name and quantity for every row you use.',
      setup: 'Supabase is not configured for this preview.',
      submit: 'Order could not be saved. Please try again.',
      login: 'Login failed. Check your email and password.',
      permission: 'This account has no pages assigned, or has been disabled. Ask the admin.',
      save: 'Invoice could not be saved.',
    },
    confirm: 'Clear the entire order?',
    whatsapp: 'RASHANMART CUSTOMER ORDER',
    pdfName: 'ahwmb-sales-invoice',
    footer: 'RashanMart Customer Order Portal',
    cash: 'Cash on Delivery',
  },
  ur: {
    brand: 'کسٹمر آرڈر پورٹل', company: 'معیاری راشن، ہر گھر تک',
    easy: 'آسان آرڈر', switch: 'English',
    login: 'لاگ ان', logout: 'لاگ آؤٹ',
    welcome: 'اپنا آرڈر بھیجیں', subtitle: 'چند آسان مراحل میں اپنا سامان دکاندار کو بھیجیں۔',
    customer: 'گاہک کی معلومات', customerSub: 'نام، موبائل اور ترسیل کا پتہ',
    name: 'پورا نام', phone: 'موبائل نمبر', address: 'ترسیل کا پتہ',
    namePh: 'اپنا پورا نام لکھیں', phonePh: '0300-1234567', addressPh: 'گھر کا مکمل پتہ لکھیں',
    location: 'پن / موجودہ مقام', locationPh: 'گوگل میپس کا لنک لکھیں یا بٹن دبائیں',
    locate: 'مقام بھیجیں', locating: 'تلاش…', locationReady: 'مقام تیار ہے',
    locationError: 'اجازت نہیں ملی، میپس کا لنک لکھیں۔',
    items: 'آرڈر کی فہرست', itemsSub: 'اکائی منتخب کریں اور مقدار لکھیں۔ دکاندار قیمت ڈالے گا۔',
    number: 'نمبر', item: 'سامان', quantity: 'مقدار', unit: 'اکائی', rate: 'قیمت', total: 'کل',
    locked: 'صرف دکاندار', itemPh: 'مثلاً چاول، چینی', quantityPh: 'مقدار',
    quantityHelp: 'کلو اور گرام دونوں کے لیے فی کلو قیمت ہوگی، گرام خود کلو میں تبدیل ہوں گے · عدد کی فی عدد قیمت',
    delete: 'حذف کریں', add: '+ سامان شامل کریں', rows: (n: number) => `${n} قطاریں`,
    notes: 'اضافی نوٹس', notesSub: 'اضافی ہدایات یا سامان', notesLabel: 'نوٹس',
    notesPh: 'کوئی اضافی سامان یا ترسیل کی ہدایت…',
    clear: 'آرڈر صاف کریں', submit: 'آرڈر جمع کروائیں', submitting: 'محفوظ ہو رہا ہے…',
    success: 'آرڈر جمع ہو گیا!', ref: 'آپ کا آرڈر نمبر',
    send: 'واٹس ایپ پر بھیجیں', adminTitle: 'دکاندار ڈیش بورڈ',
    loginTitle: 'دکاندار لاگ ان', loginSub: 'آرڈر دیکھنے اور رسید بنانے کے لیے لاگ ان کریں۔',
    email: 'ای میل', password: 'پاس ورڈ', signIn: 'لاگ ان کریں', signingIn: 'لاگ ان ہو رہا ہے…',
    back: 'گاہک کے پورٹل پر واپس',
    orders: 'آرڈرز', pending: 'زیر التوا', completed: 'مکمل', all: 'سب',
    noOrders: 'ابھی کوئی آرڈر نہیں۔', select: 'قیمت کے لیے آرڈر منتخب کریں۔',
    price: 'رسید ایڈیٹر', priceSub: 'کلو یا گرام کے لیے فی کلو قیمت، اور عدد کے لیے فی عدد قیمت درج کریں۔',
    unitPrice: 'ریٹ (فی کلو / گرام / عدد)', lineTotal: 'کل رقم', editTotal: 'کل رقم بھی بدلی جا سکتی ہے',
    addAdmin: 'سامان شامل کریں', remove: 'حذف کریں',
    savePrint: 'محفوظ کریں اور رسید پرنٹ کریں', sharePdf: 'PDF فائل شیئر کریں', balance: 'کل بیلنس', deposit: 'جمع رقم', remaining: 'باقی بیلنس', saving: 'PDF بن رہی ہے…', refresh: 'تازہ کریں', reports: 'روزانہ رپورٹس', ordersView: 'آرڈرز',
    grand: 'کل رقم', status: 'حالت', created: 'تاریخ',
    customerLabel: 'گاہک', delivery: 'پتہ', itemCount: 'اشیاء',
    openLocation: 'مقام کھولیں',
    successHint: 'آرڈر دینے کا شکریہ!',
    errors: {
      name: 'اپنا نام لکھیں۔',
      phone: 'درست پاکستانی موبائل نمبر لکھیں۔',
      address: 'ترسیل کا پتہ لکھیں۔',
      items: 'ہر استعمال شدہ قطار میں سامان اور مقدار لکھیں۔',
      setup: 'Supabase کنفیگر نہیں ہے۔',
      submit: 'آرڈر محفوظ نہیں ہو سکا، دوبارہ کوشش کریں۔',
      login: 'لاگ ان ناکام ہوا۔',
      permission: 'یہ اکاؤنٹ مجاز نہیں ہے۔',
      save: 'رسید محفوظ نہیں ہو سکی۔',
    },
    confirm: 'کیا پورا آرڈر صاف کریں؟',
    whatsapp: 'RashanMart کسٹمر آرڈر',
    pdfName: 'ahwmb-sales-invoice',
    footer: 'RashanMart کسٹمر آرڈر پورٹل',
    cash: 'نقد ادائیگی',
  },
} as const

// ─── Toast system ─────────────────────────────────────────────────────────────
function ToastContainer({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: string) => void }) {
  // Render outside animated/transformed panels so iOS fixed positioning stays
  // attached to the viewport. Preserve scoped styles when embedded in the POS.
  return createPortal(
    <div className={/^\/pos(\/|$)/.test(window.location.pathname) ? 'portal-embed' : undefined}>
    <div className="toast-container" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`toast toast-${t.type}`} role="alert">
          <span className="toast-icon">
            {t.type === 'success' ? <Check size={17} />
              : t.type === 'error' ? <AlertCircle size={17} />
              : <Info size={17} />}
          </span>
          <span className="toast-msg">{t.message}</span>
          <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
    </div>, document.body
  )
}

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const add = useCallback((message: string, type: ToastType = 'info') => {
    const id = crypto.randomUUID()
    setToasts(prev => [...prev.slice(-4), { id, message, type }])
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4200)
  }, [])
  const dismiss = useCallback((id: string) => setToasts(prev => prev.filter(t => t.id !== id)), [])
  return { toasts, add, dismiss }
}

// ─── Router ───────────────────────────────────────────────────────────────────
const usePath = () => {
  const [path, setPath] = useState(window.location.pathname)
  const previous = useRef(window.location.href)
  useEffect(() => {
    const onPop = () => {
      if (new URL(previous.current).pathname !== window.location.pathname && !canLeaveScreen()) {
        window.history.pushState({}, '', previous.current)
        return
      }
      previous.current = window.location.href
      setPath(window.location.pathname)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return path
}

const navigate = (path: string) => {
  // The auth client is selected when the bundle loads. Login needs a fresh route context.
  if (path.startsWith('/login')) {
    window.location.assign(path === '/login' ? '/login?next=/admin' : path)
    return
  }
  window.history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

// ─── Invoice document and PDF generator ────────────────────────────────────────
// Keep the printable invoice as a real HTML table. Browsers and PDF print
// engines can paginate a semantic table; fixed canvas coordinates cannot.
type InvoicePayload = {
  order: { order_ref: string; customer_name: string; items: OrderItem[]; created_at: string }
  items: OrderItem[]
  financials: { totalAmount: number; balance: number; totalBalance: number; deposit: number; remainingBalance: number }
}

const invoiceSubtotal = (items: OrderItem[]) => sumLineTotals(items)

// Invoice output must not round decimal rates, quantities, or totals to integers.
// Keep up to two meaningful decimal places while preserving values such as 128.5.
const invoiceNumber = (value: number) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return '0'
  const [whole, rawFraction] = numeric.toFixed(2).split('.')
  const fraction = rawFraction.replace(/0+$/, '')
  return `${Number(whole).toLocaleString('en-PK')}${fraction ? `.${fraction}` : ''}`
}
const invoiceFilename = (customerName: string) => {
  const safeName = customerName.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'Customer'
  return `${safeName}_Sales_Invoice.pdf`
}

// ── Invoice cell style constants (inline = immune to print-CSS cascade) ────────
const INV_BASE: React.CSSProperties = {
  border: '1px solid #050505',
  padding: '2.5mm 2mm',
  fontWeight: 800,
  color: '#000000',
  fontSize: '11px',
  verticalAlign: 'middle',
  overflowWrap: 'anywhere',
  lineHeight: 1.25,
}
const INV_TH_C: React.CSSProperties = { ...INV_BASE, textAlign: 'center', background: '#050505', color: '#ffffff', fontSize: '11px' }
const INV_TH_L: React.CSSProperties = { ...INV_TH_C, textAlign: 'left' }
const INV_TD_C: React.CSSProperties = { ...INV_BASE, textAlign: 'center' }
const INV_TD_L: React.CSSProperties = { ...INV_BASE, textAlign: 'left' }
const INV_FOOT_C: React.CSSProperties = { ...INV_BASE, textAlign: 'center', borderColor: '#777777', background: '#ffffff' }
const INV_FOOT_L: React.CSSProperties = { ...INV_FOOT_C, textAlign: 'left' }
const INV_FOOT_R: React.CSSProperties = { ...INV_FOOT_C, textAlign: 'right' }

function InvoiceDocument({ order, items, financials }: InvoicePayload) {
  return (
    <article className="invoice-document" dir="ltr">
      <header className="invoice-header">
        <h1>SALES INVOICE</h1>
        <table className="invoice-customer-bar"><tbody><tr>
          <td><span className="inv-clabel">Customer Name:</span><span className="inv-cval">{order.customer_name || '—'}</span></td>
          <td><span className="inv-clabel">Date:</span><span className="inv-cval">{formatDateShort(order.created_at)}</span></td>
        </tr></tbody></table>
      </header>

      <table className="invoice-table">
        <colgroup>
          <col style={{ width: '9%' }} />
          <col style={{ width: '36%' }} />
          <col style={{ width: '16%' }} />
          <col style={{ width: '20%' }} />
          <col style={{ width: '19%' }} />
        </colgroup>
        <thead>
          <tr>
            <th style={INV_TH_C}>S.No</th>
            <th style={INV_TH_L}>Item</th>
            <th style={INV_TH_C}>Quantity</th>
            <th style={INV_TH_C}>Per KG/Gram/Piece</th>
            <th style={INV_TH_C}>Amount (PKR)</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={`${item.sr}-${index}`}>
              <td style={INV_TD_C}>{index + 1}</td>
              <td style={{ ...INV_TD_L, whiteSpace: 'pre-wrap' }}>{item.name || '—'}</td>
              <td style={INV_TD_C}>{pdfQuantityText(item.quantity_value, item.unit_type)}</td>
              <td style={INV_TD_C}>{item.unit_price > 0 ? invoiceNumber(item.unit_price) : ''}</td>
              <td style={INV_TD_C}>{invoiceNumber(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="invoice-financials" aria-label="Invoice financial summary"><tbody><tr>
        <td><strong>TOTAL AMOUNT</strong><span>Rs. {invoiceNumber(financials.totalAmount)}</span></td>
        <td><strong>BALANCE</strong><span>Rs. {invoiceNumber(financials.balance)}</span></td>
        <td><strong>TOTAL BALANCE</strong><span>Rs. {invoiceNumber(financials.totalBalance)}</span></td>
        <td><strong>DEPOSIT</strong><span>Rs. {invoiceNumber(financials.deposit)}</span></td>
        <td><strong>REMAINING BALANCE</strong><span>Rs. {invoiceNumber(financials.remainingBalance)}</span></td>
      </tr></tbody></table>
      <table className="invoice-total-amount"><tbody><tr>
        <td><strong>Remaining Balance:</strong></td>
        <td><strong>Rs. {invoiceNumber(financials.remainingBalance)}</strong></td>
      </tr></tbody></table>
      <footer className="invoice-footer">
        <em className="inv-ftr-ty">Thank You</em>
        {/* <span className="inv-ftr-sub">For Doing Business With Us</span> */}
      </footer>
    </article>
  )
}

const invoicePrintCss = `
  @page { size: A4 portrait; margin: 10mm; }
  *, *::before, *::after { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; background: #fff; color: #000; font-family: Georgia, 'Times New Roman', "Noto Naskh Arabic", "Urdu Typesetting", "Segoe UI", Tahoma, serif; font-weight: 750; }
  .invoice-document { width: 100%; max-width: 190mm; margin: 0 auto; padding: 6mm; border: 3px double #050505; font-size: 11px; }
  .invoice-header { text-align: center; margin-bottom: 4mm; }
  .invoice-header h1 { display: inline-block; margin: 0 auto; border: 2.5px solid #050505; padding: 2mm 10mm; font-size: 22px; line-height: 1.2; font-weight: 900; letter-spacing: .05em; }
  /* Customer bar — fixed two-column layout, no overflow */
  .invoice-customer-bar { width: calc(100% - 8mm); border-collapse: collapse; border: 2px solid #050505; margin: 4mm auto; font-size: 12px; font-weight: 750; table-layout: fixed; }
  .invoice-customer-bar td { padding: 3mm 4mm; font-weight: 750; color: #000; vertical-align: middle; overflow: hidden; }
  .invoice-customer-bar td:first-child { width: 63%; }
  .invoice-customer-bar td:last-child  { width: 37%; border-left: 2px solid #050505; }
  .inv-clabel { font-size: 11px; font-weight: 750; white-space: nowrap; }
  .inv-cval   { display: block; border-bottom: 1.5px solid #050505; padding-bottom: 1mm; margin-top: 1mm; font-size: 13px; font-weight: 900; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .invoice-table { width: calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse: collapse; table-layout: fixed; page-break-inside: auto; }
  .invoice-table thead { display: table-header-group; }
  .invoice-table tr { page-break-inside: avoid; page-break-after: auto; }
  .invoice-financials { width: calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse: collapse; border: 2px solid #050505; margin-top: 5mm; page-break-inside: avoid; }
  .invoice-financials td { width: 20%; border-right: 1px solid #050505; text-align: center; font-weight: 750; color: #000; }
  .invoice-financials td:last-child { border-right: 0; }
  .invoice-financials strong { display: block; background: #000; color: #fff; font-weight: 900; padding: 2mm 1mm; font-size: 9px; letter-spacing: .04em; text-transform: uppercase; }
  .invoice-financials span { display: block; padding: 4mm 1mm; font-size: 13px; color: #000; font-weight: 750; }
  .invoice-total-amount { width: calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse: collapse; border: 2px solid #050505; margin-top: 4mm; font-size: 16px; font-weight: 900; page-break-inside: avoid; }
  .invoice-total-amount td { padding: 4mm 7mm; font-weight: 900; color: #000; }
  .invoice-total-amount td:last-child { text-align: right; }
  /* Footer — plain cursive joining text only */
  .invoice-footer { text-align: center; margin-top: 7mm; }
  .inv-ftr-ty  { display: block; font-family: "Brush Script MT", cursive; font-size: 28px; font-weight: 400; font-style: italic; color: #000; line-height: 1.1; }
  .inv-ftr-sub { display: block; font-family: "Brush Script MT", cursive; font-size: 17px; font-weight: 400; font-style: italic; color: #000; margin-top: 2mm; }
  @media print { .invoice-document { border-width: 3px; } }
`

// ── Pure-string invoice HTML generator ────────────────────────────────────────
// Matches the reference design: wheat SVG logo, ornate corner frame,
// underline-style customer bar, black header row, auto multi-page support.
function buildInvoiceHtml(payload: InvoicePayload): string {
  const { order, items, financials } = payload

  // ── Shared inline style strings ──────────────────────────────────────────
  const F = 'font-family:Georgia,"Times New Roman",serif;'
  const TH = `${F}background:#000;color:#fff;font-weight:900;font-size:12px;padding:8px 6px;text-align:center;border:2px solid #000;vertical-align:middle;`
  const TH_L = `${TH}text-align:left;`
  const TD = `${F}font-weight:800;font-size:13px;color:#000;padding:8px 6px;text-align:center;border:1.5px solid #000;vertical-align:middle;`
  const TD_L = `${TD}text-align:left;white-space:pre-wrap;font-weight:900;`
  const FT = `${F}font-weight:700;font-size:12px;color:#000;padding:7px 6px;border:1.5px solid #000;vertical-align:middle;`

  // ── Corner SVG ornament ───────────────────────────────────────────────────
  const corner = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="36" height="36">
    <path d="M2,2 L38,2 L38,6 L6,6 L6,38 L2,38 Z" fill="#000"/>
    <path d="M10,10 L20,10 L10,20 Z" fill="#000"/>
    <rect x="22" y="10" width="6" height="6" fill="#000"/>
    <rect x="10" y="22" width="6" height="6" fill="#000"/>
  </svg>`

  // Summary figure: up to 19px, smaller only when the figure is long (e.g. above Rs. 1 crore) so it never wraps or overflows.
  const finVal = (n: number) => {
    const text = `Rs. ${invoiceNumber(n)}`
    return `<span class="val" style="font-size:min(19px, ${(2.95 * 13 / Math.max(13, text.length)).toFixed(3)}cqw)">${text}</span>`
  }

  // ── Data rows ─────────────────────────────────────────────────────────────
  // Convert \n to <br> and escape HTML special chars in item names
  const escHtml = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  // Each Urdu run goes in its own right-to-left span: clean bold Urdu font, never reordered.
  const nameHtml = (name: string) => escHtml(name || '—')
    .replace(/[\u0600-\u06ff](?:[\u0600-\u06ff\u200c\u200d \d.,،()-]*[\u0600-\u06ff])?/g, run => `<span class="ur" dir="rtl" lang="ur">${run}</span>`)
    .replace(/\n/g, '<br>')

  const dataRows = items.map((item, i) => `
    <tr>
      <td style="${TD}">${i + 1}</td>
      <td dir="auto" style="${TD_L}unicode-bidi:plaintext;line-height:1.8;">${nameHtml(item.name)}</td>
      <td style="${TD}">${pdfQuantityText(item.quantity_value, item.unit_type)}</td>
      <td style="${TD}">${item.unit_price > 0 ? invoiceNumber(item.unit_price) : ''}</td>
      <td style="${TD}">${invoiceNumber(item.total)}</td>
    </tr>`).join('')

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=block">
  <style>
    @page { size:A4 portrait; margin:12mm; }
    *, *::before, *::after { box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    html, body { margin:0; padding:0; background:#fff; font-family:Georgia,"Times New Roman","Noto Naskh Arabic", "Urdu Typesetting", "Segoe UI", Tahoma,serif; font-size:13px; color:#000; font-weight:700; }
    .ur { font-family:"Noto Naskh Arabic", "Urdu Typesetting", "Segoe UI", Tahoma,serif; font-weight:700; font-size:15px; line-height:2.1; direction:rtl; unicode-bidi:isolate; display:inline-block; }

    /* ── Outer frame ── */
    .page { position:relative; width:100%; padding:8mm; border:3px solid #000; }
    @media print { body { counter-reset: page; } .print-continuation { position:fixed; bottom:0; left:0; right:0; text-align:center; font-size:10px; padding:2mm; background:#fff; border-top:1px solid #000; } .print-continuation::after { content:' ➡️ Continued on Next Page / Page ' counter(page) ' of ' counter(pages); } .print-origin { position:fixed; top:0; left:0; right:0; text-align:center; font-size:10px; background:#fff; } .print-origin::after { content:'⬅️ Continued from Page 1 / Page ' counter(page) ' of ' counter(pages); } }
    .page::before {
      content:'';
      position:absolute; inset:4px;
      border:1.5px solid #000;
      pointer-events:none;
    }

    /* ── Corner ornaments ── */
    .corner { position:absolute; width:36px; height:36px; }
    .corner--tl { top:4px; left:4px; }
    .corner--tr { top:4px; right:4px; transform:scaleX(-1); }
    .corner--bl { bottom:4px; left:4px; transform:scaleY(-1); }
    .corner--br { bottom:4px; right:4px; transform:scale(-1); }

    /* ── Header ── */
    .hdr { text-align:center; margin-bottom:5mm; }
    .inv-title { display:inline-block; border:3px solid #000; padding:3mm 12mm; font-size:26px; font-weight:900; letter-spacing:.06em; font-family:Georgia,"Times New Roman",serif; }

    /* ── Customer bar ── */
    /* Two fixed columns: name side gets 65%, date side 35% — no overlap ever */
    .cbar { width:calc(100% - 8mm); border-collapse:collapse; border:2px solid #000; margin:5mm auto; font-size:13px; table-layout:fixed; }
    .cbar td { padding:3mm 5mm; font-weight:700; color:#000; border:none; vertical-align:middle; overflow:hidden; }
    .cbar td:first-child { width:65%; }
    .cbar td:last-child  { width:35%; border-left:2px solid #000; }
    .cbar .clabel { font-size:12px; font-weight:700; white-space:nowrap; }
    .cbar .cval {
      display:block;
      border-bottom:1.5px solid #000;
      padding-bottom:1mm; margin-top:1mm;
      font-size:14px; font-weight:900;
      white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    }

    /* ── Main invoice table ── */
    .inv { width:calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse:collapse; table-layout:fixed; page-break-inside:auto; }
    .inv thead { display:table-header-group; }
    /* Column headings (S.No, Item, Quantity, Per KG/Gram/Piece, Amount): extra bold with a thin outline so they print thick. */
    .inv thead th { font-weight:900; -webkit-text-stroke:.35px currentColor; }
    /* Item heading row (S.No, Item, Quantity, Per KG/Gram/Piece, Amount): white background, extra-bold black text, solid black borders. */
    .inv thead, .inv thead tr, .inv thead th { background:#FFFFFF !important; background-color:#FFFFFF !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    .inv thead th { color:#000000 !important; font-weight:900 !important; opacity:1 !important; -webkit-text-stroke:.35px #000000 !important; border:2px solid #000000 !important; }
    /* Item headings bigger (were 13px). */
    .inv thead th { font-size:16px; line-height:1.2; padding:2mm 1.5mm; }
    .inv thead th:nth-child(4) { font-size:14px; padding-left:.5mm; padding-right:.5mm; letter-spacing:-.01em; } /* KG/Gram/Piece stays inside its narrow column */
    @media print { .inv thead, .inv thead tr, .inv thead th { background:#FFFFFF !important; background-color:#FFFFFF !important; } .inv thead th { color:#000000 !important; } }
    .inv tr { page-break-inside:avoid; page-break-after:auto; }

    /* ── Financials block ── */
    .fin-wrap { page-break-inside:auto; break-inside:auto; margin-top:4mm; }
    .fin { width:calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse:collapse; border:2.5px solid #000; }
    .fin td { width:20%; border-right:2px solid #000; text-align:center; padding:0; font-weight:700; color:#000; }
    .fin td:last-child { border-right:none; }
    .fin .lbl { display:block; background:#000; color:#fff; font-weight:900; font-size:10.5px; -webkit-text-stroke:.3px #fff; letter-spacing:.01em; padding:3mm 2mm; border-bottom:none; text-transform:uppercase; }
    .fin .val { display:block; padding:5mm 2mm; font-size:15px; font-weight:900; color:#000; font-family:Georgia,"Times New Roman",serif; }

    /* ── Remaining balance row ── */
    .rem { width:calc(100% - 8mm); margin-left:auto; margin-right:auto; border-collapse:collapse; border:2.5px solid #000; margin-top:3mm; font-size:18px; font-weight:900; page-break-inside:avoid; break-inside:avoid; }
    .rem td { padding:4mm 8mm; font-weight:900; color:#000; }
    .rem td:last-child { text-align:right; }
    /* Summary amounts and the final Remaining Balance amount: darker and a little larger, never wrapped. */
    .fin .val, .rem td:last-child strong { color:#000; opacity:1; font-weight:900; -webkit-text-stroke:.35px #000; white-space:nowrap; font-variant-numeric:tabular-nums lining-nums; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    /* Times digits are narrower than Georgia, so the figures can be larger and still fit on one line.
       The size (set per figure from its length, see finVal) fills the box with a small margin. */
    .fin-wrap { container-type:inline-size; }
    .fin .val { font-family:"Times New Roman",Times,serif; font-size:19px; padding-left:.5mm; padding-right:.5mm; }
    .rem td:last-child strong { font-size:20px; }
    /* Every summary heading gets the height of two lines (REMAINING BALANCE wraps), text centred,
       so all five amounts sit on the same line. */
    .fin td { vertical-align:top; }
    .fin .lbl { display:flex; align-items:center; justify-content:center; line-height:1.2; min-height:2.4em; box-sizing:content-box; }
    /* Summary heading row (TOTAL AMOUNT … REMAINING BALANCE): white background, extra-bold black text, solid black line under it. */
    .fin .lbl, .fin td .lbl { background:#FFFFFF !important; background-color:#FFFFFF !important; color:#000000 !important; font-weight:900 !important; opacity:1 !important; -webkit-text-stroke:.3px #000000 !important; border-bottom:2px solid #000000 !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    @media print { .fin .lbl, .fin td .lbl { background:#FFFFFF !important; background-color:#FFFFFF !important; color:#000000 !important; } }

    /* ── Footer — plain cursive joining text, no extra decoration ── */
    .ftr { text-align:center; margin-top:8mm; }
    .ftr-ty  { font-family:"Brush Script MT","URW Chancery L","Comic Sans MS",cursive; font-size:30px; font-weight:400; font-style:italic; color:#000; display:block; line-height:1.1; }
    .ftr-sub { font-family:"Brush Script MT","URW Chancery L","Comic Sans MS",cursive; font-size:18px; font-weight:400; font-style:italic; color:#000; display:block; margin-top:2mm; line-height:1.2; }
  </style>
  </head><body>

  <div class="print-origin" aria-hidden="true"></div><div class="print-continuation" aria-hidden="true"></div>
  <div class="page">
    <!-- Corner ornaments -->
    <div class="corner corner--tl">${corner}</div>
    <div class="corner corner--tr">${corner}</div>
    <div class="corner corner--bl">${corner}</div>
    <div class="corner corner--br">${corner}</div>

    <!-- Header -->
    <div class="hdr">
      <span class="inv-title">SALES INVOICE</span>
    </div>

    <!-- Customer bar -->
    <table class="cbar"><tbody><tr>
      <td>
        <span class="clabel">Customer Name:</span>
        <span class="cval" dir="auto">${escHtml(order.customer_name || '—')}</span>
      </td>
      <td>
        <span class="clabel">Date:</span>
        <span class="cval">${formatDateShort(order.created_at)}</span>
      </td>
    </tr></tbody></table>

    <!-- Invoice table -->
    <table class="inv">
      <colgroup>
        <col style="width:9%">
        <col style="width:36%">
        <col style="width:16%">
        <col style="width:20%">
        <col style="width:19%">
      </colgroup>
      <thead><tr>
        <th style="${TH}">S.No</th>
        <th style="${TH_L}">Item</th>
        <th style="${TH}">Quantity</th>
        <th style="${TH}">Per KG/Gram/Piece</th>
        <th style="${TH}">Amount (PKR)</th>
      </tr></thead>
      <tbody>
        ${dataRows}
      </tbody>
    </table>

    <!-- Financials (always at end, page-break-inside:avoid keeps them together) -->
    <div class="fin-wrap">
      <table class="fin"><tbody><tr>
        <td><span class="lbl">TOTAL AMOUNT</span>${finVal(financials.totalAmount)}</td>
        <td><span class="lbl">BALANCE</span>${finVal(financials.balance)}</td>
        <td><span class="lbl">TOTAL BALANCE</span>${finVal(financials.totalBalance)}</td>
        <td><span class="lbl">DEPOSIT</span>${finVal(financials.deposit)}</td>
        <td><span class="lbl">REMAINING BALANCE</span>${finVal(financials.remainingBalance)}</td>
      </tr></tbody></table>

      <table class="rem"><tbody><tr>
        <td><strong>Remaining Balance:</strong></td>
        <td><strong>Rs. ${invoiceNumber(financials.remainingBalance)}</strong></td>
      </tr></tbody></table>

      <!-- Footer — plain cursive joining text only -->
      <div class="ftr">
        <span class="ftr-ty">Thank You</span>
        <span class="ftr-sub">For Doing Business With Us</span>
      </div>
    </div>
  </div>

  </body></html>`
}

async function waitForInvoiceAssets(printDocument: Document) {
  const fontReady = printDocument.fonts?.ready ?? Promise.resolve()
  const imageReady = [...printDocument.images].map(image => {
    if (image.complete) return Promise.resolve()
    if (typeof image.decode === 'function') return image.decode().catch(() => undefined)
    return new Promise<void>(resolve => {
      image.addEventListener('load', () => resolve(), { once: true })
      image.addEventListener('error', () => resolve(), { once: true })
      window.setTimeout(resolve, 4000)
    })
  })
  await Promise.race([Promise.allSettled([fontReady, ...imageReady]), new Promise(resolve => window.setTimeout(resolve, 5000))])
}
function printInvoiceHtml(html: string, preparedTab?: Window | null) {
  // Phones can't print from a hidden frame: open the document as its own page instead.
  if (isMobileDevice()) { printDocument(html, preparedTab); return }
  const iframe = document.createElement('iframe')
  iframe.title = 'Invoice print preview'
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none'
  iframe.srcdoc = html
  iframe.onload = async () => {
    try {
      const printWindow = iframe.contentWindow
      if (!printWindow) throw new Error('Print preview could not be opened.')
      await waitForInvoiceAssets(printWindow.document)
      printWindow.focus()
      printWindow.print()
    } catch (error) {
      console.error('Invoice browser-print fallback:', error)
      try {
        const fallbackWindow = iframe.contentWindow
        if (!fallbackWindow) throw error
        fallbackWindow.focus()
        fallbackWindow.print()
      } catch (fallbackError) {
        console.error('Invoice print fallback failed:', fallbackError)
        try {
          const fallbackTab = window.open('', '_blank')
          if (fallbackTab) {
            fallbackTab.document.open()
            fallbackTab.document.write(html)
            fallbackTab.document.close()
            await waitForInvoiceAssets(fallbackTab.document)
            fallbackTab.focus()
            fallbackTab.print()
          }
        } catch (tabError) {
          console.error('Invoice new-window print fallback failed:', tabError)
        }
      }
    } finally {
      window.setTimeout(() => iframe.remove(), 1800)
    }
  }
  document.body.appendChild(iframe)
}

// ── Pure-jsPDF invoice — no autoTable plugin ─────────────────────────────
// jsPDF is large, so it is only downloaded when a PDF is first needed.
// Use the ES build of jspdf-autotable: its default entry is UMD, and a dynamic import of that
// returns the module object as "default" instead of the autoTable function.
let pdfLibs: Promise<{ jsPDF: typeof JsPdf; autoTable: typeof import('jspdf-autotable/es').default }> | null = null
const loadPdfLibs = () => (pdfLibs ??= Promise.all([import('jspdf'), import('jspdf-autotable/es')])
  .then(([pdf, table]) => ({ jsPDF: pdf.jsPDF, autoTable: table.default }))
  .catch(error => { pdfLibs = null; throw error }))
/** Start the download early (on screens that make PDFs) so Print/Share respond instantly. */
const preloadPdfLibs = () => { void loadPdfLibs().catch(() => undefined) }

async function drawInvoice(
  order: InvoicePayload['order'],
  items: OrderItem[],
  _grandTotal: number,
  financials: InvoicePayload['financials'],
  filename: string,
  download = true,
): Promise<Blob> {
  const { jsPDF } = await loadPdfLibs()
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5', compress: true })
  // Hidden exact copy of the order, read back by POS → Add Commission when this PDF is uploaded.
  doc.setProperties({
    title: `Sales Invoice ${order.customer_name || ''}`.trim(),
    keywords: encodeOrderTag({
      customer: order.customer_name || '', date: formatDateShort(order.created_at), ref: order.order_ref,
      lines: items.map(item => ({ name: item.name, quantity: pdfQuantityText(Number(item.quantity_value) || 0, item.unit_type), rate: Number(item.unit_price ?? item.rate) || 0, total: Number(item.total) || 0 })),
    }),
  })
  // Load the bold Urdu font before drawing, otherwise the canvas falls back to a thin system font.
  await Promise.race([
    document.fonts.load('700 44px "Noto Naskh Arabic"', 'اردو'),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ]).catch(() => undefined)
  await document.fonts.ready
  // Browser shaping preserves Urdu joins and Unicode glyphs unsupported by Times.
  // Urdu is drawn in the clean bold Naskh font; English comes first, Urdu after it.
  const unicodeName = (text: string, width: number) => {
    if (!/[^\x00-\x7F]/.test(text)) return null
    const scale = 12
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(width * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Invoice text rendering is unavailable')
    const hasUrdu = /[\u0600-\u06ff]/.test(text)
    const font = hasUrdu ? '700 38px Georgia, "Noto Naskh Arabic", serif' : 'bold 36px "Times New Roman", Times, serif'
    ctx.font = font
    const lines: string[] = []
    for (const paragraph of text.split(/\r?\n/)) {
      let line = ''
      for (const word of paragraph.split(/\s+/)) {
        const candidate = line ? `${line} ${word}` : word
        if (line && ctx.measureText(candidate).width > canvas.width - 16) {
          lines.push(line)
          line = word
        } else line = candidate
      }
      lines.push(line)
    }
    const lineHeight = hasUrdu ? 58 : 48
    canvas.height = lines.length * lineHeight + 12
    ctx.font = font
    ctx.fillStyle = '#000'
    ctx.textBaseline = 'middle'
    lines.forEach((line, index) => {
      // Any English in the line: left-to-right, English first, each Urdu run kept whole (isolated).
      // Pure Urdu: right-to-left and right-aligned.
      const rtl = !/[A-Za-z]/.test(line) && /[\u0600-\u06ff]/.test(line)
      const text = rtl ? line : line.replace(/[\u0600-\u06ff](?:[\u0600-\u06ff\u200c\u200d \d.,،-]*[\u0600-\u06ff])?/g, run => `\u2067${run}\u2069`)
      ctx.direction = rtl ? 'rtl' : 'ltr'
      ctx.textAlign = rtl ? 'right' : 'left'
      ctx.fillText(text, rtl ? canvas.width - 8 : 8, 6 + (index + 0.5) * lineHeight, canvas.width - 16)
    })
    return { canvas, width: canvas.width / scale, height: canvas.height / scale }
  }
  const PW = 148, PH = 210, M = 8

  // Double-border frame with corner ornaments
  const drawFrame = () => {
    doc.setDrawColor(0); doc.setLineWidth(0.8)
    doc.rect(M, M, PW - M*2, PH - M*2)
    doc.setLineWidth(0.3)
    doc.rect(M+2, M+2, PW-M*2-4, PH-M*2-4)
    doc.setFillColor('#000000')
    const corners: [number,number][] = [[M+2,M+2],[PW-M-2,M+2],[M+2,PH-M-2],[PW-M-2,PH-M-2]]
    corners.forEach(([cx2, cy]) => {
      const sx = cx2 === M+2 ? 1 : -1, sy = cy === M+2 ? 1 : -1
      doc.rect(cx2, cy, sx*6, sy*1.2, 'F')
      doc.rect(cx2, cy, sx*1.2, sy*6, 'F')
      doc.rect(cx2+sx*3, cy+sy*3, sx*2.5, sy*2.5, 'F')
    })
  }
  drawFrame()

  // SALES INVOICE title box
  const cx = PW/2, titleY = M+9
  doc.setFont('times','bold'); doc.setFontSize(17); doc.setTextColor(0)
  doc.text('SALES INVOICE', cx, titleY+7, {align:'center'})
  doc.setLineWidth(0.7); doc.rect(cx-40, titleY, 80, 11)

  // Customer / Date bar
  const barY = titleY+14, barH = 12
  const bL = M+9, bW = PW-M*2-18, divX = bL + bW*0.63
  doc.setLineWidth(0.5); doc.rect(bL, barY, bW, barH)
  doc.line(divX, barY, divX, barY+barH)
  doc.setFont('times','bold'); doc.setFontSize(8.5); doc.setTextColor(0)
  doc.text('Customer Name:', bL+4, barY+6)
  const nameLines = doc.splitTextToSize(order.customer_name || '—', divX - (bL+34) - 3)
  const customerImage = unicodeName(order.customer_name || '', divX - (bL+34) - 3)
  doc.setFontSize(9)
  if (customerImage) {
    const k = Math.min(1, 7 / customerImage.height)
    doc.addImage(customerImage.canvas, 'PNG', bL+34, barY+1, customerImage.width * k, customerImage.height * k)
  } else doc.text(nameLines[0] ?? '', bL+34, barY+6)
  doc.setLineWidth(0.3); doc.line(bL+34, barY+8, divX-3, barY+8)
  doc.setFontSize(10); doc.text('Date:', divX+4, barY+6)
  doc.setFontSize(11); doc.text(formatDateShort(order.created_at), divX+18, barY+6)
  doc.setLineWidth(0.3); doc.line(divX+18, barY+8, bL+bW-3, barY+8)

  // ── Items table (pure jsPDF, no autoTable) ────────────────────────────
  const TL = M+5, TW = PW-M*2-10
  // Compact A5 columns: S.No, Item, Quantity, Rate, Amount.
  const CX = [TL, TL+10, TL+50, TL+75, TL+101]
  const CW = [10,    40,    25,    26,     21] // sums to the table width (122 mm)
  const HDR_H = 11.5

  // Headings: filled + thin outline in the text colour so they print thick (white text on the black rows).
  const heavyHeading = (text: string | string[], x: number, y: number, ink = 255) => {
    const lw = doc.getLineWidth(); doc.setDrawColor(ink); doc.setLineWidth(0.08)
    doc.text(text, x, y, { align: 'center', renderingMode: 'fillThenStroke' })
    doc.setLineWidth(lw); doc.setDrawColor(0)
  }
  const drawItemsHeader = (y: number): number => {
    // Item heading row: white background, extra-bold black text, solid black borders.
    doc.setFillColor('#FFFFFF'); doc.setDrawColor(0); doc.setLineWidth(0.4)
    doc.rect(TL, y, TW, HDR_H, 'FD')
    for (let i = 1; i < 5; i++) doc.line(CX[i], y, CX[i], y+HDR_H)
    doc.setFont('times','bold'); doc.setTextColor(0)
    // Headings at 10pt; one that does not fit on one line goes on two (Per / KG/Gram/Piece, Amount / (PKR)),
    // and only a single word still too wide for its column is shrunk.
    const hdrs: string[][] = [['S.No'],['Item'],['Quantity'],['Per','KG/Gram/Piece'],['Amount (PKR)']]
    for (let i = 0; i < 5; i++) {
      const mx = CX[i] + CW[i]/2
      doc.setFontSize(10)
      let lines = hdrs[i]
      if (lines.length === 1 && lines[0].includes(' ') && doc.getTextWidth(lines[0]) > CW[i] - 3) lines = doc.splitTextToSize(lines[0], CW[i] - 3) // breaks only at a space
      while (lines.some(l => doc.getTextWidth(l) > CW[i] - 3) && doc.getFontSize() > 5.5) doc.setFontSize(doc.getFontSize() - 0.25)
      if (lines.length > 1) { heavyHeading(lines[0], mx, y+5, 0); heavyHeading(lines[1], mx, y+9.3, 0) }
      else heavyHeading(lines[0], mx, y+HDR_H/2+1.3, 0)
    }
    doc.setTextColor(0)
    return y + HDR_H
  }

  let curY = barY + barH + 3
  curY = drawItemsHeader(curY)
  doc.setFont('times','bold'); doc.setFontSize(8.5); doc.setTextColor(0)

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]
    const nameLines2 = doc.splitTextToSize(item.name || '—', CW[1]-4)
    const nameImage = unicodeName(item.name || '', CW[1]-4)
    const rh = Math.max(5.6, (nameImage ? nameImage.height : nameLines2.length * 3.6) + 2)
    // Page break
    if (curY + rh > PH - M - 8.5) { // fill each page, stopping above the corner ornaments; the totals block moves to a new page by itself if needed
      doc.addPage(); drawFrame(); curY = M+9 // below the corner ornaments
      curY = drawItemsHeader(curY)
    }
    doc.setFont('times','bold'); doc.setFontSize(8.5); doc.setTextColor(0)
    doc.setDrawColor(0); doc.setLineWidth(0.4)
    doc.rect(TL, curY, TW, rh)
    for (let i = 1; i < 5; i++) doc.line(CX[i], curY, CX[i], curY+rh)
    const midY = curY + rh/2 + 1.5
    doc.text(String(idx+1),                                    CX[0]+CW[0]/2, midY, {align:'center'})
    if (nameImage) {
      doc.addImage(nameImage.canvas, 'PNG', CX[1]+1.5, curY+1.1, nameImage.width, nameImage.height)
    } else if (nameLines2.length === 1) doc.text(nameLines2, CX[1]+1.5, midY) // one line: same baseline as the numbers
    else doc.text(nameLines2, CX[1]+1.5, curY+4.1, { lineHeightFactor: 1.2 })
    const fit = (text: string, col: number) => {
      let size = 8.5
      doc.setFontSize(size)
      while (size > 6 && doc.getTextWidth(text) > CW[col] - 2) doc.setFontSize(size -= 0.5)
      doc.text(text, CX[col]+CW[col]/2, midY, {align:'center'})
      doc.setFontSize(8.5)
    }
    fit(pdfQuantityText(item.quantity_value, item.unit_type), 2)
    fit(item.unit_price > 0 ? invoiceNumber(item.unit_price) : '—', 3)
    fit(invoiceNumber(item.total), 4)
    curY += rh
  }

  // Summary amounts: a little larger (shrunk only if a very long figure would not fit), black, filled + thin black outline so they print dark.
  // midY is the middle of the box: the baseline is set from the size actually used, so a figure that had to shrink stays level with the others.
  const heavyAmount = (text: string, x: number, midY: number, align: 'center' | 'right', size: number, maxWidth: number) => {
    doc.setFont('times','bold'); doc.setTextColor(0); doc.setFontSize(size)
    while (doc.getTextWidth(text) > maxWidth && doc.getFontSize() > 6) doc.setFontSize(doc.getFontSize() - 0.25)
    const lw = doc.getLineWidth(); doc.setDrawColor(0); doc.setLineWidth(0.09)
    doc.text(text, x, midY + doc.getFontSize() * 0.16, { align, renderingMode: 'fillThenStroke' })
    doc.setLineWidth(lw)
  }

  // ── Financials (5-col) ────────────────────────────────────────────────
  const FCW = TW / 5   // 34.8 mm per column
  const FH  = 8, FRH = 9
  // Totals block = 3 + 7 + 7.5 + 2 + 8 + ~11 (Thank You) mm; move it to a new page only if it truly does not fit.
  if (curY + 3 + FH + FRH + 2 + 8 + 11 > PH - M - 2) { doc.addPage(); drawFrame(); curY = M+9 }
  const fY = curY + 3

  // Summary heading row: white background, extra-bold black text, black borders.
  doc.setFillColor('#FFFFFF'); doc.setDrawColor(0); doc.setLineWidth(0.4)
  doc.rect(TL, fY, TW, FH, 'FD')
  doc.setFont('times','bold'); doc.setFontSize(7); doc.setTextColor(0)
  const fHdrs = ['TOTAL AMOUNT','BALANCE','TOTAL BALANCE','DEPOSIT','REMAINING BALANCE']
  for (let i = 0; i < 5; i++) {
    const fx = TL + i*FCW
    if (i > 0) doc.line(fx, fY, fx, fY+FH)
    const ls = doc.splitTextToSize(fHdrs[i], FCW-1)
    heavyHeading(ls, fx+FCW/2, fY+FH/2+(ls.length>1?-0.4:1.3), 0)
  }
  const fDY = fY + FH
  doc.rect(TL, fDY, TW, FRH)
  doc.setFont('times','bold'); doc.setFontSize(8); doc.setTextColor(0)
  const fVals = [
    `Rs. ${invoiceNumber(financials.totalAmount)}`,
    `Rs. ${invoiceNumber(financials.balance)}`,
    `Rs. ${invoiceNumber(financials.totalBalance)}`,
    `Rs. ${invoiceNumber(financials.deposit)}`,
    `Rs. ${invoiceNumber(financials.remainingBalance)}`,
  ]
  for (let i = 0; i < 5; i++) {
    const fx = TL + i*FCW
    if (i > 0) doc.line(fx, fDY, fx, fDY+FRH)
    heavyAmount(fVals[i], fx+FCW/2, fDY+FRH/2, 'center', 10.5, FCW-1.6)
  }

  // ── Remaining balance box ─────────────────────────────────────────────
  const rY = fDY + FRH + 2, rH = 8
  doc.setLineWidth(0.6); doc.rect(TL, rY, TW, rH)
  doc.setFont('times','bold'); doc.setFontSize(10); doc.setTextColor(0)
  doc.text('Remaining Balance:', TL+4, rY+rH/2+1.6)
  heavyAmount(`Rs. ${invoiceNumber(financials.remainingBalance)}`, TL+TW-3, rY+rH/2, 'right', 11.5, TW/2)

  // ── Footer ────────────────────────────────────────────────────────────
  doc.setFontSize(13); doc.setFont('times','bolditalic'); doc.setTextColor(0)
  doc.text('Thank You', PW/2, rY+rH+8, {align:'center'})

  // Resolve the blob before triggering the browser download. This avoids
  // Safari/Chromium races where save() can run before jsPDF has finished
  // serialising the document.
  const blob = doc.output('blob') as Blob
  if (!download) return blob
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return blob
}

// ─── Notify ───────────────────────────────────────────────────────────────────
async function notifyNewOrder(order: {
  order_ref: string; customer_name: string
  customer_phone: string; customer_address: string
  location_link: string | null; items: OrderItem[]; grand_total: number; created_at: string
}) {
  if (!supabase) return
  try {
    // Push alert runs alongside the email; neither blocks the other.
    void supabase.functions.invoke('send-push-notification', { body: { order_ref: order.order_ref } })
      .then(({ data, error }) => { if (error || !data?.sent) console.warn('Push not delivered:', error?.message || data?.reason || data?.error || 'No devices') })
      .catch(err => console.warn('Push not delivered:', err))
    const { data, error } = await supabase.functions.invoke('notify-new-order', { body: { order } })
    if (error || data?.success === false) console.warn('Notification not delivered:', error?.message || data?.reason || 'Email provider failure')
  } catch (err) {
    console.warn('Notification not delivered:', err)
  }
}

// ─── Header ───────────────────────────────────────────────────────────────────
/** Smooth-scroll to a section of the order page, leaving room for the sticky header. */
function scrollToSection(id: string) {
  const el = document.getElementById(id)
  if (el) scrollToElement(el)
}
/** Smooth-scroll to any element of the order page, leaving room for the sticky header. */
function scrollToElement(el: HTMLElement) {
  // Leave room for the header only when it really stays pinned (sticky is off inside a parent that clips overflow).
  const header = document.querySelector('.app-header') as HTMLElement | null
  let pinned = !!header && ['sticky', 'fixed'].includes(getComputedStyle(header).position)
  for (let p = header?.parentElement; pinned && p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p)
    if (![o.overflowX, o.overflowY].every((v) => v === 'visible' || v === 'clip')) pinned = false
  }
  const headerH = pinned && header ? header.getBoundingClientRect().height : 0
  const top = el.getBoundingClientRect().top + window.scrollY - headerH - 12
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
}

function PortalHeader({
  language, setLanguage, onAdmin, isAuthenticated, adminEmail, showConnection = true, customerAccount = false, hideLogin = false, home = false,
}: {
  language: Language; setLanguage: (v: Language) => void
  onAdmin: () => void; isAuthenticated: boolean; adminEmail?: string; showConnection?: boolean
  /** Show the customer Sign up / Sign in (or profile icon) button. */
  customerAccount?: boolean
  /** Customer page: no staff Login button (staff use /admin). */
  hideLogin?: boolean
  /** Order (home) page: top info bar with Login, and Categories / About Us / Contact links. */
  home?: boolean
}) {
  const t = copy[language]
  const ur = language === 'ur'
  const loginButton = customerAccount || hideLogin ? null : isAuthenticated
    ? <button type="button" className="btn-header-icon" onClick={onAdmin}><LogOut size={18} /><span>{t.logout}</span></button>
    : <button type="button" className="btn-header-icon" onClick={onAdmin}><LogIn size={16} /><span>{t.login}</span></button>
  // Page links (home only). There are no separate Categories / About Us / Contact pages, so each opens its
  // section of this page; the link of the section on screen is marked active. Phones/tablets: hamburger menu.
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeSection, setActiveSection] = useState<string | null>(null)
  const headerRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!home) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    const onDown = (e: PointerEvent) => { if (headerRef.current && !headerRef.current.contains(e.target as Node)) setMenuOpen(false) }
    const onScroll = () => setActiveSection((cur) => {
      if (!cur) return cur
      const r = document.getElementById(cur)?.getBoundingClientRect()
      return r && r.bottom > 0 && r.top < window.innerHeight ? cur : null
    })
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); window.removeEventListener('scroll', onScroll) }
  }, [home])
  // Categories, About Us and Contact each open a modal (the footer keeps its own About / Contact blocks).
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const navLink = (id: string, icon: React.ReactNode, label: string) => (
    <a href={`#${id}`} className={`header-nav-link${activeSection === id ? ' is-active' : ''}`} aria-current={activeSection === id ? 'location' : undefined}
      aria-haspopup="dialog"
      onClick={(e) => {
        e.preventDefault(); setMenuOpen(false)
        if (id === 'categories') setCategoriesOpen(true)
        else if (id === 'about-us') setAboutOpen(true)
        else setContactOpen(true)
      }}>{icon}<span>{label}</span></a>
  )

  return (
    <>
    {home && (
      <div className="top-info-bar" dir={ur ? 'rtl' : 'ltr'}>
        <ul className="top-info-list">
          <li><ShieldCheck size={15} aria-hidden="true" /><span>{ur ? 'اعلیٰ معیار کی ضمانت' : 'Premium Quality Guaranteed'}</span></li>
        </ul>
        {loginButton && <div className="top-info-login">{loginButton}</div>}
      </div>
    )}
    <header ref={headerRef} className={`app-header${home ? ' app-header--home' : ''}${menuOpen ? ' is-menu-open' : ''}`}>
      <div className="header-brand">
        <div className="header-logo">
          <img className="header-logo-full" src="/brand/rashanmart-logo-notag.png" alt="RashanMart" />
          <img className="header-logo-emblem" src="/brand/rashanmart-emblem.png" alt="RashanMart" />
        </div>
        <div className="header-brand-text">
          <p className="header-eyebrow">RashanMart</p>
          <h1 className="header-title">{t.brand}</h1>
          <span className="header-sub">{t.company}</span>
          <span className="header-cats">{language === 'ur' ? 'چاول • دالیں • مصالحے • آٹا • تیل' : 'RICE • PULSES • SPICES • FLOUR • OIL'}</span>
        </div>
      </div>
      {home && (
        <nav className="header-nav" id="header-nav" aria-label={ur ? 'صفحہ' : 'Page'}>
          {navLink('categories', <LayoutGrid size={16} aria-hidden="true" />, ur ? 'اقسام' : 'Categories')}
          {navLink('about-us', <Info size={16} aria-hidden="true" />, ur ? 'ہمارے بارے میں' : 'About Us')}
          {navLink('contact', <Mail size={16} aria-hidden="true" />, ur ? 'رابطہ' : 'Contact')}
        </nav>
      )}
      <div className="header-actions">
        <div className="easy-badge">{t.easy}</div>
        {customerAccount && <CustomerAccount ur={language === 'ur'} />}
        {home ? null : loginButton}
        <button
          type="button"
          className="btn-lang"
          onClick={() => setLanguage(language === 'ur' ? 'en' : 'ur')}
          aria-label={`Switch to ${t.switch}`}
        >
          <Languages size={17} />
          <span>{t.switch}</span>
        </button>
        {home && (
          <button type="button" className="header-menu-btn" aria-expanded={menuOpen} aria-controls="header-nav"
            aria-label={menuOpen ? (ur ? 'مینو بند کریں' : 'Close menu') : (ur ? 'مینو کھولیں' : 'Open menu')} onClick={() => setMenuOpen((o) => !o)}>
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        )}
      </div>
    </header>
    {showConnection && <ConnectionStatus ur={language === 'ur'} />}
    <InstallBanner language={language} />
    {home && contactOpen && <ContactModal ur={ur} onClose={() => setContactOpen(false)} />}
    {home && aboutOpen && <AboutModal ur={ur} onClose={() => setAboutOpen(false)} />}
    {home && categoriesOpen && <CategoriesModal ur={ur} onClose={() => setCategoriesOpen(false)}
      onPick={(key) => { setCategoriesOpen(false); window.setTimeout(() => { setActiveSection('categories'); window.dispatchEvent(new CustomEvent('rm:pick-category', { detail: key })) }, 30) }} />}
    </>
  )
}

// ─── Categories picker (home page) ────────────────────────────────────────────
const SHOP_CATEGORIES = [
  { key: 'RICE', en: 'Rice', ur: 'چاول', Icon: CookingPot },
  { key: 'PULSES', en: 'Pulses', ur: 'دالیں', Icon: Bean },
  { key: 'SPICES', en: 'Spices', ur: 'مصالحے', Icon: Flame },
  { key: 'WHEAT', en: 'Wheat & Flour', ur: 'گندم اور آٹا', Icon: Wheat },
  { key: 'SEEDS', en: 'Seeds', ur: 'بیج', Icon: Sprout },
  { key: 'DRY FRUITS', en: 'Dry Fruits', ur: 'خشک میوہ جات', Icon: Nut },
  { key: 'OIL', en: 'Oil & Ghee', ur: 'تیل اور گھی', Icon: Droplets },
] as const
/** Normalised category key ("Dry Fruit", "dryfruits" → "DRY FRUITS"; "Wheat & Flour", "flour" → "WHEAT"; "Oil & Ghee", "ghee" → "OIL"). */
const categoryKey = (c: string) => canonicalCategory(c).replace(/^Wheat & Flour$/, 'WHEAT').replace(/^Oil & Ghee$/, 'OIL').trim().toUpperCase().replace(/^DRYFRUITS?$|^DRY FRUIT$/, 'DRY FRUITS')

/** Shared modal behaviour: Escape closes, focus stays inside and returns to the opener, page scroll is locked without a layout shift. */
function useModalBehaviour(panelRef: React.RefObject<HTMLDivElement | null>, onClose: () => void, firstFocus: string) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const root = document.documentElement
    const gap = window.innerWidth - root.clientWidth
    const prev = { overflow: root.style.overflow, pad: root.style.paddingRight }
    root.style.overflow = 'hidden'
    if (gap > 0) root.style.paddingRight = `${gap}px`
    panelRef.current?.querySelector<HTMLElement>(firstFocus)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); return }
      if (e.key !== 'Tab' || !panelRef.current) return
      const items = [...panelRef.current.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')]
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      root.style.overflow = prev.overflow; root.style.paddingRight = prev.pad
      opener?.focus?.({ preventScroll: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- set up once per opening
}

/** Modal with the 7 shop categories: X, backdrop click and Escape close it; focus stays inside; page scroll is locked without a layout shift. */
function CategoriesModal({ ur, onClose, onPick }: { ur: boolean; onClose: () => void; onPick: (key: string) => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  useModalBehaviour(panelRef, onClose, '.cat-modal-card')
  return createPortal(
    <div className="cat-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} dir={ur ? 'rtl' : 'ltr'}>
      <div ref={panelRef} className="cat-modal" role="dialog" aria-modal="true" aria-labelledby="cat-modal-title">
        <div className="cat-modal-head">
          <div>
            <h2 id="cat-modal-title">{ur ? 'اقسام' : 'Shop by Category'}</h2>
            <p>{ur ? 'قسم منتخب کریں، ہم آپ کو اس کے سامان تک لے جائیں گے' : 'Pick a category to jump to its products'}</p>
          </div>
          <button type="button" className="cat-modal-close" onClick={onClose} aria-label={ur ? 'بند کریں' : 'Close'}><X size={20} /></button>
        </div>
        <div className="cat-modal-grid">
          {SHOP_CATEGORIES.map(({ key, en, ur: u, Icon }) => (
            <button key={key} type="button" className="cat-modal-card" onClick={() => onPick(key)}>
              <span className="cat-modal-icon"><Icon size={22} aria-hidden="true" /></span>
              <span className="cat-modal-name">{ur ? u : en}</span>
              <ChevronRight size={18} className="cat-modal-arrow" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── About Us (home page) ─────────────────────────────────────────────────────
/** The shop's own "About Rashan Mart" text, word for word (English in both languages). */
function AboutModal({ ur, onClose }: { ur: boolean; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  useModalBehaviour(panelRef, onClose, '.cat-modal-close')
  return createPortal(
    <div className="cat-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panelRef} className="cat-modal about-modal" role="dialog" aria-modal="true" aria-labelledby="about-modal-title" dir="ltr" lang="en">
        <div className="cat-modal-head">
          <div>
            <h2 id="about-modal-title">About Rashan Mart</h2>
            <p><em>Your Everyday Grocery Partner</em></p>
          </div>
          <button type="button" className="cat-modal-close" onClick={onClose} aria-label={ur ? 'بند کریں' : 'Close'}><X size={20} /></button>
        </div>
        <div className="about-modal-body" tabIndex={0} role="region" aria-labelledby="about-modal-title">
          <p>At <strong>Rashan Mart</strong>, we believe that quality groceries are the foundation of every happy home. Our mission is to make everyday grocery shopping simple, convenient, and reliable by bringing essential food products directly to your doorstep.</p>
          <p>We source our grocery products through trusted suppliers, wholesalers, and established markets, carefully selecting products with a focus on quality, freshness, and value. From everyday essentials to premium grocery items, we aim to provide products that meet the needs of every household.</p>
          <h3>What We Offer</h3>
          <p>We provide a wide range of everyday grocery essentials, including:</p>
          <ul>
            <li><strong>Rice:</strong> A variety of quality rice for everyday meals and special occasions.</li>
            <li><strong>Pulses:</strong> Carefully selected daals and legumes.</li>
            <li><strong>Spices:</strong> Aromatic whole spices and quality spice powders.</li>
            <li><strong>Flour:</strong> Essential wheat flour and other varieties.</li>
            <li><strong>Cooking Oil:</strong> Everyday cooking oils.</li>
            <li><strong>Dry Fruits:</strong> Selected dry fruits for your home and family.</li>
            <li><strong>Other Grocery Essentials:</strong> A growing range of products to fulfil your daily needs.</li>
          </ul>
          <h3>Our Commitment to Quality</h3>
          <p>Quality is at the heart of everything we do. We believe customers deserve to know what they are buying and where their groceries come from. That's why we focus on responsible sourcing, product selection, proper handling, and maintaining quality standards.</p>
          <h3>Why Choose Rashan Mart?</h3>
          <ul>
            <li>Carefully selected grocery products.</li>
            <li>Trusted sourcing and supplier relationships.</li>
            <li>Quality-focused shopping experience.</li>
            <li>A wide variety of everyday essentials.</li>
            <li>Convenient online ordering.</li>
            <li>Customer satisfaction as our priority.</li>
          </ul>
          <p className="about-modal-tagline"><em>Rashan Mart – Bringing Quality Groceries Closer to Your Home.</em></p>
          <p>Thank you for choosing Rashan Mart. We look forward to becoming a trusted part of your everyday shopping.</p>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Contact Us (home page) ───────────────────────────────────────────────────
/** Same message and number as the page footer, with Call / WhatsApp / Copy actions. */
function ContactModal({ ur, onClose }: { ur: boolean; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  useModalBehaviour(panelRef, onClose, '.cat-modal-close')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (copyState === 'idle') return
    const timer = window.setTimeout(() => setCopyState('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copyState])
  const copyNumber = async () => {
    try { await navigator.clipboard.writeText('+923219229419'); setCopyState('copied') } catch { setCopyState('failed') }
  }
  return createPortal(
    <div className="cat-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panelRef} className="cat-modal contact-modal" role="dialog" aria-modal="true" aria-labelledby="contact-modal-title" aria-describedby="contact-modal-text" dir="ltr" lang="en">
        <div className="cat-modal-head">
          <div>
            <h2 id="contact-modal-title">Contact Us</h2>
            <p id="contact-modal-text">For any queries or questions, please contact us</p>
          </div>
          <button type="button" className="cat-modal-close" onClick={onClose} aria-label={ur ? 'بند کریں' : 'Close'}><X size={20} /></button>
        </div>
        <div className="contact-modal-phone">
          <span className="cat-modal-icon"><Phone size={22} aria-hidden="true" /></span>
          <strong>+92 321 9229419</strong>
        </div>
        <div className="contact-modal-actions">
          <a className="contact-modal-btn contact-modal-btn--call" href="tel:+923219229419"><Phone size={18} aria-hidden="true" />Call Now</a>
          <a className="contact-modal-btn contact-modal-btn--wa" href="https://wa.me/923219229419" target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden="true" />WhatsApp</a>
          <button type="button" className={`contact-modal-btn contact-modal-btn--copy${copyState === 'copied' ? ' is-copied' : ''}`} onClick={() => void copyNumber()}>
            {copyState === 'copied' ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            <span aria-live="polite">{copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Could not copy' : 'Copy Number'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Trust marquee (home page) ────────────────────────────────────────────────
function TrustMarquee({ ur }: { ur: boolean }) {
  const items: [React.ReactNode, string][] = [
    [<Truck size={22} />, ur ? 'تیز اور مفت ڈیلیوری' : 'Fast & Free Delivery'],
    [<ShieldCheck size={22} />, ur ? 'اعلیٰ معیار' : 'Premium Quality'],
    [<Tag size={22} />, ur ? 'ہمیشہ بہترین قیمت' : 'Best Prices Always'],
    [<Headphones size={22} />, ur ? '24/7 کسٹمر سپورٹ' : '24/7 Customer Support'],
  ]
  // One group = the four items three times (wider than any screen); the track holds two identical groups and
  // slides by exactly one group, so the loop never shows a gap or a jump.
  const group = (copy: number) => (
    <ul className="trust-marquee-group" aria-hidden={copy > 0 || undefined}>
      {[0, 1, 2].flatMap((r) => items.map(([icon, label], i) => (
        <li key={`${r}-${i}`} aria-hidden={r > 0 || undefined}>{icon}<span>{label}</span></li>
      )))}
    </ul>
  )
  return (
    <div className={`trust-marquee${ur ? ' trust-marquee--ur' : ''}`} role="region" aria-label={ur ? 'ہماری خصوصیات' : 'Why RashanMart'}>
      <div className="trust-marquee-track" dir="ltr">{group(0)}{group(1)}</div>
    </div>
  )
}

// ─── Success Modal ────────────────────────────────────────────────────────────
function SuccessModal({ reference, language, onClose, details = [] }: {
  reference: string; language: Language; onClose: () => void
  /** Order lines (name, phone, address, items...) sent with the free WhatsApp notification. */
  details?: string[]
}) {
  const t = copy[language]
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-box">
        <div className="modal-check">
          <Check size={32} />
        </div>
        <h2 className="modal-title">{t.success}</h2>
        <p className="modal-label">{t.ref}</p>
        <strong className="modal-ref">{reference}</strong>
        <p className="modal-hint">{t.successHint}</p>
        <p className="modal-hint">{language === 'ur' ? 'دکاندار قیمت اور ترسیل کی تصدیق کے لیے آپ سے رابطہ کرے گا۔' : 'The shopkeeper will contact you to confirm prices and delivery.'}</p>
        {/* Free wa.me link: opens WhatsApp to the shop with the full order already typed; press Send. */}
        <a className="btn-submit" target="_blank" rel="noopener noreferrer"
          href={`https://wa.me/${SHOP_WHATSAPP}?text=${encodeURIComponent(['Assalam o Alaikum RashanMart,', '', `New order submitted: ${reference}`, ...details].join(String.fromCharCode(10)))}`}>
          {language === 'ur' ? 'واٹس ایپ پر رابطہ کریں' : 'Contact on WhatsApp'}
        </a>
        <div className="modal-actions">
          <button className="btn-modal-close" style={{ width: '100%', minHeight: 56 }} type="button" onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  )
}

// ─── Loading skeleton ─────────────────────────────────────────────────────────
function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />
}

type ConfirmState = { isOpen: boolean; title: string; message: string; confirmLabel: string; cancelLabel: string; isDangerous: boolean; onConfirm: () => void }
function ConfirmDialog({ state, onCancel }: { state: ConfirmState; onCancel: () => void }) {
  if (!state.isOpen) return null
  return <div className="confirm-overlay" role="dialog" aria-modal="true"><div className="confirm-dialog"><div className="confirm-warning">⚠️</div><h2>{state.title}</h2><p>{state.message}</p><div className="confirm-actions"><button type="button" className="confirm-cancel" onClick={onCancel}>{state.cancelLabel}</button><button type="button" className={state.isDangerous ? 'confirm-danger' : 'confirm-accept'} onClick={state.onConfirm}>{state.confirmLabel}</button></div></div></div>
}

// ─── Customer Page ────────────────────────────────────────────────────────────
function CustomerPage({
  language, setLanguage, onAuth, isAuthenticated, adminEmail,
}: {
  language: Language; setLanguage: (v: Language) => void
  onAuth: () => void; isAuthenticated: boolean; adminEmail: string
}) {
  const t = copy[language]
  const isRtl = language === 'ur'
  const { toasts, add: addToast, dismiss } = useToasts()

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  // "Save details": kept on this phone; next time the customer can reuse them with one tap or type new ones.
  const [savedDetails, setSavedDetails] = useState<SavedDetails | null>(readSavedDetails)
  const [savedOffer, setSavedOffer] = useState(() => !!readSavedDetails())
  const [detailsSaved, setDetailsSaved] = useState(false)
  const useSavedDetails = () => { if (savedDetails) { setName(savedDetails.name); setPhone(savedDetails.phone); setAddress(savedDetails.address) } setSavedOffer(false) }
  const saveDetails = () => {
    const next: FormErrors = {}
    if (!name.trim()) next.name = t.errors.name
    if (!validPhone(phone)) next.phone = t.errors.phone
    if (!address.trim()) next.address = t.errors.address
    setErrors(curr => ({ ...curr, name: next.name, phone: next.phone, address: next.address }))
    if (Object.keys(next).length) return
    const d = { name: name.trim(), phone: phone.trim(), address: address.trim() }
    try { localStorage.setItem(SAVED_DETAILS_KEY, JSON.stringify(d)) } catch { /* storage unavailable */ }
    setSavedDetails(d); setSavedOffer(false); setDetailsSaved(true); window.setTimeout(() => setDetailsSaved(false), 2500)
  }
  const [locationLink, setLocationLink] = useState('')
  const [locationState, setLocationState] = useState<'idle' | 'locating' | 'ready' | 'error'>('idle')
  const [rows, setRows] = useState<OrderRow[]>(createDefaultRows)
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [saving, setSaving] = useState(false)
  const orderRequest = useRef<{ fingerprint: string; reference: string } | null>(null)
  const [successRef, setSuccessRef] = useState('')
  const [successDetails, setSuccessDetails] = useState<string[]>([])
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState>({ isOpen: false, title: '', message: '', confirmLabel: '', cancelLabel: 'Cancel', isDangerous: false, onConfirm: () => undefined })
  const [cartOpen, setCartOpen] = useState(false)
  const [cartPrompt, setCartPrompt] = useState(false)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogOpen, setCatalogOpen] = useState(false)
  // This page loads the saved products itself and redraws when they arrive (and when the tab is shown again),
  // so category lists, counts and search always match the Products screen.
  const [catalogTick, setCatalogTick] = useState(0)
  useEffect(() => {
    const reload = () => void loadDbProducts().then(ok => { if (ok) setCatalogTick(v => v + 1) })
    reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [])
  // All categories open (built-in and newly added ones).
  const expandedCategories = new Set(runtimeCatalog.map(product => product.category))
  const [orderSearch, setOrderSearch] = useState('')
  const [orderSearchOpen, setOrderSearchOpen] = useState(false)
  const [suggestionRowId, setSuggestionRowId] = useState<string | null>(null)
  const [showStickyTotal, setShowStickyTotal] = useState(false)
  const draft = useDraftOrder({ name, phone, address, locationLink, notes, rows, language })

  const catalogMatches = useMemo(() => {
    const query = catalogSearch.trim().toLowerCase()
    if (!query) return runtimeCatalog.slice(0, 10)
    return runtimeCatalog.filter(product =>
      `${product.name} ${product.category}`.toLowerCase().includes(query)
    ).slice(0, 12)
  }, [catalogSearch, catalogRevision, catalogTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const orderSearchMatches = useMemo(() => {
    const query = orderSearch.trim().toLowerCase()
    if (!query) return []
    return runtimeCatalog.filter(product =>
      `${product.name} ${product.category}`.toLowerCase().includes(query)
    ).slice(0, 12)
  }, [orderSearch, catalogRevision, catalogTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const catalogGroups = useMemo(() => {
    const groups = new Map<string, CatalogProduct[]>()
    runtimeCatalog.forEach(product => {
      const group = groups.get(product.category) || []
      group.push(product)
      groups.set(product.category, group)
    })
    // Fixed order: RICE, PULSES, SPICES, Wheat & Flour, DRY FRUITS, SEEDS, Oil & Ghee, then any new categories, EXTRA ITEMS always last.
    const ORDER = ['RICE', 'PULSES', 'SPICES', 'WHEAT', 'DRY FRUITS', 'SEEDS', 'OIL']
    const key = categoryKey
    const rank = (c: string) => key(c) === 'EXTRA ITEMS' ? 1000 : ORDER.includes(key(c)) ? ORDER.indexOf(key(c)) : 500
    return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
  }, [catalogRevision, catalogTick]) // eslint-disable-line react-hooks/exhaustive-deps -- rebuilt when products are reloaded

  // Header "Categories" modal: scroll to the chosen category's group (or, for a category without its own
  // group such as Oil, to its matching products) and highlight it briefly.
  useEffect(() => {
    const onPick = (e: Event) => {
      const key = String((e as CustomEvent).detail || '')
      const group = document.querySelector<HTMLElement>(`.catalog-group[data-category-key="${key}"]`)
      const word = new RegExp(`\\b(${key === 'OIL' ? 'oil|ghee' : key.toLowerCase().replace(/s$/, '')})`, 'i')
      const targets = group ? [group] : [...document.querySelectorAll<HTMLElement>('#categories .catalog-item-btn')].filter(b => word.test(b.textContent || ''))
      if (!targets.length) { scrollToSection('categories'); addToast(language === 'ur' ? 'اس قسم میں ابھی کوئی سامان نہیں' : 'No products in this category yet', 'info'); return }
      scrollToElement(targets[0])
      targets.forEach(t => { t.classList.remove('is-picked'); void t.offsetWidth; t.classList.add('is-picked') })
      window.setTimeout(() => targets.forEach(t => t.classList.remove('is-picked')), 2400)
    }
    window.addEventListener('rm:pick-category', onPick)
    return () => window.removeEventListener('rm:pick-category', onPick)
  }, [language, addToast])

  const addCatalogProduct = (productName: string) => {
    setRows(current => {
      const emptyIndex = current.findIndex(row => !row.itemName.trim() && !row.quantityValue.trim())
      if (emptyIndex === -1) return [...current, { ...createRow(), itemName: productName }]
      return current.map((row, index) => index === emptyIndex ? { ...row, itemName: productName } : row)
    })
    setCatalogSearch('')
    setCatalogOpen(false)
    setErrors(current => ({ ...current, items: undefined }))
    addToast(`✓ ${productName} added to order list!`, 'success')
  }

  const filledRows = useMemo(
    () => rows.filter(r => r.itemName.trim() || (r.quantityValue.trim() && Number(r.quantityValue) !== 0)),
    [rows]
  )
  const hasContent = filledRows.length > 0 || notes.trim().length > 0
  const grandTotal = useMemo(() => sumLineTotals(filledRows.map(row => ({ quantity_value: Number(row.quantityValue) || 0, unit_type: row.unitType, unit_price: 0, rate: 0, total: 0 }))), [filledRows])
  useEffect(() => { setShowStickyTotal(filledRows.length > 0) }, [filledRows])


  const addToCart = () => {
    const next: FormErrors = {}
    if (!name.trim()) next.name = t.errors.name
    if (!validPhone(phone)) next.phone = t.errors.phone
    if (!address.trim()) next.address = t.errors.address
    if (!filledRows.length || filledRows.some(r => !r.itemName.trim() || !validOrderQuantity(r.quantityValue) || !validCustomerUnit(r.unitType))) next.items = isRtl ? 'ہر شے کا نام، مثبت مقدار اور اکائی منتخب کریں۔' : 'Enter an item name, positive quantity and unit for every item.'
    setErrors(next)
    if (Object.keys(next).length) return
    setCartPrompt(true)
  }

  const updateRow = (id: string, field: keyof Pick<OrderRow, 'itemName' | 'quantityValue' | 'unitType'>, value: string) => {
    setRows(curr => {
      const next = curr.map(r => r.id === id ? { ...r, [field]: value } as OrderRow : r)
      if (curr[curr.length - 1]?.id === id && value.trim()) next.push(createRow())
      return next
    })
    setErrors(curr => ({ ...curr, items: undefined }))
  }

  const shareLocation = () => {
    if (!navigator.geolocation) { setLocationState('error'); return }
    setLocationState('locating')
    navigator.geolocation.getCurrentPosition(
      pos => {
        setLocationLink(`https://www.google.com/maps?q=${pos.coords.latitude},${pos.coords.longitude}`)
        setLocationState('ready')
      },
      () => setLocationState('error'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    )
  }

  const clear = () => {
    const dirty = hasContent || name || phone || address || locationLink
    if (dirty) { setConfirmDialog({ isOpen: true, title: isRtl ? 'آرڈر صاف کریں؟' : 'Clear Order?', message: isRtl ? 'تمام سامان اور گاہک کی معلومات حذف ہو جائیں گی۔' : 'This will remove all items and customer details. This cannot be undone.', confirmLabel: isRtl ? 'ہاں، سب صاف کریں' : 'Yes, Clear All', cancelLabel: isRtl ? 'منسوخ' : 'Cancel', isDangerous: true, onConfirm: () => { setRows(createDefaultRows()); setName(''); setPhone(''); setAddress(''); setLocationLink(''); setNotes(''); setErrors({}); setLocationState('idle'); setConfirmDialog(current => ({ ...current, isOpen: false })) } }); return }
    setRows(createDefaultRows())
    setName(''); setPhone(''); setAddress(''); setLocationLink('')
    setNotes(''); setErrors({}); setLocationState('idle')
  }

  const formNow = () => ({ name, phone, address })
  const submit = async (who?: { name: string; phone: string; address: string }) => {
    const typed = formNow()
    const name = who?.name ?? typed.name, phone = who?.phone ?? typed.phone, address = who?.address ?? typed.address
    if (who) { setName(name); setPhone(phone); setAddress(address) }
    const next: FormErrors = {}
    if (!name.trim()) next.name = t.errors.name
    if (!validPhone(phone)) next.phone = t.errors.phone
    if (!address.trim()) next.address = t.errors.address
    if (!filledRows.length || filledRows.some(r => !r.itemName.trim() || !validOrderQuantity(r.quantityValue) || !validCustomerUnit(r.unitType)))
      next.items = isRtl ? 'ہر شے کا نام، مثبت مقدار اور اکائی منتخب کریں۔' : 'Enter an item name, positive quantity and unit for every item.'
    setErrors(next)
    if (Object.keys(next).length) return
    if (!supabase) { addToast(t.errors.setup, 'error'); return }

    if (saving) return
    if (!checkRateLimit(phone)) {
      addToast(language === 'ur' ? 'آپ نے بہت زیادہ آرڈر بھیجے ہیں۔ ایک گھنٹے بعد دوبارہ کوشش کریں۔' : 'Too many orders submitted. Please try again in 1 hour.', 'error')
      return
    }

    setSaving(true)
    const fingerprint = JSON.stringify([name, phone, address, locationLink, notes, filledRows])
    if (orderRequest.current?.fingerprint !== fingerprint) {
      let recovered: { fingerprint?: string; reference?: string } | null = null
      try { recovered = JSON.parse(sessionStorage.getItem('ahwmb-order-request') || 'null') } catch { /* use a new request */ }
      orderRequest.current = { fingerprint, reference: recovered?.fingerprint === fingerprint && /^#AHWMB-[0-9a-f-]{36}$/i.test(recovered.reference || '') ? recovered.reference! : createOrderRef() }
      try { sessionStorage.setItem('ahwmb-order-request', JSON.stringify(orderRequest.current)) } catch { /* in-memory retries remain protected */ }
    }
    const orderRef = orderRequest.current.reference
    const items: OrderItem[] = filledRows.map((row, index) => {
      const quantityValue = Number(row.quantityValue) || 0
      return {
        sr: index + 1,
        name: row.itemName.trim(),
        quantity: quantityText(quantityValue, row.unitType, 'en'),
        quantity_value: quantityValue,
        unit_type: row.unitType,
        rate: 0,
        unit_price: 0,
        total: 0,
      }
    })

    try {
      await saveCustomerOrder(supabase, {
        p_order_ref: orderRef,
        p_customer_name: name.trim(), p_customer_phone: normalizePhone(phone),
        p_customer_address: address.trim(), p_location_link: locationLink.trim() || null,
        p_items: items, p_notes: notes.trim(),
      })
      checkRateLimit(phone, true)

      void notifyNewOrder({ order_ref: orderRef, customer_name: name.trim(), customer_phone: normalizePhone(phone), customer_address: address.trim(), location_link: locationLink.trim() || null, items, grand_total: 0, created_at: new Date().toISOString() })
      draft.clearDraft()
      orderRequest.current = null
      try { sessionStorage.removeItem('ahwmb-order-request') } catch { /* no local cache */ }
      setSuccessDetails([
        `Name: ${name.trim()}`, `Phone: ${phone.trim()}`, `Address: ${address.trim()}`,
        ...(locationLink.trim() ? [`Location: ${locationLink.trim()}`] : []),
        '', 'Items:', ...items.map((i, n) => `${n + 1}. ${i.name} - ${i.quantity}`),
        ...(notes.trim() ? ['', `Note: ${notes.trim()}`] : []),
      ])
      setSuccessRef(await lookupOrderLabel(orderRef))
      setCartOpen(false)
    } catch (err) {
      const message = readableError(err)
      if (message.includes('rate_limit_exceeded')) {
        addToast(language === 'ur' ? 'اس نمبر سے بہت زیادہ آرڈر آئے ہیں۔ بعد میں کوشش کریں۔' : 'Too many orders from this number. Try again later.', 'error')
        return
      }
      addToast(message && message !== '[object Object]' ? `Order could not be saved: ${message}` : t.errors.submit, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className={`app-shell ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <PortalHeader language={language} setLanguage={setLanguage} onAdmin={onAuth} isAuthenticated={isAuthenticated} adminEmail={adminEmail} showConnection={false} home />
      <ToastContainer toasts={toasts} dismiss={dismiss} />

      {draft.hasDraft && <div className="draft-restore-banner"><strong>{isRtl ? '📝 آپ کا ایک نامکمل آرڈر محفوظ ہے۔' : '📝 You have an unsaved order from earlier.'}</strong><div className="draft-actions"><button type="button" className="draft-continue" onClick={() => { const saved = draft.restoreDraft(); if (saved) { setName(saved.name); setPhone(saved.phone); setAddress(saved.address); setLocationLink(saved.locationLink); setNotes(saved.notes); setRows(saved.rows as OrderRow[]); setLanguage(saved.language) } draft.setHasDraft(false) }}>{isRtl ? 'آرڈر جاری رکھیں' : 'Continue Order'}</button><button type="button" className="draft-fresh" onClick={() => draft.clearDraft()}>{isRtl ? 'نیا آرڈر شروع کریں' : 'Start Fresh'}</button></div></div>}

      {/* RashanMart banner, full width: desktop image from 768px, mobile image below. "Order Now" (painted on the banner) scrolls to Customer Details. */}
      <section className="rm-hero" aria-label="RashanMart: Ab Rashan Kharidna Hua Aur Bhi Aasan">
        <picture>
          <source media="(min-width: 768px)" srcSet="/images/rashanmart-hero-desktop.jpg?v=20261231" width={1493} height={640} />
          <img src="/images/rashanmart-hero-mobile.jpg?v=20261231" width={756} height={1344} alt="RashanMart: Ab Rashan Kharidna Hua Aur Bhi Aasan. Quality, Trust, Freshness" />
        </picture>
        <a href="#customer-details" className="rm-hero-shop" aria-label={isRtl ? 'ابھی آرڈر کریں: اپنا آرڈر دیں' : 'Order Now: place your order'}
          onClick={(e) => { e.preventDefault(); scrollToSection('customer-details') }} />
      </section>
      {/* Trust strip attached under the banner: one continuous right-to-left marquee (paused on hover, still with reduced motion). */}
      <TrustMarquee ur={isRtl} />

      <div className={`page-wrap ${showStickyTotal ? 'page-wrap--sticky-total' : ''}`}>
        {/* Customer details */}
        <section className="card" id="customer-details">
          <div className="card-header">
            <span className="card-icon card-icon--green"><UserRound size={20} /></span>
            <div>
              <h2 className="card-title">{t.customer}</h2>
              <p className="card-sub">{t.customerSub}</p>
            </div>
          </div>

          {savedOffer && savedDetails && <div className="saved-details-offer">
            <span>{isRtl ? 'محفوظ تفصیلات:' : 'Saved details:'} <strong>{savedDetails.name}</strong> ({savedDetails.phone})</span>
            <div><button type="button" className="btn-submit" onClick={useSavedDetails}>{isRtl ? 'یہی استعمال کریں' : 'Use saved details'}</button>
            <button type="button" className="btn-secondary" onClick={() => setSavedOffer(false)}>{isRtl ? 'نئی تفصیلات لکھیں' : 'Enter new details'}</button></div>
          </div>}
          <div className="field-group">
            <label className={`field ${errors.name ? 'field--error' : ''}`}>
              <span className="field-label">{t.name} <b className="req">*</b></span>
              <div className="field-input-wrap">
                <UserRound size={18} className="field-icon" />
                <input
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder={t.namePh}
                  autoComplete="name"
                  className="field-input"
                />
              </div>
              {errors.name && <small className="field-error-msg">{errors.name}</small>}
            </label>

            <label className={`field ${errors.phone ? 'field--error' : ''}`}>
              <span className="field-label">{t.phone} <b className="req">*</b></span>
              <div className="field-input-wrap">
                <Phone size={18} className="field-icon field-icon--start" />
                <input
                  className="field-input field-input--ltr"
                  dir="ltr"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder={t.phonePh}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                />
              </div>
              {errors.phone && <small className="field-error-msg">{errors.phone}</small>}
            </label>

            <label className={`field ${errors.address ? 'field--error' : ''}`}>
              <span className="field-label">{t.address} <b className="req">*</b></span>
              <div className="field-input-wrap">
                <MapPin size={18} className="field-icon" />
                <textarea
                  className="field-textarea"
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                  placeholder={t.addressPh}
                  rows={3}
                />
              </div>
              {errors.address && <small className="field-error-msg">{errors.address}</small>}
            </label>
            <div className="save-details-row">
              <button type="button" className="btn-secondary" onClick={saveDetails}><Check size={16} /> {isRtl ? 'تفصیلات محفوظ کریں' : 'Save details'}</button>
              {detailsSaved && <small role="status">{isRtl ? 'محفوظ ہو گئیں۔ اگلی بار ایک ٹچ سے استعمال کریں۔' : 'Saved. Next time reuse them with one tap.'}</small>}
            </div>

            <div className="location-group">
              <span className="field-label">{t.location}</span>
              <div className="location-row">
                <input
                  className="location-input"
                  value={locationLink}
                  onChange={e => {
                    setLocationLink(e.target.value)
                    setLocationState(e.target.value ? 'ready' : 'idle')
                  }}
                  placeholder={t.locationPh}
                  dir="ltr"
                />
                <button
                  type="button"
                  className="btn-location"
                  onClick={shareLocation}
                  disabled={locationState === 'locating'}
                >
                  <Navigation size={16} />
                  <span>{locationState === 'locating' ? t.locating : t.locate}</span>
                </button>
              </div>
              {locationState === 'ready' && (
                <small className="location-status location-status--ok">
                  <Check size={14} /> {t.locationReady}
                </small>
              )}
              {locationState === 'error' && (
                <small className="location-status location-status--err">
                  <Info size={14} /> {t.locationError}
                </small>
              )}
            </div>
          </div>
        </section>


        {/* Items */}
        <section className="card items-card" id="order-items">
          <div className="card-header">
            <span className="card-icon card-icon--gold"><ReceiptText size={20} /></span>
            <div>
              <h2 className="card-title">{t.items}</h2>
              <p className="card-sub">{t.itemsSub}</p>
            </div>
          </div>

          {/* Search bar above order list */}
          <div className="catalog-picker" style={{ marginBottom: '0.75rem', position: 'relative' }}>
            <label className="field-label" htmlFor="order-list-search">
              {language === 'ur' ? 'سامان تلاش کریں اور شامل کریں' : 'Search & add item to order'}
            </label>
            <input
              id="order-list-search"
              className="catalog-search"
              value={orderSearch}
              onChange={e => { setOrderSearch(e.target.value); setOrderSearchOpen(true) }}
              onFocus={() => setOrderSearchOpen(true)}
              onBlur={() => setTimeout(() => setOrderSearchOpen(false), 150)}
              onKeyDown={e => {
                if (e.key === 'Enter' && orderSearchMatches[0]) {
                  e.preventDefault()
                  addCatalogProduct(orderSearchMatches[0].name)
                  setOrderSearch('')
                  setOrderSearchOpen(false)
                }
              }}
              placeholder={language === 'ur' ? 'چاول، دال، مصالحہ تلاش کریں…' : 'Search rice, pulses, spices…'}
              autoComplete="off"
            />
            {orderSearchOpen && orderSearchMatches.length > 0 && (
              <div className="catalog-results" role="listbox">
                {orderSearchMatches.map(product => (
                  <button key={product.name} type="button" onMouseDown={e => e.preventDefault()} onClick={() => {
                    addCatalogProduct(product.name)
                    setOrderSearch('')
                    setOrderSearchOpen(false)
                  }}>
                    <span>{product.name}</span><small>{product.category}</small>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table className="order-table customer-order-table">
              <thead>
                <tr>
                  <th className="col-sr">{t.number}</th>
                  <th className="col-item">{t.item}</th>
                  <th className="col-qty">{t.quantity}</th>
                  <th className="col-unit">{t.unit}</th>
                  <th className="col-del"><span className="sr-only">{t.delete}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id}>
                    <td className="col-sr td-sr">{index + 1}</td>
                    <td>
                      <div className="item-typeahead">
                        <input
                          className="cell-input"
                          data-item-name
                          onFocus={() => setSuggestionRowId(row.id)}
                          onBlur={() => window.setTimeout(() => setSuggestionRowId(null), 150)}
                          value={row.itemName}
                          onChange={e => updateRow(row.id, 'itemName', e.target.value)}
                          placeholder={t.itemPh}
                          aria-label={`${t.item} ${index + 1}`}
                          list={`product-suggestions-${row.id}`}
                          autoComplete="off"
                        />
                        {suggestionRowId === row.id && <ProductSuggestionMenu query={row.itemName} onSelect={name => { updateRow(row.id, 'itemName', name); setSuggestionRowId(null) }} />}
                        <datalist id={`product-suggestions-${row.id}`}>
                          {productSuggestions(row.itemName).map(product => <option key={product.name} value={product.name} />)}
                        </datalist>
                      </div>
                    </td>
                    <td>
                      <input
                        className="cell-input"
                        onKeyDown={e => advanceItemRow(e, () => setRows(curr => [...curr, createRow()]))}
                        type="number"
                        min="0"
                        step="0.001"
                        value={row.quantityValue}
                        onChange={e => updateRow(row.id, 'quantityValue', e.target.value)}
                        placeholder={t.quantityPh}
                        aria-label={`${t.quantity} ${index + 1}`}
                      />
                    </td>
                    <td>
                      <div className="select-wrap">
                        <select
                          className="cell-select"
                          onKeyDown={e => advanceItemRow(e, () => setRows(curr => [...curr, createRow()]))}
                          value={row.unitType === 'NONE' ? '' : row.unitType}
                          onChange={e => updateRow(row.id, 'unitType', e.target.value || 'NONE')}
                          aria-label={`${t.unit} ${index + 1}`}
                        >
                          <option value="">Select Unit</option>
                          {UNIT_OPTIONS.filter(o => o.value !== 'NONE' && o.value !== 'BAGS').map(o => (
                            <option key={o.value} value={o.value}>
                              {o[language === 'ur' ? 'ur' : 'en']}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={14} className="select-icon" />
                      </div>
                    </td>
                    <td className="col-del">
                      <button
                        type="button"
                        className="btn-del"
                        onClick={() => setConfirmDialog({ isOpen: true, title: isRtl ? 'سامان حذف کریں؟' : 'Remove Item?', message: isRtl ? `${row.itemName || 'یہ سامان'} کو آرڈر سے ہٹائیں؟` : `Remove ${row.itemName || 'this item'} from this order?`, confirmLabel: isRtl ? 'ہٹائیں' : 'Remove', cancelLabel: isRtl ? 'منسوخ' : 'Cancel', isDangerous: true, onConfirm: () => { setRows(curr => curr.length > 1 ? curr.filter(r => r.id !== row.id) : [createRow()]); setConfirmDialog(current => ({ ...current, isOpen: false })) } })}
                        aria-label={`${t.delete} ${index + 1}`}
                      >
                        <Trash2 size={17} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="order-card-list">
            {rows.map((row, index) => <article className="order-card" key={`mobile-${row.id}`}><div className="order-card-row order-card-row--name"><span className="order-card-badge">{index + 1}</span><div className="item-typeahead"><input className="cell-input" value={row.itemName} onFocus={() => setSuggestionRowId(row.id)} onBlur={() => window.setTimeout(() => setSuggestionRowId(null), 150)} onChange={e => updateRow(row.id, 'itemName', e.target.value)} placeholder={t.itemPh} aria-label={`${t.item} ${index + 1}`} autoComplete="off" />{suggestionRowId === row.id && <ProductSuggestionMenu query={row.itemName} onSelect={value => { updateRow(row.id, 'itemName', value); setSuggestionRowId(null) }} />}</div></div><div className="order-card-row"><input className="cell-input" type="number" min="0" step="0.001" value={row.quantityValue} onChange={e => updateRow(row.id, 'quantityValue', e.target.value)} placeholder={t.quantityPh} aria-label={`${t.quantity} ${index + 1}`} /><select className="cell-select" value={row.unitType === 'NONE' ? '' : row.unitType} onChange={e => updateRow(row.id, 'unitType', e.target.value || 'NONE')} aria-label={`${t.unit} ${index + 1}`}><option value="">Select Unit</option>{UNIT_OPTIONS.filter(option => option.value !== 'NONE' && option.value !== 'BAGS').map(option => <option key={option.value} value={option.value}>{option[language === 'ur' ? 'ur' : 'en']}</option>)}</select></div><button type="button" className="order-card-remove" onClick={() => setRows(current => current.length > 1 ? current.filter(item => item.id !== row.id) : [createRow()])}>{isRtl ? 'حذف کریں' : 'Remove'}</button></article>)}
          </div>

          <div className="table-help">
            <Info size={15} />
            <span>{t.quantityHelp}</span>
          </div>

          {errors.items && (
            <div className="inline-error" role="alert">
              <AlertCircle size={17} /> {errors.items}
            </div>
          )}

          <div className="table-footer">
            <button type="button" className="btn-add-row" onClick={() => setRows(curr => [...curr, createRow()])}>
              <Plus size={17} /> {t.add}
            </button>
            <span className="row-count">{t.rows(rows.length)}</span>
          </div>
        </section>

        {/* Notes */}
        <section className="card">
          <div className="card-header">
            <span className="card-icon card-icon--purple"><Plus size={20} /></span>
            <div>
              <h2 className="card-title">{t.notes}</h2>
              <p className="card-sub">{t.notesSub}</p>
            </div>
          </div>
          <label className="field">
            <span className="field-label">{t.notesLabel}</span>
            <textarea
              className="field-textarea notes-textarea"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={t.notesPh}
              rows={4}
            />
          </label>
          <button type="button" className="btn-clear" onClick={clear}>{t.clear}</button>
        </section>

        {/* Order Summary — appears directly below Notes, strictly above Submit */}
        {filledRows.length > 0 && (
          <section className="card order-summary-card">
            <div className="card-header">
              <span className="card-icon card-icon--gold"><PackageCheck size={20} /></span>
              <div>
                <h2 className="card-title">{language === 'ur' ? 'آرڈر کا خلاصہ' : 'Order Summary'}</h2>
                <p className="card-sub">{language === 'ur' ? 'جمع کروانے سے پہلے اپنا آرڈر جانچیں' : 'Review your selected items before submitting'}</p>
              </div>
            </div>
            <ul className="order-summary-list">
              {filledRows.map((row, index) => (
                <li key={row.id} className="order-summary-item">
                  <span className="order-summary-sr">{index + 1}.</span>
                  <span className="order-summary-name">{row.itemName}</span>
                  <span className="order-summary-qty">{row.quantityValue} {unitLabel(row.unitType, language)}</span>
                </li>
              ))}
            </ul>
            <p className="order-summary-count">
              {language === 'ur' ? `کل اشیاء: ${filledRows.length}` : `Total items: ${filledRows.length}`}
            </p>
          </section>
        )}

        {/* Product Menu — browse & add last-minute items before submitting */}
        <section className="card items-card" id="categories">
          <div className="card-header">
            <span className="card-icon card-icon--gold"><ShoppingBag size={20} /></span>
            <div>
              <h2 className="card-title">{language === 'ur' ? 'مصنوعات کی فہرست' : 'Product List'}</h2>
              <p className="card-sub">{language === 'ur' ? 'آخری لمحے میں کوئی سامان شامل کریں' : 'Browse categories and tap any item to add it to your order'}</p>
            </div>
          </div>

          <div className="catalog-picker">
            <label className="field-label" htmlFor="product-catalog-search">{language === 'ur' ? 'سامان تلاش کریں' : 'Search official product menu'}</label>
            <input
              id="product-catalog-search"
              className="catalog-search"
              value={catalogSearch}
              onChange={e => { setCatalogSearch(e.target.value); setCatalogOpen(true) }}
              onFocus={() => setCatalogOpen(true)}
              onKeyDown={e => { if (e.key === 'Enter' && catalogMatches[0]) { e.preventDefault(); addCatalogProduct(catalogMatches[0].name) } }}
              placeholder={language === 'ur' ? 'چاول، دال، مصالحہ تلاش کریں' : 'Search rice, pulses, spices, wheat…'}
              list="ahwmb-product-catalog"
              autoComplete="off"
            />
            <datalist id="ahwmb-product-catalog">
              {runtimeCatalog.map(product => <option key={product.name} value={product.name}>{product.category}</option>)}
            </datalist>
            {catalogOpen && catalogMatches.length > 0 && (
              <div className="catalog-results" role="listbox">
                {catalogMatches.map(product => <button key={product.name} type="button" onClick={() => addCatalogProduct(product.name)}><span>{product.name}</span><small>{product.category}</small></button>)}
              </div>
            )}
            <div className="catalog-groups" aria-label="Browse products by category">
              {catalogGroups.map(([category, products]) => {
                const isOpen = expandedCategories.has(category) || !PRODUCT_CATALOG.some(product => product.category === category)
                return (
                  <section className={`catalog-group ${isOpen ? 'catalog-group--open' : ''}`} key={category} data-category-key={categoryKey(category)}>
                    <div className="catalog-group-header" aria-expanded="true">
                      <span className="catalog-group-title">{category}</span>
                      <span className="catalog-group-count">{products.length}</span>
                    </div>
                    <div className="catalog-group-body" aria-hidden="false">
                      <div className="catalog-grid">
                        {products.map(product => (
                          <button key={product.name} type="button" className="catalog-item-btn" onClick={() => addCatalogProduct(product.name)}>
                            <span className="catalog-item-name">{product.name}</span>
                            <span className="catalog-item-add">Add</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                )
              })}
            </div>
          </div>
        </section>

        {draft.savedNotice && <p className="draft-saved-notice">✓ {isRtl ? 'مسودہ محفوظ ہے' : 'Draft auto-saved'}</p>}

        <footer className="page-footer">
          <div id="about-us"><strong>RashanMart</strong><span>{isRtl ? 'معیاری راشن، ہر گھر تک' : 'Quality Rashan, Har Ghar Tak.'}</span><small className="footer-managed">Managed by Adam Haji Wali Muhammad and Brothers</small></div>
          <div id="contact"><span>For any queries or questions, please contact us</span><strong className="footer-phone">+92 321 9229419</strong></div>
        </footer>
      </div>


      {cartPrompt && <div className="modal-backdrop" role="dialog" aria-modal="true"><div className="modal-box cart-prompt"><div className="modal-check"><ShoppingBag size={32} /></div><h2 className="modal-title">Check Your Items in the Cart</h2><p className="modal-hint">Review quantities and details before placing your order.</p><div className="modal-actions"><button className="btn-modal-close" type="button" onClick={() => setCartPrompt(false)}>Continue Shopping</button><button className="btn-submit cart-prompt-btn" type="button" onClick={() => { setCartPrompt(false); setCartOpen(true) }}>Open Cart</button></div></div></div>}

      {cartOpen && <aside className="cart-drawer" aria-label="Shopping cart">
        <div className="cart-drawer-head"><div><p className="admin-eyebrow">RashanMart</p><h2>Shopping Cart</h2></div><button type="button" className="icon-btn" onClick={() => setCartOpen(false)} aria-label="Close cart"><X size={22} /></button></div>
        <div className="cart-drawer-body">
          {filledRows.length === 0 ? <p className="account-empty">Your cart is empty.</p> : filledRows.map(row => <div className="cart-item" key={row.id}><div><strong>{row.itemName}</strong><div className="cart-item-controls"><input type="number" min="0" step="any" value={row.quantityValue} onChange={e => updateRow(row.id, 'quantityValue', e.target.value)} aria-label={`Quantity for ${row.itemName}`} /><select value={row.unitType} onChange={e => updateRow(row.id, 'unitType', e.target.value as UnitType)} aria-label={`Unit for ${row.itemName}`}><option value="NONE" disabled>Select Unit</option>{UNIT_OPTIONS.filter(option => option.value !== 'NONE').map(option => <option key={option.value} value={option.value}>{option.en}</option>)}</select></div></div><button type="button" className="cart-remove" aria-label={`Remove ${row.itemName}`} onClick={() => setRows(current => current.filter(item => item.id !== row.id))}><Trash2 size={17} /></button></div>)}
          {Object.entries(errors).map(([field, error]) => error && <p key={field} role="alert" className="field-error">{error}</p>)}
        </div>
        <div className="cart-drawer-foot"><button type="button" className="btn-secondary" onClick={() => { setCartOpen(false); document.getElementById('customer-details')?.scrollIntoView({ behavior: 'smooth' }) }}>Continue Shopping</button><button type="button" className="btn-submit" onClick={() => void submit()} disabled={saving || filledRows.length === 0}>{saving ? 'Submitting…' : 'Place Order'}</button></div>
      </aside>}


      {successRef && (
        <SuccessModal
          reference={successRef}
          details={successDetails}
          language={language}
          onClose={() => {
            setSuccessRef('')
            draft.clearDraft()
            setRows(createDefaultRows())
            setName(''); setPhone(''); setAddress('')
            setLocationLink(''); setNotes('')
          }}
        />
      )}
      <ConfirmDialog state={confirmDialog} onCancel={() => setConfirmDialog(current => ({ ...current, isOpen: false }))} />
      <div className={`sticky-total-bar ${showStickyTotal ? 'is-visible' : ''}`} aria-live="polite"><div className="sticky-total-inner"><div className="sticky-total-left"><span className="sticky-item-count">{filledRows.length} {isRtl ? 'اشیاء' : `item${filledRows.length === 1 ? '' : 's'}`}</span></div><button type="button" className="sticky-cart-button" onClick={() => setCartOpen(true)}><ShoppingBag size={20} /> {isRtl ? 'کارٹ دیکھیں' : 'View Cart'}</button></div></div>
     </main>
  )
}

// ─── Login Page ───────────────────────────────────────────────────────────────
/** Where the login was opened from: /login?next=/pos (POS) — otherwise the portal. */
const loginNext = () => new URLSearchParams(window.location.search).get('next') || (window.location.pathname === '/admin' ? '/admin' : null)

function LoginPage({
  language, setLanguage, onAuth, isAuthenticated, adminEmail,
}: {
  language: Language; setLanguage: (v: Language) => void
  onAuth: () => void; isAuthenticated: boolean; adminEmail: string
}) {
  const t = copy[language]
  const isRtl = language === 'ur'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(true)

  // Already signed in on this device? Skip the form and go straight in.
  useEffect(() => {
    if (!supabase) { setChecking(false); return }
    let cancelled = false
    void (async () => {
      const { data } = await supabase!.auth.getSession()
      if (!data.session) { if (!cancelled) setChecking(false); return }
      try {
        const home = homePathFor(await fetchAccess(supabase), loginNext(), data.session.user.email || '')
        if (cancelled) return
        if (home === '/login') { setChecking(false); return }
        // Each portal keeps its own login: only go straight in if that portal is signed in.
        const target = clientFor(home)
        if (target !== supabase && !(await target?.auth.getSession())?.data.session) { if (!cancelled) setChecking(false); return }
        if (home === '/pos') { window.location.replace('/pos'); return }
        window.location.replace('/admin'); return
      } catch { if (!cancelled) setChecking(false) } // Keep the session on transient errors.
      if (!cancelled) setChecking(false)
    })()
    return () => { cancelled = true }
  }, [])

  // Ask the browser to remember this login (Chrome/Edge show "Save password?"). Others rely on autocomplete.
  const offerToSaveLogin = async () => {
    const Credential = (window as Window & { PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential }).PasswordCredential
    if (!Credential || !navigator.credentials?.store) return
    try { await navigator.credentials.store(new Credential({ id: email.trim(), password, name: email.trim() })) }
    catch { /* user declined or browser blocked it */ }
  }

  const login = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (!supabase) { setError(t.errors.setup); return }
    setBusy(true)
    try {
      // 1) Check the account with a temporary login (nothing saved, no other login touched).
      const check = checkClient()!
      const { data, error: authError } = await check.auth.signInWithPassword({ email: email.trim(), password })
      if (authError || !data.user) { setError(t.errors.login); return }
      // 2) Where this account belongs: portal or POS (by account and permissions).
      const access = await fetchAccess(check)
      const home = homePathFor(access, loginNext(), data.user.email || email)
      await check.auth.signOut({ scope: 'local' })
      if (home === '/login') { setError(t.errors.permission); return }
      // 3) Sign in to that portal only. The portal and the POS keep separate logins, so the
      //    other one stays signed in as it was.
      const target = clientFor(home)!
      const { error: targetError } = await target.auth.signInWithPassword({ email: email.trim(), password })
      if (targetError) { setError(t.errors.login); return }
      await offerToSaveLogin()
      window.location.assign(home)
    } catch {
      setError(t.errors.login)
    } finally {
      setBusy(false)
    }
  }

  if (checking) return <main className="app-shell"><p style={{ padding: 48, textAlign: "center", fontWeight: 700 }}>{isRtl ? "سائن ان ہو رہا ہے…" : "Signing you in…"}</p></main>
  return (
    <main className={`app-shell auth-shell ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <PortalHeader language={language} setLanguage={setLanguage} onAdmin={onAuth} isAuthenticated={isAuthenticated} adminEmail={adminEmail} />
      <div className="auth-wrap">
        <div className="auth-card">
          <div className="auth-icon">
            <LogIn size={28} />
          </div>
          <h2 className="auth-title">{t.loginTitle}</h2>
          <p className="auth-sub">{t.loginSub}</p>
          {/* name/autocomplete let the browser's password manager offer to save and fill the login. */}
          <form onSubmit={e => void login(e)} method="post" action="/login" autoComplete="on" noValidate>
            <label className="field">
              <span className="field-label">{t.email}</span>
              <input
                className="field-input"
                value={email}
                onChange={e => setEmail(e.target.value)}
                type="email"
                name="email"
                id="login-email"
                autoComplete="username"
                inputMode="email"
                dir="ltr"
              />
            </label>
            <label className="field" style={{ marginTop: 12 }}>
              <span className="field-label">{t.password}</span>
              <input
                className="field-input"
                value={password}
                onChange={e => setPassword(e.target.value)}
                type="password"
                name="password"
                id="login-password"
                autoComplete="current-password"
                dir="ltr"
              />
            </label>
            {error && (
              <div className="inline-error" role="alert" style={{ marginTop: 12 }}>
                <AlertCircle size={17} /> {error}
              </div>
            )}
            <button className="btn-submit auth-submit" type="submit" disabled={busy}>
              {busy ? <RefreshCw size={20} className="spin" /> : <LogIn size={20} />}
              <span>{busy ? t.signingIn : t.signIn}</span>
            </button>
          </form>
          <button type="button" className="btn-back" onClick={() => navigate('/')}>
            {t.back}
          </button>
        </div>
      </div>
    </main>
  )
}


// ─── Dukan Daily Expense Ledger ───────────────────────────────────────────────
type ExpenseRow = { id: string; expense_title: string; amount: string; saved: boolean }

/** Returns today's date as YYYY-MM-DD in local time */
const todayDate = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Clamp date to [2 months ago … today] */
const clampToLedgerRange = (dateStr: string): string => {
  const today = todayDate()
  const twoMonthsAgo = (() => {
    const d = new Date()
    d.setDate(d.getDate() - 60)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  if (dateStr > today) return today
  if (dateStr < twoMonthsAgo) return twoMonthsAgo
  return dateStr
}

const reportDateLabel = (date: string) => new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: '2-digit', year: 'numeric',
}).format(new Date(`${date}T00:00:00`))

const reportDayLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(new Date(`${date}T00:00:00`))

const reportAmount = (value: string | number) => Math.round(Number(value) || 0).toLocaleString('en-PK')

/** Text with Urdu, drawn by the browser (proper joining, English first) for the ledger PDF. */
function ledgerTextImage(text: string) {
  const px = 44
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = `700 ${px}px "Times New Roman", "Noto Naskh Arabic", serif`
  ctx.font = font
  const rtl = !/[A-Za-z]/.test(text)
  canvas.width = Math.ceil(ctx.measureText(text).width) + 8
  canvas.height = Math.ceil(px * 1.7)
  ctx.font = font
  ctx.fillStyle = '#000'
  ctx.direction = rtl ? 'rtl' : 'ltr'
  ctx.textAlign = rtl ? 'right' : 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, rtl ? canvas.width - 4 : 4, canvas.height / 2)
  return { data: canvas.toDataURL('image/png'), ratio: canvas.width / canvas.height }
}

async function buildExpenseLedgerPdf(date: string, rows: ExpenseRow[]) {
  const { jsPDF, autoTable } = await loadPdfLibs()
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const validRows = rows.filter(r => r.expense_title.trim() || Number(r.amount))
  const total = validRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  doc.setDrawColor(0, 0, 0)
  doc.setLineWidth(0.7)
  doc.rect(12, 12, 186, 273)
  doc.setFont('times', 'bold')
  doc.setFontSize(22)
  doc.text('DUKAN DAILY EXPENSE LEDGER', 105, 25, { align: 'center' })
  doc.setFontSize(11)
  doc.text(`Date: ${reportDateLabel(date)}    Day: ${reportDayLabel(date)}`, 105, 33, { align: 'center' })
  // Build table WITHOUT foot first, then manually append the total row ONLY after
  // all body rows are drawn (i.e., on the final page only).
  let tableEndY = 42
  autoTable(doc, {
    startY: 42,
    margin: { left: 18, right: 18 },
    theme: 'grid',
    head: [['#', 'Expense Title / Description', 'Amount (Rs.)']],
    body: validRows.map((row, i) => [i + 1, row.expense_title || '—', reportAmount(row.amount)]),
    // No foot here — we draw the total manually after the table ends (on the last page only)
    styles: { font: 'times', fontStyle: 'bold', fontSize: 11, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.4, cellPadding: 4, overflow: 'linebreak' },
    headStyles: { fillColor: [0, 0, 0], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
    bodyStyles: { halign: 'left' },
    tableWidth: 'auto',
    columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 1: { cellWidth: 118, halign: 'left' }, 2: { cellWidth: 44, halign: 'right' } },
    didDrawPage: (_data) => {
      // Re-draw border on each new page
      doc.setDrawColor(0, 0, 0)
      doc.setLineWidth(0.7)
      doc.rect(12, 12, 186, 273)
      doc.setFont('times', 'bold')
      doc.setFontSize(22)
      doc.text('DUKAN DAILY EXPENSE LEDGER', 105, 25, { align: 'center' })
      doc.setFontSize(11)
      doc.text(`Date: ${reportDateLabel(date)}    Day: ${reportDayLabel(date)}`, 105, 33, { align: 'center' })
    },
    didParseCell: (data) => {
      // jsPDF's built-in fonts have no Urdu letters: those titles are drawn as an image instead.
      if (data.section === 'body' && data.column.index === 1 && /[^\t\n\r -~—]/.test(String(data.cell.raw ?? ''))) {
        (data.cell as unknown as { urduText?: string }).urduText = String(data.cell.raw)
        data.cell.text = ['']
        data.cell.styles.minCellHeight = 12
      }
    },
    didDrawCell: (data) => {
      // Track the Y position after the last body row on the final page
      if (data.section === 'body') {
        tableEndY = data.cell.y + data.cell.height
      }
      const urduText = (data.cell as unknown as { urduText?: string }).urduText
      if (data.section === 'body' && urduText) {
        const img = ledgerTextImage(urduText)
        const h = 6, w = Math.min(h * img.ratio, data.cell.width - 6)
        const drawH = w / img.ratio
        const rtl = !/[A-Za-z]/.test(urduText)
        doc.addImage(img.data, 'PNG', rtl ? data.cell.x + data.cell.width - w - 3 : data.cell.x + 3, data.cell.y + (data.cell.height - drawH) / 2, w, drawH)
      }
    },
  })
  // Draw the total row ONLY at the end of the last page
  const colWidths = [12, 118, 44]
  const colXs = [18, 30, 148]
  const rowH = 10
  const footY = tableEndY
  doc.setFillColor(245, 245, 245)
  doc.setDrawColor(0, 0, 0)
  doc.setLineWidth(0.4)
  doc.rect(colXs[0], footY, colWidths[0], rowH, 'FD')
  doc.rect(colXs[1], footY, colWidths[1], rowH, 'FD')
  doc.rect(colXs[2], footY, colWidths[2], rowH, 'FD')
  doc.setFont('times', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(0, 0, 0)
  doc.text('Total Daily Kharcha', colXs[1] + 1, footY + 6.5)
  doc.text(reportAmount(total), colXs[2] + colWidths[2] - 1, footY + 6.5, { align: 'right' })
  doc.setFontSize(9)
  doc.text('AHWMB — Dukan Daily Expense Ledger', 105, 278, { align: 'center', maxWidth: 174 })
  return doc.output('blob')
}

function downloadPdf(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url; link.download = filename; link.style.display = 'none'
  document.body.appendChild(link); link.click(); link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60 * 1000)
}

function buildExpenseLedgerHtml(date: string, rows: ExpenseRow[]) {
  const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
  const validRows = rows.filter(r => r.expense_title.trim() || Number(r.amount))
  const total = validRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  const body = validRows.length
    ? validRows.map((row, i) => `<tr><td class="n">${i + 1}</td><td dir="auto">${esc(row.expense_title || '—')}</td><td class="amt">${reportAmount(row.amount)}</td></tr>`).join('')
    : '<tr><td colspan="3" class="empty">No expenses recorded</td></tr>'
  return `<!doctype html><html><head><meta charset="utf-8"><title>Dukan Daily Expense Ledger — ${esc(date)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=block">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;700&display=block">
<style>
  /* margin 0 removes the browser's own URL/date header and footer; the sheet adds its own margin. */
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: #000; font: 700 13px/1.5 "Times New Roman", Times, "Noto Naskh Arabic", serif; }
  /* Each printed page gets its own margin + border (clone repeats them on every page fragment). */
  .sheet { border: 2px solid #000; margin: 12mm; padding: 10mm 8mm; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  tr { break-inside: avoid; }
  tr.total { break-before: avoid; }
  h1 { margin: 0; text-align: center; font-size: 26px; letter-spacing: 1px; }
  .meta { text-align: center; margin: 6px 0 18px; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #000; padding: 8px 10px; vertical-align: middle; }
  th { background: #000; color: #fff; font-size: 14px; }
  td.n { width: 12mm; text-align: center; }
  td.amt, th.amt { width: 44mm; text-align: right; font-variant-numeric: tabular-nums; }
  td[dir="auto"]:lang(ur), td[dir="auto"] { unicode-bidi: plaintext; }
  td.empty { text-align: center; color: #555; padding: 18px; }
  tr.total td { background: #f2f2f2; font-size: 15px; border-top: 2px solid #000; }
  .foot { padding-top: 8mm; text-align: center; font-size: 11px; }
</style></head><body><div class="sheet">
  <h1>DUKAN DAILY EXPENSE LEDGER</h1>
  <div class="meta">Date: ${esc(reportDateLabel(date))} &nbsp;&nbsp; Day: ${esc(reportDayLabel(date))}</div>
  <table>
    <thead><tr><th>#</th><th>Expense Title / Description</th><th class="amt">Amount (Rs.)</th></tr></thead>
    <tbody>${body}<tr class="total"><td></td><td>Total Daily Kharcha</td><td class="amt">${reportAmount(total)}</td></tr></tbody>
  </table>
  <div class="foot">AHWMB — Dukan Daily Expense Ledger</div>
</div></body></html>`
}

/** Build a mini calendar grid for the given year/month, returns array of date strings (YYYY-MM-DD) or null for padding */
function buildCalendarMonth(year: number, month: number): (string | null)[] {
  const firstDay = new Date(year, month, 1).getDay() // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells: (string | null)[] = Array(firstDay).fill(null)
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
  }
  return cells
}

function LedgerCalendar({
  selected, onSelect, activeDates,
}: {
  selected: string
  onSelect: (date: string) => void
  activeDates: Set<string>
}) {
  const today = todayDate()
  const twoMonthsAgo = (() => {
    const d = new Date(); d.setDate(d.getDate() - 60)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()

  // Show the 2 months that contain our range
  const months = useMemo(() => {
    const result: { year: number; month: number; label: string }[] = []
    const anchor = new Date()
    for (let i = 1; i >= 0; i--) {
      const d = new Date(anchor.getFullYear(), anchor.getMonth() - i, 1)
      result.push({
        year: d.getFullYear(),
        month: d.getMonth(),
        label: d.toLocaleString('en-GB', { month: 'long', year: 'numeric' }),
      })
    }
    return result
  }, [])

  return (
    <div className="ledger-calendar">
      {months.map(({ year, month, label }) => {
        const cells = buildCalendarMonth(year, month)
        return (
          <div key={`${year}-${month}`} className="ledger-cal-month">
            <div className="ledger-cal-month-label">{label}</div>
            <div className="ledger-cal-grid">
              {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => <div key={d} className="ledger-cal-dow">{d}</div>)}
              {cells.map((dateStr, i) => {
                if (!dateStr) return <div key={`pad-${i}`} />
                const isToday = dateStr === today
                const isSelected = dateStr === selected
                const isDisabled = dateStr > today || dateStr < twoMonthsAgo
                const hasData = activeDates.has(dateStr)
                return (
                  <button
                    key={dateStr}
                    type="button"
                    className={[
                      'ledger-cal-day',
                      isSelected ? 'ledger-cal-day--selected' : '',
                      isToday ? 'ledger-cal-day--today' : '',
                      isDisabled ? 'ledger-cal-day--disabled' : '',
                      hasData ? 'ledger-cal-day--has-data' : '',
                    ].filter(Boolean).join(' ')}
                    disabled={isDisabled}
                    onClick={() => onSelect(dateStr)}
                    aria-label={dateStr}
                    aria-pressed={isSelected}
                  >
                    {Number(dateStr.slice(8))}
                    {hasData && <span className="ledger-cal-dot" />}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function DailyReports({ language, onBack, showOrdersButton = true }: { language: Language; onBack: () => void; showOrdersButton?: boolean }) {
  const isRtl = language === 'ur'
  const [date, setDate] = useState(() => todayDate())
  const [rows, setRows] = useState<ExpenseRow[]>([{ id: crypto.randomUUID(), expense_title: '', amount: '', saved: false }])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lastPdf, setLastPdf] = useState<{ blob: Blob; name: string } | null>(null)
  const [activeDates, setActiveDates] = useState<Set<string>>(new Set())
  const { toasts, add: addToast, dismiss } = useToasts()

  const total = useMemo(() => rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0), [rows])

  // Load all dates that have expense data (for calendar dots)
  useEffect(() => {
    try {
      runtimeCatalog = buildCatalog()
    } catch { /* storage unavailable */ }
    if (!supabase) return
    const twoMonthsAgo = (() => {
      const d = new Date(); d.setDate(d.getDate() - 60)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    })()
    // Page through: the database returns at most 1000 rows per request (60 days can be more).
    void (async () => {
      const dates = new Set<string>()
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase!
          .from('daily_expenses')
          .select('expense_date')
          .gte('expense_date', twoMonthsAgo)
          .order('expense_date')
          .order('id')
          .range(from, from + 999)
        if (error || !data) break
        data.forEach((r: { expense_date: string }) => dates.add(r.expense_date))
        if (data.length < 1000) break
      }
      setActiveDates(dates)
    })()
  }, [])

  // Load expenses for selected date
  useEffect(() => {
    setRows([{ id: crypto.randomUUID(), expense_title: '', amount: '', saved: false }])
    if (!supabase) return
    setLoading(true)
    supabase
      .from('daily_expenses')
      .select('*')
      .eq('expense_date', date)
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        setLoading(false)
        if (error || !data || data.length === 0) return
        const loaded: ExpenseRow[] = data.map((r: { id: string; expense_title: string; amount: number }) => ({
          id: r.id,
          expense_title: r.expense_title,
          amount: String(r.amount),
          saved: true,
        }))
        // Add one empty row at the bottom for adding new entries
        loaded.push({ id: crypto.randomUUID(), expense_title: '', amount: '', saved: false })
        setRows(loaded)
      })
  }, [date])

  const handleDateSelect = (d: string) => setDate(clampToLedgerRange(d))

  const updateRow = (id: string, field: 'expense_title' | 'amount', value: string) =>
    setRows(current => current.map(row => row.id === id ? { ...row, [field]: value, saved: false } : row))

  const addRow = () => setRows(current => [...current, { id: crypto.randomUUID(), expense_title: '', amount: '', saved: false }])

  const removeRow = async (id: string) => {
    const target = rows.find(row => row.id === id)
    if (!target) return

    // If this row was saved to the database, delete it permanently first (ask first: it cannot be undone)
    if (target.saved && supabase) {
      if (!window.confirm(`Delete the saved expense "${target.expense_title || 'Expense'}" (Rs. ${Number(target.amount) || 0})? This cannot be undone.`)) return
      const { error } = await supabase
        .from('daily_expenses')
        .delete()
        .eq('id', id)
        .select('id')
        .then(r => (!r.error && !r.data?.length ? { ...r, error: { message: 'Expense was not deleted: the database did not remove it (no permission, or it was already removed). Refresh and try again.' } } : r))
      if (error) {
        addToast(`Delete failed: ${error.message}`, 'error')
        return
      }
      addToast('✓ Expense deleted permanently!', 'success')
    }

    // Remove from local state (keep at least one row)
    setRows(current => current.length > 1 ? current.filter(row => row.id !== id) : current)
  }

  /** Save all unsaved rows to Supabase, then prune old data */
  const saveExpenses = async () => {
    const validRows = rows.filter(r => r.expense_title.trim() || Number(r.amount))
    if (!validRows.length) { addToast('Add at least one expense entry before saving.', 'info'); return }

    if (!supabase) {
      addToast('Supabase not configured. Data saved locally only.', 'info')
      setRows(current => current.map(r => ({ ...r, saved: true })))
      return
    }

    setSaving(true)
    try {
      // Fix: use UPSERT with row id as the conflict key.
      // - New rows: client-generated UUID not in DB → INSERT
      // - Edited existing rows: same UUID they had in DB → UPDATE (no duplicate created)
      const unsaved = validRows.filter(r => !r.saved)
      if (unsaved.length > 0) {
        const { error } = await supabase
          .from('daily_expenses')
          .upsert(
            unsaved.map(r => ({
              id: r.id,
              expense_title: r.expense_title.trim() || 'Expense',
              amount: Number(r.amount) || 0,
              expense_date: date,
            })),
            { onConflict: 'id' }
          )
        if (error) { addToast(`Save failed: ${error.message}`, 'error'); setSaving(false); return }
      }

      // (Old expense records are kept: nothing is ever deleted automatically.)

      // Mark all rows as saved
      setRows(current => current.map(r => ({ ...r, saved: true })))

      // Update active dates set
      setActiveDates(prev => new Set([...prev, date]))

      addToast('✓ Expense saved successfully!', 'success')
    } catch (err) {
      addToast(readableError(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  // Phones only open the share sheet straight after a tap, so the PDF is prepared in the
  // background whenever the ledger changes; tapping Share then uses it immediately.
  const pdfKey = JSON.stringify([date, rows.map(r => [r.expense_title, r.amount])])
  const readyPdf = useRef<{ key: string; blob: Blob; filename: string } | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void buildExpenseLedgerPdf(date, rows)
        .then(blob => { readyPdf.current = { key: pdfKey, blob, filename: `ahwmb-expense-ledger-${date}.pdf` } })
        .catch(() => undefined)
    }, 600)
    return () => window.clearTimeout(timer)
  }, [pdfKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const createPdf = async () => {
    if (readyPdf.current?.key === pdfKey) {
      setLastPdf({ blob: readyPdf.current.blob, name: readyPdf.current.filename })
      return { blob: readyPdf.current.blob, filename: readyPdf.current.filename }
    }
    const filename = `ahwmb-expense-ledger-${date}.pdf`
    const blob = await buildExpenseLedgerPdf(date, rows)
    setLastPdf({ blob, name: filename })
    return { blob, filename }
  }

  // Print the ledger as a web page: reliable on every browser and keeps Urdu titles readable.
  const print = () => printInvoiceHtml(buildExpenseLedgerHtml(date, rows))

  const share = async () => {
    const { blob, filename } = await createPdf()
    const file = new File([blob], filename, { type: 'application/pdf' })
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try { await navigator.share({ title: 'RashanMart Expense Ledger', files: [file] }) }
      catch (error) {
        const name = (error as DOMException)?.name
        if (name === 'AbortError') return // user closed the share sheet
        // NotAllowedError etc.: the browser refused to share, so hand over the file instead.
        downloadPdf(blob, filename)
        addToast('Sharing is not available here, so the PDF was downloaded instead.', 'info')
      }
    } else {
      downloadPdf(blob, filename)
      addToast('PDF downloaded. Attach the PDF file to share it.', 'info')
    }
  }

  return (
    <section className={`daily-report-page panel ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <ToastContainer toasts={toasts} dismiss={dismiss} />

      {/* Header */}
      <div className="daily-report-head">
        <div>
          <p className="admin-eyebrow">RashanMart</p>
          <h2 className="admin-heading">{isRtl ? 'دکان روزانہ اخراجات لیجر' : 'Dukan Daily Expense Ledger'}</h2>
          <p className="panel-sub">{isRtl ? 'روزانہ دکان کے اخراجات، بلز، اور ادائیگیاں ریکارڈ کریں' : 'Record daily shop expenses, bills, staff kharchi & vendor payments.'}</p>
        </div>
        {showOrdersButton && <button type="button" className="btn-secondary" onClick={onBack}><ReceiptText size={16} /> {isRtl ? 'آرڈرز' : 'Orders'}</button>}
      </div>

      {/* Summary bar */}
      <div className="daily-report-summary">
        <div><span>{isRtl ? 'منتخب تاریخ' : 'Selected Date'}</span><strong>{reportDateLabel(date)}</strong></div>
        <div><span>{isRtl ? 'دن' : 'Day'}</span><strong>{reportDayLabel(date)}</strong></div>
        <div><span>{isRtl ? 'کل اخراجات' : 'Total Kharcha'}</span><strong className="ledger-total-highlight">Rs. {reportAmount(total)}</strong></div>
      </div>

      {/* Calendar date picker */}
      <LedgerCalendar selected={date} onSelect={handleDateSelect} activeDates={activeDates} />

      {/* Expense table */}
      {loading ? (
        <div className="ledger-loading"><RefreshCw size={18} className="spin" /> {isRtl ? 'لوڈ ہو رہا ہے…' : 'Loading expenses…'}</div>
      ) : (
        <div className="daily-report-table-wrap">
          <table className="daily-report-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th>{isRtl ? 'اخراجات کی تفصیل' : 'Expense Title / Description'}</th>
                <th style={{ width: 140 }}>{isRtl ? 'رقم (Rs.)' : 'Amount (Rs.)'}</th>
                <th aria-label="Actions" style={{ width: 48 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={row.id} className={row.saved ? 'ledger-row-saved' : ''}>
                  <td className="ledger-sr">{idx + 1}</td>
                  <td>
                    <div className="daily-report-name-wrap">
                      <textarea
                        data-item-name
                        onKeyDown={e => insertTextareaLineBreak(e, value => updateRow(row.id, 'expense_title', value))}
                        onInput={autoExpandTextarea}
                        value={row.expense_title}
                        rows={Math.max(1, (row.expense_title.match(/\n/g) || []).length + 1)}
                        onChange={e => updateRow(row.id, 'expense_title', e.target.value)}
                        placeholder={isRtl ? 'مثال: اسٹاف خرچی، بجلی کا بل' : 'e.g. Staff Kharchi, Electricity Bill'}
                        aria-label="Expense title"
                      />
                    </div>
                  </td>
                  <td>
                    <input
                        onKeyDown={e => advanceItemRow(e, addRow)}
                      type="number"
                      min="0"
                      step="1"
                      value={row.amount}
                      onChange={e => updateRow(row.id, 'amount', e.target.value)}
                      placeholder="0"
                      aria-label="Amount"
                    />
                  </td>
                  <td>
                    <button type="button" className="btn-del" onClick={() => void removeRow(row.id)} aria-label="Remove row">
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>{isRtl ? 'کل اخراجات' : 'Total Daily Kharcha'}</td>
                <td>Rs. {reportAmount(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Actions */}
      <div className="daily-report-actions">
        <button type="button" className="btn-add-item" onClick={addRow}>
          <Plus size={16} /> {isRtl ? 'اخراجات شامل کریں' : 'Add Expense'}
        </button>
        <div className="daily-report-main-actions">
          <button type="button" className="btn-secondary" onClick={() => void saveExpenses()} disabled={saving}>
            {saving ? <RefreshCw size={16} className="spin" /> : <Check size={16} />}
            {isRtl ? 'محفوظ کریں' : saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="btn-print" onClick={print}><FileDown size={18} /> {isRtl ? 'پرنٹ' : 'Print'}</button>
          <button type="button" className="btn-share-pdf" onClick={() => void share()}><Send size={18} /> {isRtl ? 'PDF شیئر کریں' : 'Share PDF'}</button>
        </div>
      </div>

      {lastPdf && (
        <p className="daily-report-saved">
          <Check size={15} /> {isRtl ? 'PDF تیار ہے۔' : 'PDF ready to share.'}
        </p>
      )}
    </section>
  )
}

type SavedCustomer = { name: string; address: string; phone: string }
/** Customer Report: customer accounts with Bill Amount and Deposit Amount sections (see CustomerAccounts). */
export function CustomerReport() {
  return <CustomerAccounts />
}

function CustomerReportV2() {
  const defaultCustomers = SAVED_CUSTOMERS.map(customer => ({ ...customer, phone: '' }))
  const [customers, setCustomers] = useState<SavedCustomer[]>(defaultCustomers)
  const [query, setQuery] = useState('')
  const [selectedName, setSelectedName] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [draft, setDraft] = useState<SavedCustomer>({ name: '', phone: '', address: '' })
  useEffect(() => {
    let stored: SavedCustomer[] = []
    try { stored = JSON.parse(localStorage.getItem('ahwmb-saved-customers') || '[]') as SavedCustomer[] } catch { /* storage unavailable */ }
    const merge = (items: SavedCustomer[]) => items.filter((item, index, all) => all.findIndex(existing => existing.name.toLowerCase() === item.name.toLowerCase()) === index).sort((a, b) => a.name.localeCompare(b.name))
    setCustomers(merge([...defaultCustomers, ...stored]))
    if (supabase) supabase.from('customers').select('name,phone,address').order('name').then(({ data }) => { if (data) setCustomers(merge([...defaultCustomers, ...stored, ...data.map(item => ({ name: item.name, phone: item.phone || '', address: item.address || '' }))])) })
  }, [])
  const matches = customers.filter(item => item.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8)
  const selected = customers.find(item => item.name === selectedName)
  const save = async () => {
    const customer = { name: draft.name.trim(), phone: draft.phone.trim(), address: draft.address.trim() }
    if (!customer.name) { setMessage('Customer name is required.'); return }
    if (customers.some(item => item.name.toLowerCase() === customer.name.toLowerCase())) { setMessage('This customer already exists.'); return }
    setSaving(true); setMessage('')
    if (supabase) { const { error } = await supabase.from('customers').insert(customer); if (error) { setMessage(error.message); setSaving(false); return } }
    const next = [...customers, customer].sort((a, b) => a.name.localeCompare(b.name)); setCustomers(next)
    try { localStorage.setItem('ahwmb-saved-customers', JSON.stringify(next)) } catch { /* storage unavailable */ }
    setQuery(customer.name); setSelectedName(customer.name); setDraft({ name: '', phone: '', address: '' }); setFormOpen(false); setMessage('Customer added successfully.'); setSaving(false)
  }
  return <section className="panel report-panel"><div className="report-heading"><div><p className="admin-eyebrow">RashanMart</p><h2 className="admin-heading">Customer Report</h2><p className="panel-sub">Search saved customers and open their account ledger.</p></div><button type="button" className="btn-submit report-add" onClick={() => { setDraft({ name: '', phone: '', address: '' }); setMessage(''); setFormOpen(true) }}><Plus size={17} /> Add Customer</button></div>{message && <p className="form-message">{message}</p>}<div className="account-search-wrap"><input className="report-search account-search" value={query} onChange={event => { setQuery(event.target.value); setSelectedName('') }} placeholder="Search customer name, e.g. Ahmed Store" />{query && !selectedName && matches.length > 0 && <div className="customer-suggestions report-suggestions">{matches.map(item => <button type="button" key={item.name} onClick={() => { setSelectedName(item.name); setQuery(item.name) }}><strong>{item.name}</strong><small>{item.address}</small></button>)}</div>}</div>{selected ? <div className="ledger-card ledger-card--top"><div className="report-heading"><div><p className="admin-eyebrow">CUSTOMER ACCOUNT</p><h3 className="panel-title">{selected.name}</h3><p className="panel-sub">{selected.phone || 'No contact saved'} · {selected.address}</p></div><button type="button" className="btn-secondary" onClick={() => { setSelectedName(''); setQuery('') }}>Close</button></div><div className="account-empty"><UserRound size={36} /><p>Customer account selected. Existing ledger entries remain available in the Customer Report workflow.</p></div></div> : <div className="account-empty"><UserRound size={42} /><p>Search and select a customer to open the account.</p></div>}{formOpen && <div className="modal-backdrop" role="dialog" aria-modal="true"><div className="modal-box admin-entry-modal"><h2 className="modal-title">Add Customer</h2><label className="field"><span className="field-label">Customer name *</span><input className="field-input" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} autoFocus /></label><label className="field"><span className="field-label">Phone number</span><input className="field-input" value={draft.phone} onChange={event => setDraft({ ...draft, phone: event.target.value })} /></label><label className="field"><span className="field-label">Address</span><textarea className="field-textarea" value={draft.address} onChange={event => setDraft({ ...draft, address: event.target.value })} rows={3} /></label><div className="modal-actions"><button type="button" className="btn-secondary" onClick={() => setFormOpen(false)}>Cancel</button><button type="button" className="btn-submit" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save Customer'}</button></div></div></div>}</section>
}

export function AdminAddCustomer({ language }: { language: Language }) {
  const ur = language === 'ur'
  const [draft, setDraft] = useState({ name: '', phone: '', address: '' })
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  // All saved customers, A–Z (reloaded after every save).
  const [all, setAll] = useState<{ name: string; phone: string | null; address: string | null }[]>([])
  const [listError, setListError] = useState('')
  const [filter, setFilter] = useState('')
  const loadAll = useCallback(async () => {
    if (!supabase) return
    const rows: { name: string; phone: string | null; address: string | null; archived_at?: string | null }[] = []
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from('customers').select('*').order('name').range(offset, offset + 999)
      if (error) { setListError(readableError(error)); return }
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    setListError('')
    setAll(rows.filter(c => !c.archived_at).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })))
  }, [])
  useEffect(() => { void loadAll() }, [loadAll])
  const shown = all.filter(c => `${c.name} ${c.phone || ''} ${c.address || ''}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    const customer = { name: draft.name.trim(), phone: draft.phone.trim(), address: draft.address.trim() }
    if (!customer.name) { setMessage(ur ? 'گاہک کا نام درج کریں۔' : 'Enter the customer name.'); return }
    if (!supabase) { setMessage(ur ? 'ڈیٹابیس دستیاب نہیں۔' : 'Database is unavailable.'); return }
    setSaving(true); setMessage('')
    try {
      const { error } = await supabase.from('customers').insert(customer)
      if (error?.code === '23505') {
        // Same name as an account deleted in Customer Report: bring that account back with its records.
        const { data } = await supabase.from('customers').update({ archived_at: null, ...(customer.phone && { phone: customer.phone }), ...(customer.address && { address: customer.address }) }).eq('name', customer.name).not('archived_at', 'is', null).select('name')
        if (!data?.length) throw error
      } else if (error) throw error
      setDraft({ name: '', phone: '', address: '' })
      setMessage(ur ? 'گاہک محفوظ ہو گیا۔' : 'Customer saved successfully.')
      await loadAll()
    } catch (error) { setMessage(readableError(error)) }
    finally { setSaving(false) }
  }
  return <section className="panel report-panel"><h2 className="admin-heading">{ur ? 'گاہک شامل کریں' : 'Add Customer'}</h2>
    <form onSubmit={event => void save(event)}>
      <label className="field"><span className="field-label">{ur ? 'گاہک کا نام' : 'Customer name'}</span><input className="field-input" required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      <label className="field"><span className="field-label">{ur ? 'فون نمبر' : 'Phone number'}</span><input className="field-input" type="tel" value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} /></label>
      <label className="field"><span className="field-label">{ur ? 'پتہ' : 'Address'}</span><textarea className="field-textarea" value={draft.address} onChange={e => setDraft({ ...draft, address: e.target.value })} /></label>
      <p role="status">{message}</p><button className="btn-submit" type="submit" disabled={saving}>{saving ? (ur ? 'محفوظ ہو رہا ہے…' : 'Saving…') : (ur ? 'گاہک محفوظ کریں' : 'Save Customer')}</button>
    </form>
    <div className="customer-az">
      <div className="report-heading"><div><h3 className="panel-title">{ur ? 'تمام گاہک (الف تا ی)' : 'All Customers (A–Z)'}</h3><p className="panel-sub">{ur ? 'محفوظ شدہ تمام گاہک، نام کی ترتیب سے۔' : 'Every saved customer, in alphabetical order.'}</p></div><span className="report-count">{all.length} {ur ? 'گاہک' : 'customers'}</span></div>
      <input className="report-search" value={filter} onChange={e => setFilter(e.target.value)} placeholder={ur ? 'نام، فون یا پتہ تلاش کریں…' : 'Search name, phone or address…'} />
      {listError && <p className="form-message" role="alert">{listError}</p>}
      <div className="report-table-wrap"><table className="report-table"><thead><tr><th>#</th><th>{ur ? 'نام' : 'Customer name'}</th><th>{ur ? 'فون' : 'Phone'}</th><th>{ur ? 'پتہ' : 'Address'}</th></tr></thead><tbody>
        {shown.map((c, i) => <tr key={c.name}><td>{i + 1}</td><td data-label="Customer name"><strong>{c.name}</strong></td><td data-label="Phone">{c.phone || '—'}</td><td data-label="Address">{c.address || '—'}</td></tr>)}
      </tbody></table>{!shown.length && <p className="empty-state">{all.length ? (ur ? 'کوئی گاہک نہیں ملا۔' : 'No customer matches.') : (ur ? 'ابھی کوئی گاہک محفوظ نہیں۔' : 'No customers saved yet.')}</p>}</div>
    </div></section>
}

export function AdminProducts({ onChanged }: { onChanged: () => void }) {
  const [name, setName] = useState('')
  const [category, setCategory] = useState('EXTRA ITEMS')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ original: CatalogProduct; name: string; category: string } | null>(null)
  const [toDelete, setToDelete] = useState<CatalogProduct | null>(null)
  const [, setVersion] = useState(0)
  const categories = [...new Set(runtimeCatalog.map(product => product.category))]
  const matches = runtimeCatalog.filter(product => `${product.name} ${product.category}`.toLowerCase().includes(query.toLowerCase()))
  const dbIdOf = (p: CatalogProduct) => dbProducts.find(r => !r.archived_at && r.name.toLowerCase() === p.name.toLowerCase())?.id ?? null
  const refresh = async () => { await loadDbProducts(); runtimeCatalog = buildCatalog(); setVersion(v => v + 1); onChanged() }
  // Always show the latest saved products when this screen opens (and when coming back to the tab).
  useEffect(() => { void refresh(); const f = () => void refresh(); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const needsUpdate = (error: { code?: string } | null) => error?.code === 'PGRST202'
  const UPDATE_MSG = 'Edit/Delete needs a database update: run supabase/migrations/20261130_products_edit.sql in Supabase.'

  /** The saved row for a name (visible or hidden), if any. */
  const rowFor = (n: string) => dbProducts.find(r => r.name.trim().toLowerCase() === n.trim().toLowerCase())
  /** Save name + category: update the existing row for that name (also brings a hidden one back) or add a new row. */
  const putProduct = async (n: string, cat: string, keepId?: string) => {
    const row = keepId ? dbProducts.find(r => r.id === keepId) : rowFor(n)
    const patch: Record<string, unknown> = { name: n, category: cat }
    if (row && 'archived_at' in row && row.archived_at) patch.archived_at = null
    const res = row
      ? await supabase!.from('products').update(patch).eq('id', row.id).select('id')
      : await supabase!.from('products').insert({ name: n, category: cat }).select('id')
    if (res.error) throw res.error
    if (!res.data?.length) throw new Error('Not saved: this login is not allowed to change products.')
  }
  /** Hide a product name (built-in or saved): its row gets the hidden category; nothing is erased. */
  const hideProduct = async (n: string) => {
    // Every saved row with this name (names can differ only by spaces/capitals) is hidden.
    const rows = dbProducts.filter(r => r.name.trim().toLowerCase() === n.trim().toLowerCase())
    const res = rows.length
      ? await supabase!.from('products').update({ category: HIDDEN_CATEGORY }).in('id', rows.map(r => r.id)).select('id')
      : await supabase!.from('products').insert({ name: n.trim(), category: HIDDEN_CATEGORY }).select('id')
    if (res.error) throw res.error
    if (!res.data?.length) throw new Error('Not deleted: this login is not allowed to change products. Log in as an admin.')
  }
  // Oil & Ghee is always offered, even before the first oil product is saved.
  const visibleCategories = categories.filter(c => c !== HIDDEN_CATEGORY)
  if (!visibleCategories.some(c => categoryKey(c) === 'OIL')) visibleCategories.push('Oil & Ghee')

  const addProduct = async () => {
    const trimmedName = name.trim()
    if (!trimmedName) { setMessage('Enter a product name first.'); return }
    if (runtimeCatalog.some(p => p.name.trim().toLowerCase() === trimmedName.toLowerCase())) { setMessage('This product already exists.'); return }
    setSaving(true); setMessage('')
    const product = { name: trimmedName, category }
    if (!supabase) {
      runtimeCatalog = [...runtimeCatalog, product]
      try { localStorage.setItem('ahwmb-extra-products', JSON.stringify([...readLocalProducts(), product])) } catch { /* storage unavailable */ }
      setName(''); setMessage('Product added locally. Connect Supabase to save it permanently.'); onChanged(); setSaving(false); return
    }
    try { await putProduct(trimmedName, category); await refresh(); setName(''); setMessage(`✓ ${trimmedName} added.`) }
    catch (e) { setMessage(friendlyError(e)) }
    finally { setSaving(false) }
  }

  const saveEdit = async () => {
    if (!editing || !supabase) return
    const newName = editing.name.trim()
    const oldName = editing.original.name.trim()
    if (!newName) { setMessage('Enter a product name.'); return }
    const renamed = newName.toLowerCase() !== oldName.toLowerCase()
    if (renamed && runtimeCatalog.some(p => p.name.trim().toLowerCase() === newName.toLowerCase())) { setMessage(`A product named "${newName}" already exists.`); return }
    setSaving(true); setMessage('')
    try {
      const own = rowFor(oldName)
      if (renamed && own && !isHiddenRow(own) && !rowFor(newName)) {
        await putProduct(newName, editing.category, own.id)       // a saved product: rename that row
      } else {
        await putProduct(newName, editing.category)               // built-in (or name already has a row)
        if (renamed) await hideProduct(oldName)                   // the old name disappears from menus
      }
      await refresh()
      setMessage(`✓ ${oldName} saved as ${newName} (${editing.category}).`); setEditing(null)
    } catch (e) { setMessage(friendlyError(e)) }
    finally { setSaving(false) }
  }

  const confirmDelete = async () => {
    if (!toDelete || !supabase) return
    setSaving(true); setMessage('')
    try {
      await hideProduct(toDelete.name); await refresh()
      const still = runtimeCatalog.some(p => p.name.trim().toLowerCase() === toDelete.name.trim().toLowerCase())
      setMessage(still ? `${toDelete.name} could not be removed. Refresh the page and try again.` : `✓ ${toDelete.name} deleted from the product list and the customer order page.`)
      setToDelete(null)
    }
    catch (e) { setMessage(friendlyError(e)); setToDelete(null) }
    finally { setSaving(false) }
  }

  return <section className="panel report-panel products-panel">
    <div className="report-heading"><div><p className="admin-eyebrow">RashanMart</p><h2 className="admin-heading">Products</h2><p className="panel-sub">Add, edit or delete products in the shared customer and admin product menu.</p></div><span className="report-count">{runtimeCatalog.length} products</span></div>
    <div className="report-form product-form"><input className="field-input" value={name} onChange={e => setName(e.target.value)} placeholder="Product name" /><select className="field-input" value={category} onChange={e => setCategory(e.target.value)}>{visibleCategories.map(value => <option key={value}>{value}</option>)}</select><button type="button" className="btn-submit report-add" onClick={() => void addProduct()} disabled={saving}><Plus size={17} /> {saving ? 'Saving...' : 'Add Product'}</button></div>
    {message && <p className="form-message" role="status">{message}</p>}
    <input className="report-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search products..." />
    <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Product Name</th><th>Category</th><th>Action</th></tr></thead><tbody>
      {matches.map(product => {
        const isEditing = editing?.original.name === product.name
        return <tr key={`${product.category}-${product.name}`}>
          <td data-label="Product Name">{isEditing && editing ? <input className="report-cell-input" autoFocus value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void saveEdit(); if (e.key === 'Escape') setEditing(null) }} /> : <strong>{product.name}</strong>}</td>
          <td data-label="Category">{isEditing && editing ? <select className="report-cell-input" value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value })}>{visibleCategories.map(value => <option key={value}>{value}</option>)}</select> : product.category}</td>
          <td data-label="Action"><span className="product-actions">{isEditing
            ? <><button type="button" className="ledger-edit-btn" disabled={saving} onClick={() => void saveEdit()}><Check size={14} /> Save</button><button type="button" className="btn-secondary" disabled={saving} onClick={() => setEditing(null)}>Cancel</button></>
            : <><button type="button" className="ledger-edit-btn" disabled={saving} onClick={() => setEditing({ original: product, name: product.name, category: product.category })}>Edit</button><button type="button" className="ledger-delete-btn" disabled={saving} onClick={() => setToDelete(product)}>Delete</button></>}</span></td>
        </tr>
      })}
    </tbody></table></div>
    {toDelete && createPortal(<div className="portal-embed purchase-portal"><div className="purchase-modal-backdrop" role="presentation" onClick={() => { if (!saving) setToDelete(null) }}>
      <div className="purchase-modal" role="alertdialog" aria-modal="true" aria-labelledby="product-delete-title" onClick={e => e.stopPropagation()}>
        <div className="purchase-modal-head"><h3 id="product-delete-title">Are you sure you want to delete?</h3></div>
        <p><strong>{toDelete.name}</strong> ({toDelete.category}) will be removed from the product list. Past orders keep their item names.</p>
        <div className="product-actions"><button type="button" className="btn-secondary" disabled={saving} onClick={() => setToDelete(null)}>Cancel</button><button type="button" className="ledger-delete-btn" disabled={saving} onClick={() => void confirmDelete()}>{saving ? 'Deleting…' : 'Yes, delete'}</button></div>
      </div>
    </div></div>, document.body)}
  </section>
}

// ─── Admin Page ───────────────────────────────────────────────────────────────
type AdminView = 'home' | 'orders' | 'newOrder' | 'add-customer' | 'reports' | 'customer-report' | 'purchase-report' | 'stock-report' | 'products' | 'users'
const ADMIN_VIEW_PERMS: Record<Exclude<AdminView, 'home' | 'users'>, Permission[]> = {
  newOrder: ['orders'], orders: ['orders'], reports: ['daily_report'], 'customer-report': ['customer_report'],
  'stock-report': ['stock_report', 'stock_transfer'], 'purchase-report': ['purchase_report'], products: ['products'], 'add-customer': ['add_customer'],
}

function AdminPage({
  language, setLanguage, onAuth, isAuthenticated, adminEmail, access,
}: {
  language: Language; setLanguage: (v: Language) => void
  onAuth: () => void; isAuthenticated: boolean; adminEmail: string; access: Access | null
}) {
  const t = copy[language]
  const isRtl = language === 'ur'
  const { toasts, add: addToast, dismiss } = useToasts()

  const [authorized, setAuthorized] = useState<boolean | null>(null)
  // Invoices and reports need jsPDF; fetch it in the background once the admin panel opens.
  useEffect(() => { if (isAuthenticated) preloadPdfLibs() }, [isAuthenticated])
  const [orders, setOrders] = useState<OrderRecord[]>([])
  const [selected, setSelected] = useState<OrderRecord | null>(null)
  const [pricedItems, setPricedItems] = useState<OrderItem[]>([])
  const [filter, changeFilter] = useState<'all' | 'pending' | 'completed' | 'urgent'>('pending')
  const [orderSearch, setOrderSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [orderPage, setOrderPage] = useState(0)
  const [orderCount, setOrderCount] = useState(0)
  const [orderCounts, setOrderCounts] = useState({ all: 0, pending: 0, urgent: 0, completed: 0 })
  const querySequence = useRef(0)
  const setFilter = (value: 'all' | 'pending' | 'completed' | 'urgent') => { changeFilter(value); setOrderPage(0) }
  const [adminTab, setAdminTab] = useState<'pending' | 'completed' | 'invoice'>('pending')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [balance, setBalance] = useState(0)
  const [deposit, setDeposit] = useState(0)
  const [lastPdf, setLastPdf] = useState<{ blob: Blob; name: string } | null>(null)
  const [printPayload, setPrintPayload] = useState<InvoicePayload | null>(null)
  const [deleteOrderId, setDeleteOrderId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [adminView, changeAdminView] = useUrlView<AdminView>(['home','orders','newOrder','add-customer','reports','customer-report','purchase-report','stock-report','products','users'], 'home')
  // Compare both sides in the same normalised shape (field order and extra fields differ after a save,
  // which used to leave "Unsaved changes" on and the PDF buttons disabled right after Save Invoice).
  // Invoice date being edited (saved with the invoice); a changed date also counts as an unsaved change.
  const [invoiceDate, setInvoiceDate] = useState('')
  const invoiceDateChanged = !!selected && !!invoiceDate && invoiceDate !== toDateTimeInput(selected.created_at)
  const invoiceDirty = !!selected && (invoiceDateChanged || JSON.stringify([safeItems(pricedItems), Number(balance) || 0, Number(deposit) || 0]) !== JSON.stringify([safeItems(selected.items), Number(selected.balance) || 0, Number(selected.deposit) || 0]))
  const setAdminView = changeAdminView
  useUnsavedChanges(adminView === 'orders' && invoiceDirty, 'Leave the invoice screen with unsaved changes? Your edits remain here while this panel stays open.')
  useEffect(() => { setLastPdf(null) }, [pricedItems, balance, deposit, invoiceDate, selected?.created_at])
  // Which admin views this user may open (the database enforces the same rules).
  // Daily, Stock, Customer and Purchase reports live in the POS / Admin System (/pos).
  const MOVED: AdminView[] = ['reports', 'stock-report', 'customer-report', 'purchase-report']
  const allowed = (view: AdminView) => view === 'home' || (view === 'users' ? !!access?.admin : !MOVED.includes(view) && ADMIN_VIEW_PERMS[view as Exclude<AdminView, 'home' | 'users'>].some(perm => can(access, perm)))
  // Permissions can change live (admin edits this user): leave the panel if nothing is left.
  useEffect(() => {
    if (!access) return
    if (adminEmail.toLowerCase() === 'ahwmb1965@gmail.com') return // may keep the portal open in its own tab
    if (adminEmail.toLowerCase() === 'ahmedyounus1978@gmail.com') return // the portal is his home
    if (!hasPortalAccess(access)) {
      if (hasPosAccess(access)) window.location.replace('/pos')
      else navigate('/login')
    }
  }, [access])
  const [, setCatalogVersion] = useState(0)
  const [editCustomerOrder, setEditCustomerOrder] = useState<OrderRecord | null>(null)
  const [editCustomerName, setEditCustomerName] = useState('')
  const [editCustomerPhone, setEditCustomerPhone] = useState('')
  const [editCustomerAddress, setEditCustomerAddress] = useState('')
  const [savingCustomer, setSavingCustomer] = useState(false)
  // Centralized, rounded calculation for all five financial fields.
  const financials = useMemo(() => calculateFinancials(sumLineTotals(pricedItems), balance, deposit), [pricedItems, balance, deposit])
  const grandTotal = financials.totalAmount
  const { totalAmount, totalBalance, remainingBalance } = financials

  useEffect(() => {
    if (!printPayload) return
    const timer = window.setTimeout(() => {
      printInvoiceHtml(buildInvoiceHtml(printPayload))
      setPrintPayload(null)
    }, 100)
    return () => window.clearTimeout(timer)
  }, [printPayload])

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    // The session is stored on the device and refreshed automatically: only a real
    // sign-out (no session) sends the user to the login page.
    const { data: session, error: sessionError } = await supabase.auth.getSession()
    if (!session.session) {
      // Phone just woke up / no signal yet: the token could not be refreshed. That is not
      // a logout. Try again shortly instead of showing the login page.
      if (sessionError) { window.setTimeout(() => void refresh(), 2500); return }
      setAuthorized(false); setLoading(false); navigate('/login'); return
    }
    setAuthorized(true)
    const currentAccess = await fetchAccess(supabase).catch(() => null) // null = network error: still try to load
    if (currentAccess && !can(currentAccess, 'orders')) { setOrders([]); setLoading(false); return }
    const sequence = ++querySequence.current
    const { data, error } = await searchOrders(supabase, { p_search: orderSearch.trim(), p_status: filter, p_from: dateFrom || null, p_to: dateTo || null, p_page: orderPage })
    if (sequence !== querySequence.current) return
    if (error) { addToast(error.message, 'error'); setLoading(false); return }
    setOrders((data.rows || []).map((row: OrderRecord) => ({ ...row, items: safeItems(row.items) })))
    setOrderCount(data.total); setOrderCounts(data.counts); setLoading(false)
  }, [orderSearch, filter, dateFrom, dateTo, orderPage])

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 250)
    const channel = supabase?.channel('orders-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => void refresh()).subscribe()
    return () => { clearTimeout(timer); querySequence.current++; if (channel) void supabase?.removeChannel(channel) }
  }, [refresh])

  const choose = (order: OrderRecord) => {
    if (invoiceDirty && !window.confirm('Discard unsaved invoice changes and open this order?')) return
    setSelected(order)
    setPricedItems(safeItems(order.items))
    setBalance(Number(order.balance) || 0)
    setDeposit(Number(order.deposit) || 0)
    setInvoiceDate(toDateTimeInput(order.created_at))
    setLastPdf(null)
  }

  /**
   * CRITICAL FIX: updateItem
   * When unit_price changes → recalculate total using calculateLineTotal
   * When quantity_value changes → recalculate total
   * When unit_type changes → recalculate total (rate stays the same)
   * When total is edited manually → allow override (no recalc)
   */
  const updateItem = (index: number, field: keyof OrderItem, value: string | number) => {
    setPricedItems(curr => curr.map((item, i) => {
      if (i !== index) return item
      const next = { ...item }

      if (field === 'name') {
        next.name = String(value)
      } else if (field === 'unit_type') {
        next.unit_type = value as UnitType
        next.quantity = quantityText(next.quantity_value, next.unit_type, 'en')
        // Recalculate with existing rate and new unit
        next.total = calculateAppLineTotal(next)
      } else if (field === 'quantity_value') {
        next.quantity_value = Number(value) || 0
        next.quantity = quantityText(next.quantity_value, next.unit_type, 'en')
        // Recalculate — this is the FIXED grams calculation
        next.total = calculateAppLineTotal(next)
      } else if (field === 'unit_price' || field === 'rate') {
        next.unit_price = Number(value) || 0
        next.rate = next.unit_price
        // Recalculate total — correct for all units
        next.total = calculateAppLineTotal(next)
      } else if (field === 'total') {
        // Manual override: allow editing total directly
        next.total = Number(value) || 0
      }

      return next
    }))
  }

  const addAdminItem = () =>
    setPricedItems(curr => [...curr, {
      sr: curr.length + 1, name: '', quantity: '',
      quantity_value: 1, unit_type: 'NONE', rate: 0, unit_price: 0, total: 0,
    }])

  const addQuickAdminItem = (name: string) => setPricedItems(curr => [...curr, {
    sr: curr.length + 1, name, quantity: '', quantity_value: 1, unit_type: 'NONE', rate: 0, unit_price: 0, total: 0,
  }])

  const removeAdminItem = (index: number) =>
    setPricedItems(curr =>
      curr.filter((_, i) => i !== index).map((item, i) => ({ ...item, sr: i + 1 }))
    )

  const confirmDeleteOrder = async () => {
    if (!deleteOrderId || !supabase) return
    setDeleting(true)
    try {
      const { data: removed, error } = await supabase.from('orders').delete().eq('id', deleteOrderId).select('id')
      if (error) throw error
      // RLS can block a delete without an error; only remove it from the screen if the row is really gone.
      if (!removed?.length) throw new Error('Order was not deleted: the database did not remove it (no permission, or it was already removed). Refresh and try again.')
      setOrders(curr => curr.filter(o => o.id !== deleteOrderId))
      if (selected?.id === deleteOrderId) {
        setSelected(null)
        setPricedItems([])
        setBalance(0)
        setDeposit(0)
      }
      addToast('Order deleted successfully.', 'success')
    } catch (err) {
      addToast(readableError(err) || 'Failed to delete order.', 'error')
    } finally {
      setDeleting(false)
      setDeleteOrderId(null)
    }
  }

  const openEditCustomer = (order: OrderRecord, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditCustomerOrder(order)
    setEditCustomerName(order.customer_name)
    setEditCustomerPhone(order.customer_phone)
    setEditCustomerAddress(order.customer_address)
  }

  const saveCustomerInfo = async () => {
    if (!editCustomerOrder || !supabase) return
    setSavingCustomer(true)
    try {
      if (!editCustomerName.trim()) throw new Error('Customer name cannot be empty.')
      // Only these three fields of this one order change. The version check (another tab edited
      // the same order) is used only when the order has a version number; without it the filter
      // would be "version = undefined", match nothing, and the edit would silently not save.
      const hasVersion = typeof editCustomerOrder.version === 'number'
      let query = supabase
        .from('orders')
        .update({
          customer_name: editCustomerName.trim(),
          customer_phone: editCustomerPhone.trim(),
          customer_address: editCustomerAddress.trim(),
        })
        .eq('id', editCustomerOrder.id)
      if (hasVersion) query = query.eq('version', editCustomerOrder.version)
      const { data: updatedOrder, error } = await query.select('*').maybeSingle()
      if (error) throw error
      if (!updatedOrder) throw new Error(hasVersion
        ? 'This order changed in another tab. Reload before editing customer details.'
        : 'The change was not saved (the order was not found or you do not have permission). Nothing was changed.')
      setOrders(curr => curr.map(o => o.id === editCustomerOrder.id ? updatedOrder : o))
      if (selected?.id === editCustomerOrder.id) setSelected(updatedOrder)
      addToast('✓ Customer info updated successfully!', 'success')
      setEditCustomerOrder(null)
    } catch (err) {
      addToast(readableError(err) || 'Failed to update customer info.', 'error')
    } finally {
      setSavingCustomer(false)
    }
  }

  const sharePdf = async () => {
    if (!selected || invoiceDirty) return
    let pdf = lastPdf
    if (!pdf) {
      setSaving(true)
      try {
        const items = safeItems(selected.items)
        const values = calculateFinancials(sumLineTotals(items), Number(selected.balance) || 0, Number(selected.deposit) || 0)
        const name = invoiceFilename(selected.customer_name)
        pdf = { blob: await drawInvoice(selected, items, values.totalAmount, values, name, false), name }
        setLastPdf(pdf)
      } catch (error) { addToast(readableError(error), 'error'); return }
      finally { setSaving(false) }
    }
    const file = new File([pdf.blob], pdf.name, { type: 'application/pdf' })
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ title: 'RashanMart Invoice', files: [file] })
      } catch (err) {
        if ((err as DOMException)?.name !== 'AbortError') addToast('PDF is ready. Tap Share PDF again to open sharing.', 'info')
      }
    } else {
      downloadPdf(pdf.blob, pdf.name)
      addToast('The PDF file is downloaded. Attach that file to WhatsApp; no dashboard link is shared.', 'info')
    }
  }

  const saveAndPrint = async (printAfter = false) => {
    if (!selected) return
    if (!supabase) { addToast(t.errors.setup, 'error'); return }
    // On phones the print page must open right at the tap (before the PDF is generated).
    const printTab = printAfter ? openPrintTab() : null
    setSaving(true)

    // Blank lines (no name, no quantity) are ignored; a line with a quantity but no name is reported.
    const items = pricedItems
      .filter(item => item.name.trim() || (item.quantity.trim() && (Number(item.quantity_value) || parseQuantity(item.quantity)) !== 0))
      .map((item, index) => {
        const quantityValue = Number(item.quantity_value) || parseQuantity(item.quantity)
        const rate = Number(item.unit_price ?? item.rate) || 0
        return {
          ...item,
          name: item.name.trim(),
          sr: index + 1,
          quantity: quantityText(quantityValue, item.unit_type, 'en'),
          quantity_value: quantityValue,
          unit_price: rate,
          rate,
          // Keep the line total as shown/typed (staff may override it for an adjustment).
          total: Number(item.total) || 0,
        }
      })
    const unnamed = items.findIndex(item => !item.name)
    if (!items.length || unnamed >= 0) {
      printTab?.close()
      setSaving(false)
      addToast(!items.length ? 'Add at least one item before saving the invoice.' : `Line ${unnamed + 1} has a quantity but no item name. Enter the name or clear the line.`, 'error')
      return
    }

    const finalFinancials = calculateFinancials(sumLineTotals(items), balance, deposit)
    const { totalAmount: finalTotalAmount, balance: finalBalance, totalBalance: finalTotalBalance, deposit: finalDeposit, remainingBalance: finalRemaining } = finalFinancials
    const nextOrder: OrderRecord = { ...selected, items, grand_total: finalTotalBalance, total_amount: finalTotalAmount, balance: finalBalance, total_balance: finalTotalBalance, deposit: finalDeposit, remaining_balance: finalRemaining, status: 'completed' }

    // Edited invoice date: checked before anything is saved.
    const newDate = invoiceDateChanged ? new Date(invoiceDate) : null
    if (newDate && Number.isNaN(newDate.getTime())) {
      printTab?.close()
      setSaving(false)
      addToast('Enter a valid invoice date (day, month, year and time).', 'error')
      return
    }

    try {
      // Items and (when edited) the invoice date are saved together; see lib/invoiceSave.
      const { order: savedOrder, dateError } = await saveInvoice(supabase, { id: selected.id, version: selected.version, items, balance: finalBalance, deposit: finalDeposit, date: newDate })
      if (typeof savedOrder.version === 'number') nextOrder.version = savedOrder.version
      if (dateError) {
        // Items and amounts are saved; only the date was not. Keep the edited date on screen so it can be saved again.
        setSelected(nextOrder)
        setPricedItems(items)
        setBalance(finalBalance)
        setDeposit(finalDeposit)
        setOrders(curr => curr.map(o => o.id === selected.id ? nextOrder : o))
        printTab?.close()
        addToast(`Invoice items are saved, but the new date is not. ${readableError(dateError)}`, 'error')
        return
      }
      if (newDate) {
        nextOrder.created_at = savedOrder.created_at
        setInvoiceDate(toDateTimeInput(savedOrder.created_at))
      }

      setSelected(nextOrder)
      setPricedItems(items)
      setBalance(finalBalance)
      setDeposit(finalDeposit)
      setOrders(curr => curr.map(o => o.id === selected.id ? nextOrder : o))

      if (!printAfter) { addToast(isRtl ? 'انوائس محفوظ ہو گئی۔' : 'Invoice saved.', 'success'); return }
      try {
        const pdfName = invoiceFilename(selected.customer_name)
        const blob = await drawInvoice(nextOrder, items, finalTotalAmount, {
          totalAmount: finalTotalAmount,
          balance: finalBalance,
          totalBalance: finalTotalBalance,
          deposit: finalDeposit,
          remainingBalance: finalRemaining,
        }, pdfName)
        setLastPdf({ blob, name: pdfName })
        // Keep the existing native print workflow, but only after a successful
        // PDF export. No fallback-warning toast is shown.
        printInvoiceHtml(buildInvoiceHtml({
          order: nextOrder,
          items,
          financials: { totalAmount: finalTotalAmount, balance: finalBalance, totalBalance: finalTotalBalance, deposit: finalDeposit, remainingBalance: finalRemaining },
        }), printTab)
        addToast('Invoice saved and PDF downloaded successfully.', 'success')
      } catch (invoiceErr) {
        printTab?.close()
        addToast('The invoice could not be exported. Please try again.', 'error')
      }
    } catch (err) {
      const msg = readableError(err)
      addToast(msg || t.errors.save, 'error')
    } finally {
      setSaving(false)
    }
  }

  const printSaved = async () => {
    if (!selected || invoiceDirty) return
    const items = safeItems(selected.items)
    const values = calculateFinancials(sumLineTotals(items), Number(selected.balance) || 0, Number(selected.deposit) || 0)
    const tab = openPrintTab(); setSaving(true)
    try {
      const filename = invoiceFilename(selected.customer_name)
      const blob = await drawInvoice(selected, items, values.totalAmount, values, filename)
      setLastPdf({ blob, name: filename })
      printInvoiceHtml(buildInvoiceHtml({ order: selected, items, financials: values }), tab)
    } catch (e) { tab?.close(); addToast(readableError(e), 'error') }
    finally { setSaving(false) }
  }

  const orderSummary = orderCounts
  const shownOrders = orders

  if (authorized === null || loading) {
    return (
      <main className="app-shell">
        <div className="loading-screen">
          <RefreshCw className="spin" size={30} />
          <p>{t.refresh}…</p>
          <div style={{ display: 'grid', gap: 8, marginTop: 20, width: 300 }}>
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="skeleton--h40" />)}
          </div>
        </div>
      </main>
    )
  }

  if (!authorized) return null

  if (adminView === 'home') {
    const tiles: { view: AdminView; label: string; primary?: boolean }[] = [
      { view: 'newOrder', label: isRtl ? 'نیا آرڈر' : 'New Order', primary: true },
      { view: 'orders', label: isRtl ? 'آرڈرز دیکھیں' : 'View Order' },
      { view: 'products', label: isRtl ? 'مصنوعات شامل کریں' : 'Add Products' },
      { view: 'add-customer', label: isRtl ? 'گاہک شامل کریں' : 'Add Customer' },
    ]
    // Stock, customers, catalog and users live in the POS / Admin System (/pos).
    return <main className={`app-shell admin-shell ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}><PortalHeader language={language} setLanguage={setLanguage} onAdmin={onAuth} isAuthenticated={isAuthenticated} adminEmail={adminEmail} />{can(access, 'orders') && <PushBanner language={language} adminEmail={adminEmail} onToast={addToast} />}<ToastContainer toasts={toasts} dismiss={dismiss} /><div className="admin-wrap"><section className="admin-home-screen"><p className="admin-eyebrow">RashanMart</p><h1 className="admin-heading">{t.adminTitle}</h1>
      {access && !access.admin && access.name && <p className="panel-sub">{isRtl ? 'خوش آمدید' : 'Welcome'}, {access.name}</p>}
      {tiles.filter(tile => allowed(tile.view)).map(tile => <a key={tile.view} href={`/admin?view=${tile.view}`} className={`admin-home-btn${tile.primary ? ' admin-home-btn--primary' : ''}`} onClick={e => { if (!plainClick(e)) return; e.preventDefault(); setAdminView(tile.view) }}>{tile.label}</a>)}
      {access?.admin && <><a href="/admin?view=users" className="admin-home-btn admin-home-btn--users" onClick={e => { if (!plainClick(e)) return; e.preventDefault(); setAdminView('users') }}>{isRtl ? 'صارفین' : 'Users'}</a>

      <p className="admin-backup-note">{isRtl ? 'بڑی تبدیلیوں سے پہلے تصدیق شدہ بیک اپ محفوظ رکھیں۔' : 'Keep a verified backup before making major changes.'}</p>
</>}
      {['ahmedyounus1978@gmail.com', 'ahwmb1965@gmail.com'].includes(adminEmail.toLowerCase()) && <a href="/pos" className="admin-home-btn admin-home-btn--primary" onClick={e => { if (!plainClick(e)) return; e.preventDefault(); openPosFromPortal() }}>{isRtl ? 'POS پر جائیں' : 'Go to POS'}</a>}

    </section></div></main>
  }

  // Route guard: a view this user was not given shows "Access denied" (nothing loads).
  if (!allowed(adminView)) return <main className={`app-shell admin-shell ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}><PortalHeader language={language} setLanguage={setLanguage} onAdmin={onAuth} isAuthenticated={isAuthenticated} adminEmail={adminEmail} /><div className="admin-wrap"><AccessDenied onBack={() => setAdminView('home')} /></div></main>

  return (
    <main className={`app-shell admin-shell ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <PortalHeader language={language} setLanguage={setLanguage} onAdmin={onAuth} isAuthenticated={isAuthenticated} adminEmail={adminEmail} />
      {can(access, 'orders') && <PushBanner language={language} adminEmail={adminEmail} onToast={addToast} />}
      <ToastContainer toasts={toasts} dismiss={dismiss} />

      <div className="admin-wrap">
        <button type="button" className="admin-back-btn" onClick={() => setAdminView('home')}>← {isRtl ? 'واپس' : 'Back'}</button>

        {/* Topbar */}
        <div className="admin-topbar">
          <div>
            <p className="admin-eyebrow">RashanMart</p>
            <h2 className="admin-heading">{t.adminTitle}</h2>
          </div>
          <div className="admin-top-actions">
            {adminView === 'orders' && <button type="button" className="btn-secondary" onClick={() => void refresh()}><RefreshCw size={16} /> {t.refresh}</button>}
          </div>
        </div>

        {/* Orders, Daily Reports, and Create Order views */}
        {adminView === 'add-customer'
          ? <AdminAddCustomer language={language} />
          : adminView === 'users'
          ? <UsersAdmin />
          : adminView === 'products'
          ? <AdminProducts onChanged={() => setCatalogVersion(value => value + 1)} />
          : adminView === 'reports'
          ? <DailyReports language={language} onBack={() => setAdminView('home')} />
          : adminView === 'purchase-report'
          ? <PurchaseSection />
          : adminView === 'newOrder'
          ? <AdminCreateOrder language={language} onSuccess={() => { setAdminView('orders'); void refresh() }} onBack={() => setAdminView('orders')} />
          : <div className={`admin-grid ${selected ? 'has-open-order' : ''}`}>
          {/* Orders list */}
          <section className="panel orders-panel">
            <div className="panel-head">
              <div>
                <h3 className="panel-title">{t.orders}</h3>
                <p className="panel-sub">{orderCount} {t.orders}</p>
              </div>
              <div className="filter-tabs">
                {(['pending', 'completed', 'all'] as const).map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`filter-tab ${filter === v ? 'filter-tab--active' : ''}`}
                    onClick={() => setFilter(v)}
                  >
                    {t[v]}
                    <span className="filter-count">
                      {orderCounts[v]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="order-search-bar"><label className="field"><span className="field-label">{isRtl ? 'آرڈر تلاش کریں' : 'Customer, phone or order reference'}</span><input className="field-input" value={orderSearch} onChange={e => { setOrderSearch(e.target.value); setOrderPage(0) }} placeholder={isRtl ? 'تلاش کریں…' : 'Search orders…'} /></label><label className="field"><span className="field-label">{isRtl ? 'تاریخ سے' : 'From'}</span><input className="field-input" type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setOrderPage(0) }} /></label><label className="field"><span className="field-label">{isRtl ? 'تاریخ تک' : 'To'}</span><input className="field-input" type="date" min={dateFrom} value={dateTo} onChange={e => { setDateTo(e.target.value); setOrderPage(0) }} /></label></div>
            {orderCount > 25 && <div className="pagination"><button className="btn-secondary" disabled={!orderPage} onClick={() => setOrderPage(p=>p-1)}>{isRtl ? 'پچھلا' : 'Previous'}</button><span>{orderPage*25+ (orders.length ? 1 : 0)}–{orderPage*25+orders.length} / {orderCount}</span><button className="btn-secondary" disabled={(orderPage+1)*25>=orderCount} onClick={() => setOrderPage(p=>p+1)}>{isRtl ? 'اگلا' : 'Next'}</button></div>}

            {loading ? (
              <div>{Array.from({ length: 5 }).map((_, index) => <div key={index} className="skeleton" style={{ height: 72, marginBottom: 8, borderRadius: 10 }} />)}</div>
            ) : shownOrders.length === 0 ? (
              <div className="empty-state">
                <ReceiptText size={36} />
                <p>{t.noOrders}</p>
              </div>
            ) : (
              <div className="order-list">
                {shownOrders.map(order => (
                  <div
                    key={order.id}
                    className={`order-card-wrap ${selected?.id === order.id ? 'order-card-wrap--selected' : ''}`}
                  >
                    <button
                      type="button"
                      className={`order-card ${selected?.id === order.id ? 'order-card--selected' : ''}`}
                      onClick={() => choose(order)}
                    >
                      <div className="order-card-top">
                        <span className="order-ref">{orderLabel(order)}</span>
                        {(() => { const badge = getOrderBadge(order); return <span className={`order-badge order-badge--${badge.color}`}>{badge.emoji} {language === 'ur' ? badge.labelUr : badge.label}</span> })()}
                      </div>
                      <strong className="order-name">{order.customer_name}</strong>
                      <div className="order-meta">
                        <span>{safeItems(order.items).length} {t.itemCount}</span>
                        <span className="dot">·</span>
                        <span>{formatDate(order.created_at)}</span>
                      </div>
                      {order.grand_total > 0 && (
                        <span className="order-total">{formatMoney(order.grand_total)}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="order-card-edit-customer"
                      title="Edit customer info"
                      onClick={e => openEditCustomer(order, e)}
                      aria-label={`Edit customer info for order ${orderLabel(order)}`}
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      className="order-card-delete"
                      title="Delete order"
                      onClick={e => { e.stopPropagation(); setDeleteOrderId(order.id) }}
                      aria-label={`Delete order ${orderLabel(order)}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Delete confirmation modal */}
            {deleteOrderId && (
              <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="del-title">
                <div className="modal-box">
                  <div className="modal-icon"><Trash2 size={28} /></div>
                  <h3 className="modal-title" id="del-title">Delete Order?</h3>
                  <p className="modal-body">
                    This will permanently remove the order and all its data from the database.
                    This action <strong>cannot be undone</strong>.
                  </p>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn modal-btn--cancel"
                      onClick={() => setDeleteOrderId(null)}
                      disabled={deleting}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="modal-btn modal-btn--danger"
                      onClick={() => void confirmDeleteOrder()}
                      disabled={deleting}
                    >
                      {deleting ? <RefreshCw size={14} className="spin" /> : <Trash2 size={14} />}
                      {deleting ? 'Deleting…' : 'Yes, Delete'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Edit Customer Info Modal */}
          {editCustomerOrder && (
            <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="edit-customer-title">
              <div className="modal-box">
                <div className="modal-icon"><UserRound size={28} /></div>
                <h3 className="modal-title" id="edit-customer-title">Edit Customer Info</h3>
                <p className="modal-body" style={{ marginBottom: 16 }}>
                  <strong>Order {orderLabel(editCustomerOrder)}</strong> — Fix typos in customer details below.
                </p>
                <label className="field" style={{ marginBottom: 10, display: 'block', textAlign: 'left' }}>
                  <span className="field-label">Customer Name</span>
                  <input
                    className="field-input"
                    value={editCustomerName}
                    onChange={e => setEditCustomerName(e.target.value)}
                    placeholder="Customer name"
                  />
                </label>
                <label className="field" style={{ marginBottom: 10, display: 'block', textAlign: 'left' }}>
                  <span className="field-label">Phone Number</span>
                  <input
                    className="field-input"
                    value={editCustomerPhone}
                    onChange={e => setEditCustomerPhone(e.target.value)}
                    placeholder="Phone number"
                    dir="ltr"
                  />
                </label>
                <label className="field" style={{ marginBottom: 16, display: 'block', textAlign: 'left' }}>
                  <span className="field-label">Address</span>
                  <textarea
                    className="field-textarea"
                    value={editCustomerAddress}
                    onChange={e => setEditCustomerAddress(e.target.value)}
                    placeholder="Delivery address"
                    rows={3}
                  />
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="modal-btn modal-btn--cancel"
                    onClick={() => setEditCustomerOrder(null)}
                    disabled={savingCustomer}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="modal-btn modal-btn--confirm"
                    onClick={() => void saveCustomerInfo()}
                    disabled={savingCustomer || !editCustomerName.trim()}
                  >
                    {savingCustomer ? <RefreshCw size={14} className="spin" /> : <Check size={14} />}
                    {savingCustomer ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Editor panel */}
          <section className="panel editor-panel">
            <button type="button" className="mobile-orders-back btn-secondary" onClick={() => { if (!invoiceDirty || window.confirm('Discard unsaved invoice changes?')) setSelected(null) }}>← {isRtl ? 'آرڈرز پر واپس' : 'Back to orders'}</button>
            {!selected ? (
              <div className="empty-state editor-empty">
                <PackageCheck size={48} />
                <p>{t.select}</p>
              </div>
            ) : (
              <>
                {/* Order header */}
                <div className="editor-head">
                  <div className="editor-head-info">
                    <p className="admin-eyebrow">Order {orderLabel(selected)}</p>
                    <h3 className="editor-customer">{selected.customer_name}</h3>
                    <div className="editor-contact">
                      <span><Phone size={13} /> {selected.customer_phone}</span>
                    </div>
                    <p className="editor-address"><MapPin size={13} /> {selected.customer_address}</p>
                    {selected.notes && <div className="notice-card"><strong>{t.notes}</strong><p>{selected.notes}</p></div>}
                    {selected.location_link && (
                      <div className="editor-location">
                        <a href={selected.location_link} target="_blank" rel="noreferrer">
                          <MapPin size={14} /> {t.openLocation}
                        </a>
                      </div>
                    )}
                  </div>
                  <div className="editor-head-meta">
                    <span className={`status-badge status-badge--${selected.status}`}>
                      {selected.status === 'pending' ? t.pending : t.completed}
                    </span>
                    <span className="editor-date">{formatDate(selected.created_at)}</span>
                    <label className="editor-date-edit">
                      <span>{isRtl ? 'انوائس کی تاریخ' : 'Invoice date'}</span>
                      <input type="datetime-local" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} aria-label="Invoice date and time" />
                      {invoiceDateChanged && <small>{isRtl ? 'محفوظ کرنے پر تبدیل ہو گی' : 'Changes when you save the invoice'}</small>}
                    </label>
                  </div>
                </div>

                {/* Pricing section */}
                <div className="price-section">
                  <div className="price-section-head">
                    <div>
                      <h3 className="panel-title">{t.price}</h3>
                      <p className="panel-sub">{t.priceSub}</p>
                    </div>
                    <div className="grand-total-display">
                      <span className="grand-label">{t.grand}</span>
                      <strong className="grand-value">{formatMoney(grandTotal)}</strong>
                    </div>
                  </div>

                  <div className="pricing-wrap">
                    <table className="pricing-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>{t.item}</th>
                          <th>{t.quantity}</th>
                          <th>{t.unit}</th>
                          <th>{t.unitPrice}</th>
                          <th>{t.lineTotal}</th>
                          <th><span className="sr-only">{t.remove}</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {pricedItems.map((item, index) => (
                          <tr key={`${item.sr}-${index}`}>
                            <td className="td-sr">{index + 1}</td>
                            <td className="td-name">
                              <div className="pricing-name-wrap">
                                <textarea
                                  className="pricing-input pricing-input--name"
                                  data-item-name
                                  onKeyDown={e => insertTextareaLineBreak(e, value => updateItem(index, 'name', value))}
                                  onInput={autoExpandTextarea}
                                  value={item.name}
                                  rows={Math.max(1, (item.name.match(/\n/g) || []).length + 1)}
                                  onChange={e => updateItem(index, 'name', e.target.value)}
                                  aria-label={`${t.item} ${index + 1}`}
                                  placeholder="e.g. Rice, Sugar"
                                />
                              </div>
                            </td>
                            <td>
                              <input
                                className="pricing-input pricing-input--num"
                                onKeyDown={e => advanceItemRow(e, addAdminItem)}
                                type="number"
                                min="0"
                                step="0.001"
                                value={item.quantity_value || ''}
                                onChange={e => updateItem(index, 'quantity_value', e.target.value)}
                                aria-label={`${t.quantity} ${index + 1}`}
                                placeholder="Quantity"
                              />
                            </td>
                            <td>
                              <div className="select-wrap">
                                  <select
                                  className="pricing-select"
                                  onKeyDown={e => advanceItemRow(e, addAdminItem)}
                                  value={item.unit_type}
                                  onChange={e => updateItem(index, 'unit_type', e.target.value as UnitType)}
                                  aria-label={`${t.unit} ${index + 1}`}
                                >
                                  {UNIT_OPTIONS.map(o => (
                                    <option key={o.value} value={o.value}>{o.en}</option>
                                  ))}
                                </select>
                                <ChevronDown size={13} className="select-icon" />
                              </div>
                            </td>
                            <td>
                              <input
                                className="pricing-input pricing-input--num"
                                onKeyDown={e => advanceItemRow(e, addAdminItem)}
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.unit_price || ''}
                                onChange={e => updateItem(index, 'unit_price', e.target.value)}
                                aria-label={`${t.unitPrice} ${index + 1}`}
                                placeholder="Rs"
                              />
                            </td>
                            <td>
                              <input
                                className="pricing-input pricing-input--num pricing-input--total"
                                onKeyDown={e => advanceItemRow(e, addAdminItem)}
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.total || ''}
                                onChange={e => updateItem(index, 'total', e.target.value)}
                                aria-label={`${t.lineTotal} ${index + 1}`}
                                title={t.editTotal}
                                placeholder="Total"
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-del"
                                onClick={() => removeAdminItem(index)}
                                aria-label={`${t.remove} ${index + 1}`}
                              >
                                <Trash2 size={16} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="pricing-actions">
                    <button type="button" className="btn-add-item" onClick={addAdminItem}>
                      <Plus size={16} /> {t.addAdmin}
                    </button>
                    <button type="button" className="btn-add-item btn-quick-item" onClick={() => addQuickAdminItem('Rent')}><Plus size={16} /> Rent</button>
                    <button type="button" className="btn-add-item btn-quick-item" onClick={() => addQuickAdminItem('Tulai')}><Plus size={16} /> Tulai</button>
                    <p className="pricing-note"><Info size={14} /> {t.editTotal}</p>
                  </div>

                  <div className="financial-grid financial-grid--five" aria-label="Invoice financial calculator">
                    <label className="financial-field financial-field--readonly">
                      <span>Total amount</span><output>{formatMoney(totalAmount)}</output>
                    </label>
                    <label className="financial-field">
                      <span>Balance</span><input type="number" min="0" step="0.01" value={balance || ''} onChange={e => setBalance(Number(e.target.value) || 0)} />
                    </label>
                    <label className="financial-field financial-field--readonly">
                      <span>Total balance</span><output>{formatMoney(totalBalance)}</output>
                    </label>
                    <label className="financial-field">
                      <span>Deposit</span><input type="number" min="0" step="0.01" value={deposit || ''} onChange={e => setDeposit(Number(e.target.value) || 0)} />
                    </label>
                    <label className="financial-field financial-field--readonly">
                      <span>Remaining balance</span><output>{formatMoney(remainingBalance)}</output>
                    </label>
                  </div>

                  <button
                    className="btn-print"
                    type="button"
                    onClick={() => void saveAndPrint()}
                    disabled={saving}
                  >
                    {saving
                      ? <><RefreshCw size={20} className="spin" /> {t.saving}</>
                      : <><Check size={20} /> {isRtl ? 'انوائس محفوظ کریں' : 'Save invoice'}</>
                    }
                  </button>
                  <p role="status" className="save-status">{invoiceDirty ? (isRtl ? 'تبدیلیاں ابھی محفوظ نہیں ہوئیں' : 'Unsaved changes') : (isRtl ? 'محفوظ شدہ انوائس' : 'Saved invoice')}</p>
                  <button className="btn-secondary" type="button" disabled={saving || invoiceDirty} onClick={() => void printSaved()}>{isRtl ? 'پرنٹ / PDF' : 'Print / download PDF'}</button>
                  {(
                    <button className="btn-share-pdf" type="button" disabled={saving || invoiceDirty} onClick={() => void sharePdf()}>
                      <Send size={18} /> {t.sharePdf}
                    </button>
                  )}
                  {/* Free WhatsApp links to the customer (open the shop's WhatsApp with the message ready; press Send). */}
                  {(() => {
                    const ref = orderLabel(selected)
                    const NL = String.fromCharCode(10)
                    const lines = pricedItems.filter(i => i.name.trim()).map((i, n) => `${n + 1}. ${i.name.trim()} - ${pdfQuantityText(Number(i.quantity_value) || 0, i.unit_type)}${Number(i.total) ? ` - Rs. ${invoiceNumber(Number(i.total))}` : ''}`)
                    // Plain text only (no emoji or special dashes) so every phone shows it cleanly.
                    const received = customerWhatsApp(selected.customer_phone, [
                      `Assalam o Alaikum ${selected.customer_name.trim()},`,
                      '',
                      `Your order ${ref} has been submitted to RashanMart.`,
                      'We will contact you soon to confirm prices and delivery.',
                      '',
                      'Thank you for ordering.',
                      'RashanMart - WhatsApp / Call: 0321 9229419',
                    ].join(NL))
                    const confirm = customerWhatsApp(selected.customer_phone, [
                      `Assalam o Alaikum ${selected.customer_name.trim()},`,
                      '',
                      `Order: ${ref}`,
                      `Name: ${selected.customer_name.trim()}`,
                      `Phone: ${selected.customer_phone}`,
                      ...(selected.customer_address?.trim() ? [`Address: ${selected.customer_address.trim()}`] : []),
                      '',
                      'Items:',
                      ...lines,
                      '',
                      `Total amount: Rs. ${invoiceNumber(financials.totalAmount)}`,
                      ...(financials.balance ? [`Previous balance: Rs. ${invoiceNumber(financials.balance)}`] : []),
                      ...(financials.deposit ? [`Deposit: Rs. ${invoiceNumber(financials.deposit)}`] : []),
                      ...(financials.balance || financials.deposit ? [`Amount to pay: Rs. ${invoiceNumber(financials.remainingBalance)}`] : []),
                      '',
                      '1) Is your order confirmed? Please reply:',
                      'CONFIRMED - please send my order',
                      'NOT CONFIRMED - please cancel my order',
                      '',
                      '2) Payment method? Please reply one:',
                      'Cash on Delivery',
                      'Online payment (bank transfer / Easypaisa / JazzCash)',
                      '',
                      '3) Please share your LIVE LOCATION in this chat',
                      '(tap the attach / + button, then Location, then Share live location) so we can deliver to the right place.',
                      '',
                      'RashanMart - WhatsApp / Call: 0321 9229419',
                    ].join(NL))
                    if (!received) return <p className="form-message">No valid mobile number on this order, so WhatsApp messages can't be sent. Fix it with Edit Customer Info.</p>
                    return <div className="order-wa-actions">
                      <a className="btn-secondary order-wa-btn" href={received} target="_blank" rel="noopener noreferrer">WhatsApp: order received</a>
                      <a className={`btn-submit order-wa-btn${invoiceDirty ? ' is-disabled' : ''}`} href={invoiceDirty ? undefined : confirm} target="_blank" rel="noopener noreferrer" aria-disabled={invoiceDirty} title={invoiceDirty ? 'Save the invoice first' : undefined}>WhatsApp: confirm order (amount + items)</a>
                      {invoiceDirty && <small className="panel-sub">Save the invoice first, so the customer gets the final amount.</small>}
                    </div>
                  })()}
                </div>
              </>
            )}
          </section>
        </div>}
      </div>
    </main>
  )
}

// ─── Admin Create Order ───────────────────────────────────────────────────────
type AdminOrderRow = { id: string; itemName: string; quantityValue: string; unitType: UnitType; rate: string }
const createAdminRow = (): AdminOrderRow => ({ id: crypto.randomUUID(), itemName: '', quantityValue: '', unitType: 'NONE', rate: '' })

function AdminCreateOrder({
  language, onSuccess, onBack,
}: {
  language: Language; onSuccess: () => void; onBack: () => void
}) {
  const isRtl = language === 'ur'
  const { toasts, add: addToast, dismiss } = useToasts()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [notes, setNotes] = useState('')
  const [rows, setRows] = useState<AdminOrderRow[]>(() => Array.from({ length: 5 }, createAdminRow))
  const submitting = useRef(false)
  const orderAttempt = useRef<{ fingerprint: string; reference: string } | null>(null)
  const [suggestionRowId, setSuggestionRowId] = useState<string | null>(null)
  const [errors, setErrors] = useState<FormErrors>({})
  const [saving, setSaving] = useState(false)
  const customerMatches = useMemo(() => {
    const query = name.trim().toLowerCase()
    if (!query) return []
    let saved = SAVED_CUSTOMERS
    try { saved = [...saved, ...(JSON.parse(localStorage.getItem('ahwmb-saved-customers') || '[]') as typeof SAVED_CUSTOMERS)] } catch { /* storage unavailable */ }
    return saved.filter((customer, index, all) => all.findIndex(item => item.name.toLowerCase() === customer.name.toLowerCase()) === index).filter(customer => customer.name.toLowerCase().includes(query)).slice(0, 8)
  }, [name])

  const updateRow = (id: string, field: keyof Omit<AdminOrderRow, 'id'>, value: string) => {
    setRows(curr => {
      const next = curr.map(r => r.id === id ? { ...r, [field]: value } as AdminOrderRow : r)
      if (curr[curr.length - 1]?.id === id && value.trim()) next.push(createAdminRow())
      return next
    })
    setErrors(curr => ({ ...curr, items: undefined }))
  }

  // Blank rows (no item name and no quantity, whatever unit/rate they show) are ignored on submit.
  const filledRows = rows.filter(r => r.itemName.trim() || (r.quantityValue.trim() && Number(r.quantityValue) !== 0))

  const grandTotal = useMemo(() =>
    sumLineTotals(filledRows.map(r => {
      const qv = Number(r.quantityValue) || 0
      const rv = Number(r.rate) || 0
      return { quantity_value: qv, unit_type: r.unitType, unit_price: rv, rate: rv, total: calculateAppLineTotal({ quantity_value: qv, unit_type: r.unitType, unit_price: rv, rate: rv }) }
    }))
  , [filledRows])

  const submit = async () => {
    const next: FormErrors = {}
    if (filledRows.length === 0 || filledRows.some(r => !r.itemName.trim() || !r.quantityValue.trim()))
      next.items = 'Fill in item name and quantity for every row you use.'
    if (filledRows.some(r => !Number.isFinite(Number(r.quantityValue)) || (r.unitType !== 'NONE' && Number(r.quantityValue) <= 0) || Number(r.quantityValue) < 0 || !Number.isFinite(Number(r.rate)) || Number(r.rate) < 0)) next.items = 'Use positive quantities and valid nonnegative rates.'
    if (!name.trim()) next.name = 'Enter a customer name.'
    setErrors(next)
    if (Object.keys(next).length) return
    if (!supabase) { addToast('Supabase not configured.', 'error'); return }

    if (submitting.current) return
    submitting.current = true; setSaving(true)
    const fingerprint = JSON.stringify([name, phone, address, notes, filledRows])
    if (orderAttempt.current?.fingerprint !== fingerprint) orderAttempt.current = { fingerprint, reference: createOrderRef() }
    const orderRef = orderAttempt.current.reference
    const items: OrderItem[] = filledRows.map((row, index) => {
      const quantityValue = Number(row.quantityValue) || 0
      const unitPrice = Number(row.rate) || 0
      const total = calculateAppLineTotal({ quantity_value: quantityValue, unit_type: row.unitType, unit_price: unitPrice, rate: unitPrice })
      return {
        sr: index + 1,
        name: row.itemName.trim(),
        quantity: quantityText(quantityValue, row.unitType, 'en'),
        quantity_value: quantityValue,
        unit_type: row.unitType,
        rate: unitPrice,
        unit_price: unitPrice,
        total,
      }
    })

    const phoneNorm = phone.trim() ? normalizePhone(phone) : '0000000000'
    const addressVal = address.trim()

    try {
      const newOrderId = await saveStaffOrder(supabase, {
        p_order_ref: orderRef,
        p_customer_name: name.trim(),
        p_customer_phone: phoneNorm,
        p_customer_address: addressVal,
        p_notes: notes.trim(),
        p_location_link: null,
        p_items: items,
      })

      const { data: created } = await supabase.from('orders').select('order_no').eq('id', newOrderId).maybeSingle()
      addToast(`✓ Order ${created?.order_no ? `#${created.order_no}` : orderRef} created successfully!`, 'success')
      setTimeout(() => onSuccess(), 700)
    } catch (err) {
      addToast(readableError(err) || 'Failed to create order.', 'error')
    } finally {
      submitting.current = false; setSaving(false)
    }
  }

  return (
    <section className={`daily-report-page panel ${isRtl ? 'rtl-mode' : 'ltr-mode'}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <ToastContainer toasts={toasts} dismiss={dismiss} />

      <div className="daily-report-head">
        <div>
          <p className="admin-eyebrow">RashanMart</p>
          <h2 className="admin-heading">{isRtl ? 'نیا آرڈر بنائیں' : 'Create Order'}</h2>
          <p className="panel-sub">{isRtl ? 'نیا آرڈر براہ راست ریٹ کے ساتھ بنائیں۔' : 'Create a new order with item rates. It will appear in the Orders dashboard immediately.'}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={onBack}>
          <ReceiptText size={16} /> {isRtl ? 'آرڈرز' : 'Orders'}
        </button>
      </div>

      {/* Customer details */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-icon card-icon--green"><UserRound size={20} /></span>
          <div>
            <h2 className="card-title">{isRtl ? 'گاہک کی معلومات' : 'Customer Details'}</h2>
            <p className="card-sub">{isRtl ? 'نام، موبائل اور ترسیل کا پتہ' : 'Name, mobile, and delivery address'}</p>
          </div>
        </div>
        <div className="field-group">
          <label className={`field customer-autocomplete ${errors.name ? 'field--error' : ''}`}>
            <span className="field-label">{isRtl ? 'گاہک کا نام' : 'Customer Name'}</span>
            <div className="field-input-wrap">
              <UserRound size={18} className="field-icon" />
              <input className="field-input" value={name} onChange={e => setName(e.target.value)} placeholder={isRtl ? 'گاہک کا پورا نام' : 'Customer full name'} autoComplete="off" />
            </div>
            {customerMatches.length > 0 && <div className="customer-suggestions">{customerMatches.map(customer => <button type="button" key={customer.name} onMouseDown={e => e.preventDefault()} onClick={() => { setName(customer.name); setAddress(customer.address) }}><strong>{customer.name}</strong><small>{customer.address}</small></button>)}</div>}
            {errors.name && <small className="field-error-msg">{errors.name}</small>}
          </label>
          <label className="field">
            <span className="field-label">{isRtl ? 'موبائل نمبر' : 'Phone Number'}</span>
            <div className="field-input-wrap">
              <Phone size={18} className="field-icon field-icon--start" />
              <input className="field-input field-input--ltr" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} placeholder="0300-1234567" type="tel" inputMode="tel" />
            </div>
          </label>
          <label className={`field ${errors.address ? 'field--error' : ''}`}>
            <span className="field-label">{isRtl ? 'ترسیل کا پتہ' : 'Delivery Address'}</span>
            <div className="field-input-wrap">
              <MapPin size={18} className="field-icon" />
              <textarea className="field-textarea" value={address} onChange={e => setAddress(e.target.value)} placeholder={isRtl ? 'گھر کا مکمل پتہ' : 'Full delivery address'} rows={3} />
            </div>
            {errors.address && <small className="field-error-msg">{errors.address}</small>}
          </label>
          <label className="field">
            <span className="field-label">{isRtl ? 'اضافی نوٹس' : 'Additional Notes'}</span>
            <textarea className="field-textarea" value={notes} onChange={e => setNotes(e.target.value)} placeholder={isRtl ? 'اضافی ہدایات…' : 'Extra delivery instructions or special requests…'} rows={2} />
          </label>
        </div>
      </div>

      {/* Items with rates */}
      <div className="card items-card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-icon card-icon--gold"><ReceiptText size={20} /></span>
          <div>
            <h2 className="card-title">{isRtl ? 'آرڈر کی فہرست' : 'Order Items'}</h2>
            <p className="card-sub">{isRtl ? 'سامان، مقدار، اکائی اور ریٹ درج کریں۔' : 'Enter item, quantity, unit, and rate for each item.'}</p>
          </div>
        </div>
        {errors.items && (
          <div className="inline-error" role="alert" style={{ marginBottom: 8 }}>
            <AlertCircle size={17} /> {errors.items}
          </div>
        )}
        <div className="table-wrap">
          <table className="order-table admin-create-table">
            <thead>
              <tr>
                <th className="col-sr">#</th>
                <th className="col-item">{isRtl ? 'سامان' : 'Item Name'}</th>
                <th className="col-qty">{isRtl ? 'مقدار' : 'Qty'}</th>
                <th className="col-unit">{isRtl ? 'اکائی' : 'Unit'}</th>
                <th className="col-rate">{isRtl ? 'ریٹ' : 'Rate'}</th>
                <th className="col-total">{isRtl ? 'کل' : 'Total'}</th>
                <th className="col-del"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const qv = Number(row.quantityValue) || 0
                const rv = Number(row.rate) || 0
                const lineTotal = qv && rv ? calculateAppLineTotal({ quantity_value: qv, unit_type: row.unitType, unit_price: rv, rate: rv }) : 0
                return (
                  <tr key={row.id}>
                    <td className="col-sr td-sr">{index + 1}</td>
                    <td>
                      <div className="item-typeahead">
                        <input
                          className="cell-input"
                          data-item-name
                          onFocus={() => setSuggestionRowId(row.id)}
                          onBlur={() => window.setTimeout(() => setSuggestionRowId(null), 150)}
                          value={row.itemName}
                          onChange={e => updateRow(row.id, 'itemName', e.target.value)}
                          placeholder={isRtl ? 'مثلاً چاول، چینی' : 'e.g. Rice, Sugar'}
                          list={`admin-product-suggestions-${row.id}`}
                          autoComplete="off"
                        />
                        {suggestionRowId === row.id && <ProductSuggestionMenu query={row.itemName} onSelect={name => { updateRow(row.id, 'itemName', name); setSuggestionRowId(null) }} />}
                        <datalist id={`admin-product-suggestions-${row.id}`}>
                          {productSuggestions(row.itemName).map(p => <option key={p.name} value={p.name} />)}
                        </datalist>
                      </div>
                    </td>
                    <td>
                      <input className="cell-input" type="number" min="0" step="0.001" value={row.quantityValue} onChange={e => updateRow(row.id, 'quantityValue', e.target.value)} onKeyDown={e => advanceItemRow(e, () => setRows(curr => [...curr, createAdminRow()]))} placeholder={isRtl ? 'مقدار' : 'Quantity'} aria-label={`Quantity ${index + 1}`} />
                    </td>
                    <td>
                      <div className="select-wrap">
                        <select className="cell-select" value={row.unitType} onChange={e => updateRow(row.id, 'unitType', e.target.value as UnitType)} onKeyDown={e => advanceItemRow(e, () => setRows(curr => [...curr, createAdminRow()]))} aria-label={`Unit ${index + 1}`}>
                          {UNIT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o[language === 'ur' ? 'ur' : 'en']}</option>)}
                        </select>
                        <ChevronDown size={14} className="select-icon" />
                      </div>
                    </td>
                    <td>
                      <input className="cell-input" type="number" min="0" step="0.01" value={row.rate} onChange={e => updateRow(row.id, 'rate', e.target.value)} onKeyDown={e => advanceItemRow(e, () => setRows(curr => [...curr, createAdminRow()]))} placeholder="Rs" aria-label={`Rate ${index + 1}`} />
                    </td>
                    <td>
                      <div className="cell-locked admin-total-value">
                        <span>{lineTotal > 0 ? `Rs. ${Math.round(lineTotal).toLocaleString('en-PK')}` : '—'}</span>
                      </div>
                    </td>
                    <td className="col-del">
                      <button type="button" className="btn-del" onClick={() => setRows(curr => curr.length > 1 ? curr.filter(r => r.id !== row.id) : [createAdminRow()])} aria-label={`Remove ${index + 1}`}>
                        <Trash2 size={17} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <button type="button" className="btn-add-row" onClick={() => setRows(curr => [...curr, createAdminRow()])}>
            <Plus size={17} /> {isRtl ? '+ سامان شامل کریں' : '+ Add Item'}
          </button>
          {grandTotal > 0 && (
            <span className="grand-value" style={{ fontSize: '1rem' }}>
              {isRtl ? 'کل:' : 'Grand Total:'} {formatMoney(grandTotal)}
            </span>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
        <button type="button" className="btn-secondary" onClick={onBack} style={{ flex: '0 0 auto' }}>
          {isRtl ? 'منسوخ' : 'Cancel'}
        </button>
        <button type="button" className="btn-submit" style={{ flex: 1 }} onClick={() => void submit()} disabled={saving}>
          {saving ? <RefreshCw size={20} className="spin" /> : <Send size={20} />}
          <span>{saving ? (isRtl ? 'محفوظ ہو رہا ہے…' : 'Creating…') : (isRtl ? 'آرڈر جمع کروائیں' : 'Submit Order')}</span>
        </button>
      </div>
    </section>
  )
}

// ─── App Root ─────────────────────────────────────────────────────────────────
export default function App() {
  const path = usePath()
  const [, setCatalogVersion] = useState(0)
  const [language, setLanguage] = useState<Language>(() => {
    try { return (localStorage.getItem('ahwmb-language-v2') as Language) || 'en' }
    catch { return 'en' }
  })
  // Who is signed in and which pages they may open; updates live when the admin changes it.
  const { access, email } = useLiveAccess(supabase)
  const isAuthenticated = hasPortalAccess(access)
  const adminEmail = isAuthenticated ? email : ''

  useEffect(() => {
    try { localStorage.setItem('ahwmb-language-v2', language) }
    catch { /* storage unavailable */ }
  }, [language])

  useEffect(() => {
    runtimeCatalog = buildCatalog()
    setCatalogVersion(value => value + 1)
    void loadDbProducts().then(ok => { if (ok) setCatalogVersion(value => value + 1) })
    const onFocus = () => void loadDbProducts().then(ok => { if (ok) setCatalogVersion(value => value + 1) })
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const onAuth = useCallback(async () => {
    if (isAuthenticated) {
      await signOutEverywhere()
      window.location.assign('/')
      return
    }
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } }
    navigate(data.session ? '/admin' : '/login')
  }, [isAuthenticated])

  // The installed app opens at "/": staff who are signed in go straight to their panel.
  useEffect(() => {
    if (path !== '/' || !access) return
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
    if (standalone && hasPortalAccess(access)) navigate('/admin')
  }, [path, access])

  // /admin shows the admin login form itself when nobody is signed in on this device.
  const [adminSession, setAdminSession] = useState<boolean | null>(null)
  useEffect(() => {
    if (path !== '/admin') return
    if (!supabase) { setAdminSession(false); return }
    void supabase.auth.getSession().then(({ data }) => setAdminSession(!!data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => setAdminSession(!!session))
    return () => sub.subscription.unsubscribe()
  }, [path])

  const props = { language, setLanguage, onAuth, isAuthenticated, adminEmail }

  if (path === '/login') return <LoginPage {...props} />
  if (path === '/admin') {
    if (adminSession === null) return <main className="app-shell"><p style={{ padding: 48, textAlign: 'center', fontWeight: 700 }}>Loading…</p></main>
    if (!adminSession) return <LoginPage {...props} />
    return <AdminPage {...props} access={access} />
  }
  return <CustomerPage {...props} />
}
