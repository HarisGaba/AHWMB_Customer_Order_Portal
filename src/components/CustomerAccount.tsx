import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { UserRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { friendlyError } from '../lib/errors'

export type CustomerProfile = { token: string; name: string; phone: string; address: string }
const KEY = 'ahwmb-customer-profile'
export const PROFILE_EVENT = 'ahwmb-customer-profile'

export function readCustomerProfile(): CustomerProfile | null {
  try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); return p && p.token ? p as CustomerProfile : null } catch { return null }
}
function storeProfile(p: CustomerProfile | null) {
  try { if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY) } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: p }))
}
/** 923001234567 -> 03001234567 for display and the order form. */
export const localPhone = (p: string) => (p.startsWith('92') ? '0' + p.slice(2) : p)

/** Header button: "Sign up / Sign in" for customers, or a profile icon once signed in. */
export function CustomerAccount({ ur }: { ur: boolean }) {
  const [profile, setProfile] = useState<CustomerProfile | null>(readCustomerProfile)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'signup' | 'signin' | 'profile'>('signup')
  const [form, setForm] = useState({ name: '', phone: '', address: '' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  // Keep the saved profile fresh (it may have been edited on another device).
  useEffect(() => {
    const p = readCustomerProfile()
    if (!p || !supabase) return
    void supabase.rpc('customer_profile_get', { p_token: p.token }).then(({ data, error }) => {
      if (error) return
      if (!data) { storeProfile(null); setProfile(null); return }
      storeProfile(data as CustomerProfile); setProfile(data as CustomerProfile)
    })
  }, [])

  const openPanel = () => {
    setMessage('')
    if (profile) { setMode('profile'); setForm({ name: profile.name, phone: localPhone(profile.phone), address: profile.address }) }
    else { setMode('signup'); setForm({ name: '', phone: '', address: '' }) }
    setOpen(true)
  }

  const submit = async () => {
    if (!supabase || busy) return
    setBusy(true); setMessage('')
    try {
      const call = mode === 'signup' ? supabase.rpc('customer_signup', { p_name: form.name, p_phone: form.phone, p_address: form.address })
        : mode === 'signin' ? supabase.rpc('customer_signin', { p_phone: form.phone, p_name: form.name })
        : supabase.rpc('customer_profile_update', { p_token: profile!.token, p_name: form.name, p_phone: form.phone, p_address: form.address })
      const { data, error } = await call
      if (error) throw error
      const p = data as CustomerProfile
      storeProfile(p); setProfile(p)
      setMessage(mode === 'profile' ? (ur ? '✓ تفصیلات محفوظ ہو گئیں۔' : '✓ Your details are saved.') : '')
      if (mode !== 'profile') setOpen(false)
    } catch (e) { setMessage(friendlyError(e)) }
    finally { setBusy(false) }
  }

  const signOut = () => { storeProfile(null); setProfile(null); setOpen(false) }
  const L = (en: string, u: string) => (ur ? u : en)

  return <>
    {profile
      ? <button type="button" className="btn-header-icon customer-profile-btn" onClick={openPanel} aria-label={L('My profile', 'میری پروفائل')} title={profile.name}><UserRound size={18} /><span>{profile.name.split(' ')[0]}</span></button>
      : <button type="button" className="btn-header-icon" onClick={openPanel}><UserRound size={16} /><span>{L('Sign up / Sign in', 'اکاؤنٹ بنائیں / لاگ ان')}</span></button>}
    {open && createPortal(<div className="portal-embed purchase-portal"><div className="purchase-modal-backdrop" role="presentation" onClick={() => { if (!busy) setOpen(false) }}>
      <div className="purchase-modal customer-account-modal" role="dialog" aria-modal="true" aria-labelledby="customer-account-title" onClick={e => e.stopPropagation()} dir={ur ? 'rtl' : 'ltr'}>
        <div className="purchase-modal-head">
          <h3 id="customer-account-title">{mode === 'profile' ? L('My profile', 'میری پروفائل') : mode === 'signup' ? L('Create your account', 'اکاؤنٹ بنائیں') : L('Sign in', 'لاگ ان')}</h3>
          <button type="button" className="btn-secondary" onClick={() => setOpen(false)} aria-label="Close">✕</button>
        </div>
        {mode !== 'profile' && <div className="deposit-methods">
          <button type="button" className={`deposit-method${mode === 'signup' ? ' is-active' : ''}`} onClick={() => { setMode('signup'); setMessage('') }}>{L('Sign up', 'اکاؤنٹ بنائیں')}</button>
          <button type="button" className={`deposit-method${mode === 'signin' ? ' is-active' : ''}`} onClick={() => { setMode('signin'); setMessage('') }}>{L('Sign in', 'لاگ ان')}</button>
        </div>}
        <form className="customer-account-form" onSubmit={e => { e.preventDefault(); void submit() }}>
          <label className="field"><span className="field-label">{L('Customer name', 'نام')}</span><input className="field-input" required autoComplete="name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span className="field-label">{L('Phone number', 'فون نمبر')}</span><input className="field-input" required type="tel" inputMode="tel" autoComplete="tel" placeholder="03xx xxxxxxx" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
          {mode !== 'signin' && <label className="field"><span className="field-label">{L('Address', 'پتہ')}</span><textarea className="field-textarea" required autoComplete="street-address" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} /></label>}
          {message && <p className="form-message" role="status">{message}</p>}
          <button type="submit" className="btn-submit" disabled={busy}>{busy ? L('Please wait…', 'انتظار کریں…') : mode === 'profile' ? L('Save details', 'محفوظ کریں') : mode === 'signup' ? L('Create account', 'اکاؤنٹ بنائیں') : L('Sign in', 'لاگ ان')}</button>
          {mode === 'signin' && <p className="panel-sub">{L('Use the same mobile number and name you signed up with.', 'وہی فون نمبر اور نام لکھیں جو اکاؤنٹ بناتے وقت لکھا تھا۔')}</p>}
        </form>
        {mode === 'profile' && <button type="button" className="btn-secondary" onClick={signOut}>{L('Sign out on this device', 'اس ڈیوائس سے لاگ آؤٹ')}</button>}
      </div>
    </div></div>, document.body)}
  </>
}
