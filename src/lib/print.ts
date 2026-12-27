/**
 * Printing that works on phones as well as desktops.
 *
 * Desktop: the document prints from a hidden same-origin frame (quick, stays on the page).
 * Phones/tablets: mobile browsers (and installed home-screen apps) ignore print() from hidden
 * frames and often block or break new tabs. So the document opens full-screen inside the app
 * with a bar on top. While it is shown, a real PDF file is made from it in the background;
 * "Share / Save PDF" then hands that file to the phone's share sheet (WhatsApp, Files, Drive…)
 * or downloads it. "Print" opens the phone's own print screen as a second option.
 */

import { prepareReceiptPage, RECEIPT_WIDTH_PX } from './receiptLayout'

export const isMobileDevice = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export type PrintOptions = {
  /** File name for the PDF made on phones. */
  filename?: string
  /** 'a4' (default) splits into A4 pages; 'receipt' makes one long 80 mm page. */
  format?: 'a4' | 'a5' | 'receipt'
  /** Builds a proper PDF for Share / Save (instead of a picture of the page). */
  pdf?: () => Promise<Blob>
}

/** Kept for callers that pre-open a tab; phones now use the in-app preview, so nothing is opened. */
export function openPrintTab(): Window | null { return null }

export function printDocument(html: string, _preparedTab?: Window | null, options: PrintOptions = {}) {
  // Desktop receipts print the receipt page straight from a hidden frame. (They used to go through a PDF shown in
  // the browser's PDF viewer first; when that viewer did not open or print, e.g. Chrome set to download PDFs,
  // nothing happened.) The receipt has @page margin 0, so Chrome adds no date/URL header or footer.
  if (!isMobileDevice()) return printInHiddenFrame(html, options)
  showMobilePreview(html, options)
}

/** Base URL so relative images (the logo) load inside srcdoc frames. */
function withBase(html: string) {
  const base = `<base href="${window.location.origin}/">`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${base}`) : base + html
}

/** Waits for images (logo) and web fonts (Urdu) in a frame, at most 4 s. */
function frameReady(doc: Document | null | undefined) {
  const images = [...(doc?.images ?? [])].filter(img => !img.complete).map(img => new Promise(resolve => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }) }))
  const urdu = doc?.fonts ? Promise.all([doc.fonts.load('700 16px "Noto Naskh Arabic"', 'اردو'), doc.fonts.load('700 16px "Noto Nastaliq Urdu"', 'اردو')]).catch(() => undefined) : Promise.resolve()
  const fonts = Promise.resolve(urdu).then(() => doc?.fonts?.ready)
  return Promise.race([Promise.all([...images, fonts]), new Promise(resolve => setTimeout(resolve, 4000))])
}

/**
 * Desktop receipts print as a PDF: Chrome never adds its own date/time header or URL + "1/1"
 * footer to a PDF, whatever the "Headers and footers" setting is. If the PDF cannot be made,
 * the receipt prints the old way (nothing is lost; the sale is already saved).
 */
async function printReceiptPdf(html: string, options: PrintOptions) {
  try {
    await printPdfBlob(await htmlToPdf(html, 'receipt'))
  } catch {
    printInHiddenFrame(html, options)
  }
}

/**
 * Prints a ready PDF. Desktop: hidden frame with the browser's PDF viewer (no browser header/footer).
 * Phones: the PDF is shared or downloaded (mobile browsers cannot print from hidden frames).
 */
export async function printPdfBlob(blob: Blob, filename = 'document.pdf') {
  if (isMobileDevice()) {
    const file = new File([blob], filename, { type: 'application/pdf' })
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean }
    if (nav.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: filename }); return } catch { /* fall through to download */ } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    return
  }
  let url = ''
  try {
    url = URL.createObjectURL(blob)
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'
    frame.src = url
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('PDF viewer did not open')), 8000)
      frame.onload = () => {
        // Give the built-in PDF viewer a moment to render before printing.
        setTimeout(() => {
          clearTimeout(timer)
          try { frame.contentWindow?.focus(); frame.contentWindow?.print(); resolve() } catch (e) { reject(e) }
        }, 400)
      }
      document.body.appendChild(frame)
    })
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url) }, 120_000)
  } catch (e) {
    if (url) URL.revokeObjectURL(url)
    throw e
  }
}

function printInHiddenFrame(html: string, options: PrintOptions = {}) {
  // If printing from the hidden frame fails, show the document in the page with Print / Save PDF buttons instead.
  const fallback = () => { frame.remove(); showMobilePreview(html, options) }
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${options.format === 'receipt' ? Math.ceil(RECEIPT_WIDTH_PX) : 794}px;height:1px;border:0;opacity:0`
  frame.srcdoc = html
  frame.onload = () => {
    const win = frame.contentWindow
    let printed = false
    const go = () => {
      if (printed) return
      if (options.format === 'receipt' && frame.contentDocument) prepareReceiptPage(frame.contentDocument)
      printed = true
      if (!win) return fallback()
      try { win.focus(); win.print() } catch { return fallback() }
      setTimeout(() => frame.remove(), 60_000)
    }
    void frameReady(frame.contentDocument).then(go).catch(() => fallback())
  }
  document.body.appendChild(frame)
}

/** Draws the document into a PDF file (A4 pages, or one 80 mm receipt page). */
async function htmlToPdf(html: string, format: 'a4' | 'a5' | 'receipt'): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  const cssWidth = format === 'receipt' ? Math.ceil(RECEIPT_WIDTH_PX) : format === 'a5' ? 559 : 794
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${cssWidth}px;height:1200px;border:0;visibility:hidden`
  const loaded = new Promise<void>(resolve => { frame.onload = () => resolve() })
  frame.srcdoc = withBase(html)
  document.body.appendChild(frame)
  try {
    await loaded
    const doc = frame.contentDocument!
    await frameReady(doc)
    const receipt = format === 'receipt' ? prepareReceiptPage(doc) : null
    const height = receipt ? Math.ceil(receipt.heightPx) : Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight)
    frame.style.height = `${height}px`
    const SCALE = 3 // sharp text in the PDF
    if (receipt) {
      const pdf = new jsPDF({ unit: 'mm', format: [80, receipt.heightMm], orientation: 'portrait', compress: true })
      // Render small strips onto ONE PDF page. Avoid mobile canvas-height limits
      // that otherwise clip long receipts with dozens of item rows.
      for (let y = 0; y < height; y += 1024) {
        const tileHeight = Math.min(1024, height - y)
        const tile = await html2canvas(doc.documentElement, { scale: 3, backgroundColor: '#ffffff', useCORS: true, width: cssWidth, height: tileHeight, y, windowWidth: cssWidth, windowHeight: height, scrollX: 0, scrollY: 0, logging: false })
        pdf.addImage(tile.toDataURL('image/png'), 'PNG', 0, y * 25.4 / 96, cssWidth * 25.4 / 96, tileHeight * 25.4 / 96)
        tile.width = 0; tile.height = 0
      }
      return pdf.output('blob')
    }
    // Safe places to start a new page: the top of each table row / block, never mid-row.
    const breaks = [...doc.querySelectorAll('tr, .sign, .head, .meta, .route, h1, h2, p')]
      .map(el => Math.round(el.getBoundingClientRect().top * SCALE))
      .filter(y => y > 0)
      .sort((a, b) => a - b)
    const canvas = await html2canvas(doc.documentElement, { scale: SCALE, backgroundColor: '#ffffff', useCORS: true, width: cssWidth, height, windowWidth: cssWidth, windowHeight: height, logging: false })
    const pdf = new jsPDF({ unit: 'mm', format: format === 'a5' ? 'a5' : 'a4', orientation: 'portrait', compress: true })
    const [pageW, pageH] = format === 'a5' ? [148, 210] : [210, 297]
    const pxPerMm = canvas.width / pageW
    const pagePx = Math.floor(pageH * pxPerMm) // canvas pixels per page
    const topPad = Math.round(8 * pxPerMm) // pages after the first get an 8 mm top margin
    for (let y = 0, page = 0; y < canvas.height - 2; page++) {
      const room = pagePx - (page ? topPad : 0)
      let end = Math.min(y + room, canvas.height)
      if (end < canvas.height) {
        // Cut at the last row that still fits completely on this page.
        const safe = breaks.filter(b => b > y + room * 0.3 && b <= end).pop()
        if (safe) end = safe
      }
      const sliceH = end - y
      const part = document.createElement('canvas')
      part.width = canvas.width
      part.height = sliceH
      const ctx = part.getContext('2d')!
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, part.width, part.height)
      ctx.drawImage(canvas, 0, y, part.width, sliceH, 0, 0, part.width, sliceH)
      if (page) pdf.addPage()
      pdf.addImage(part.toDataURL('image/jpeg', 0.95), 'JPEG', 0, page ? 8 : 0, pageW, sliceH / pxPerMm)
      y = end
    }
    return pdf.output('blob')
  } finally {
    frame.remove()
  }
}

/** Share sheet when the phone supports sharing files, otherwise a normal download. */
async function shareOrDownload(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: 'application/pdf' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: filename }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.rel = 'noopener'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const PREVIEW_CSS = `
  .ahw-print-overlay { position: fixed; inset: 0; z-index: 100000; display: flex; flex-direction: column; background: #e5e7eb; }
  .ahw-print-bar { display: flex; gap: 8px; padding: 10px 12px; padding-top: max(10px, env(safe-area-inset-top)); background: #124019; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
  .ahw-print-bar button { flex: 1; min-width: 0; padding: 0 6px; min-height: 46px; border: 0; border-radius: 10px; font: 700 15px/1.1 Arial, sans-serif; cursor: pointer; }
  .ahw-print-bar .share { flex: 2; background: #f26e03; color: #fff; }
  .ahw-print-bar .share:disabled { opacity: .65; }
  .ahw-print-bar .print { background: #fff; color: #124019; }
  .ahw-print-bar .close { flex: .8; background: rgba(255,255,255,.14); color: #fff; }
  .ahw-print-hint { margin: 0; padding: 7px 12px; background: #fffbeb; color: #854d0e; font: 600 13px/1.4 Arial, sans-serif; }
  .ahw-print-overlay iframe { flex: 1; width: 100%; border: 0; background: #fff; }
`

/** Phone view: the document full-screen in the app, with Share / Save PDF, Print and Close. */
function showMobilePreview(html: string, { filename, format = 'a4', pdf: buildPdf }: PrintOptions) {
  // Default file name from the document's <title>, e.g. "Invoice ORD-12" -> invoice-ord-12.pdf
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? 'ahwmb-document'
  filename ||= `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ahwmb-document'}.pdf`
  if (!document.getElementById('ahw-print-css')) {
    const style = document.createElement('style')
    style.id = 'ahw-print-css'
    style.textContent = PREVIEW_CSS
    document.head.appendChild(style)
  }
  const overlay = document.createElement('div')
  overlay.className = 'ahw-print-overlay'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.innerHTML = `<div class="ahw-print-bar">
      <button type="button" class="share" disabled>Preparing PDF…</button>
      <button type="button" class="print">🖨 Print</button>
      <button type="button" class="close">✕ Close</button>
    </div>
    <p class="ahw-print-hint">Tap “Share / Save PDF” to send the file on WhatsApp or save it to your phone.</p>`
  const frame = document.createElement('iframe')
  frame.title = 'Document preview'
  // Fit an A4 page to the phone width in the preview only (the PDF and paper keep the A4 layout).
  frame.srcdoc = format === 'receipt' ? withBase(html) : withBase(html).replace(/<\/head>/i, `<meta name="viewport" content="width=device-width, initial-scale=1"><style>@media screen and (max-width: 700px) { .sheet, .page, .invoice-document { margin: 8px !important; padding: 12px !important; } table { font-size: 12px !important; } th, td { padding: 6px 5px !important; } }</style></head>`)
  overlay.appendChild(frame)
  document.body.appendChild(overlay)
  const prevOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'

  const share = overlay.querySelector<HTMLButtonElement>('.share')!
  const close = () => { overlay.remove(); document.body.style.overflow = prevOverflow }
  overlay.querySelector<HTMLButtonElement>('.close')!.onclick = close
  const printButton = overlay.querySelector<HTMLButtonElement>('.print')!
  printButton.disabled = true
  frame.onload = () => { void frameReady(frame.contentDocument).then(() => { if (format === 'receipt' && frame.contentDocument) prepareReceiptPage(frame.contentDocument); printButton.disabled = false }).catch(error => {
    const hint = overlay.querySelector<HTMLElement>('.ahw-print-hint')
    if (hint) hint.textContent = `Print preparation failed: ${error instanceof Error ? error.message : 'Please retry.'} Your saved data is unchanged.`
  }) }
  printButton.onclick = () => { if (format === 'receipt' && frame.contentDocument) prepareReceiptPage(frame.contentDocument); frame.contentWindow?.focus(); frame.contentWindow?.print() }

  // The file is made now, so the tap on Share opens the share sheet straight away
  // (phones only allow sharing directly after a tap).
  let pdf: Blob | null = null
  ;(buildPdf ? buildPdf() : htmlToPdf(html, format))
    .then(blob => { pdf = blob; share.disabled = false; share.textContent = '📤 Share / Save PDF' })
    .catch(() => { share.textContent = 'PDF unavailable — use Print' })
  share.onclick = () => { if (pdf) void shareOrDownload(pdf, filename) }
}
