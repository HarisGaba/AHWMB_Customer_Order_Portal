import { format } from "date-fns"
import { SHOP } from "@/lib/config"
import { printDocument } from "../../lib/print"
import { fmt, fmtKg, receiptSummary, totalWeight, type Sale } from "@/lib/store"

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export function receiptHtml(sale: Sale) {
  // Never stop on an incomplete sale record: missing fields print as blanks / zero instead of throwing.
  const created = new Date(sale.createdAt ?? Date.now())
  const date = Number.isNaN(created.getTime()) ? new Date() : created
  const lines = (Array.isArray(sale.lines) ? sale.lines : []).map((l) => ({ ...l, name: String(l?.name ?? ""), nameUr: l?.nameUr ?? "", qty: Number(l?.qty) || 0, rate: Number(l?.rate) || 0 }))
  const total = Number(sale.total) || 0
  const safeSale = { ...sale, lines, total } as Sale
  // Previous balance (old dues) + this sale = Total Amount; Balance = Total Amount - Paid.
  const { previous, totalDue, paid, balance } = receiptSummary(safeSale)
  // No old dues on this sale: "Previous Balance" and "Total Amount" (same as TOTAL) are left out of the slip.
  const hasPreviousBalance = Number(previous || 0) > 0
  const payment = String(sale.payment ?? "cash").toUpperCase()
  const mark = new URL(SHOP.receiptMark, window.location.origin).href
  // Two lines per item: English name + Qty/Rate/Amount on line 1, Urdu name on line 2.
  // "Rs" lives in the column headings so the figures fit on line 1 of an 80 mm roll.
  const num = (n: number) => fmt(n).replace(/^\S+\s/, "")
  // Shrinks a long figure just enough to fit its space (monospace digits are ~0.6 em wide), so numbers never wrap or overlap.
  const fit = (text: string, widthMm: number, maxPx: number) => {
    const px = Math.min(maxPx, (widthMm * 96 / 25.4) / (String(text).length * 0.61))
    return px < maxPx ? ` style="font-size:${px.toFixed(1)}px"` : ""
  }
  // Each item: full English name across the slip (row 1), then Urdu name + Qty / Rate / Amount (row 2).
  // Names are never shortened; using the full width keeps most of them on one line.
  const rows = lines
    .map(
      (l, i) => `<tbody class="it"><tr class="nm"><td class="n" rowspan="2">${i + 1}</td><td class="name" colspan="4">${esc(l.name)}</td></tr><tr class="vals"><td class="urc">${
        l.nameUr ? `<span class="ur" dir="rtl" lang="ur">${esc(l.nameUr)}</span>` : ""
      }</td><td class="q"${fit(String(l.qty), 7.5, 11.5)}>${l.qty}</td><td class="r"${fit(num(l.rate), 14, 11.5)}>${num(l.rate)}</td><td class="r b"${fit(num(l.qty * l.rate), 17.5, 11.5)}>${num(l.qty * l.rate)}</td></tr></tbody>`,
    )
    .join("")

  return `<!doctype html><html><head><meta charset="utf-8"><title>&#8203;</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&display=block">
<style>
  /* 80 mm thermal roll; thermal printers are black-only, so everything is pure black on white. */
  /* The page is the whole paper in the printer with margin 0, so the browser has no room for its own header (date, title)
     and footer (URL, "1/1"). Never give a fixed page size here: on larger paper the browser centres that page and prints
     its header/footer in the space left around it. */
  @page { size: auto; margin: 0mm; }
  @media print { html, body { margin: 0 !important; padding: 0 !important; } }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: #000; background: #fff; font: 700 13px/1.45 Arial, "Helvetica Neue", sans-serif; text-rendering: geometricPrecision; -webkit-font-smoothing: none; }
  /* The slip is 80 mm wide and centred: on an 80 mm roll it fills the paper, on wider paper (A4 / PDF) it sits in the middle
     instead of against the left edge. No stray body margins or offsets. */
  html, body { width: 100%; height: auto; overflow: visible; margin: 0; padding: 0; }
  /* Space to the paper edge comes from this padding; it is repeated on every page when a long bill continues.
     4 mm at the sides; down to 1 mm on 72 mm printable-width drivers, where the printer itself already leaves side space. */
  .wrap { width: 100%; max-width: 80mm; padding: 6mm clamp(1mm, calc(50% - 35mm), 4mm); margin: 0 auto; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  td, th, .addr, .payrow, .grand, .weight { overflow-wrap: anywhere; }
  tr, .grand, .weight, .policy { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-row-group; }
  .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; }
  .mono { font-family: ui-monospace, Consolas, "Courier New", monospace; }
  .logo { width: 20mm; height: auto; display: block; margin: 0 auto 2mm; }
  .addr { font-size: 12.5px; font-weight: 700; margin-top: 1px; }
  .title { margin: 3mm 0 2.5mm; padding: 1.4mm 0; background: #000; color: #fff; font-size: 14px; font-weight: 800;
           letter-spacing: 3px; text-align: center; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 0.6mm 0; vertical-align: top; }
  .meta td:first-child { font-weight: 700; }
  .meta td:last-child { text-align: right; }
  hr { border: 0; border-top: 1px dashed #000; margin: 2.5mm 0; }
  hr.solid { border-top: 1.5px solid #000; }
  .items th { font-size: 11.5px; text-transform: uppercase; letter-spacing: .5px; text-align: left; white-space: nowrap; overflow: hidden;
              border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 1mm 0; }
  .items th.r { text-align: right; }
  .items { table-layout: fixed; }
  .items col.n { width: 4.5mm; } .items col.q { width: 8mm; } .items col.rt { width: 15mm; } .items col.am { width: 18.5mm; }
  .items tbody td { padding: 1.2mm 0 0.6mm; border-bottom: 1px dotted #000; }
  .items tbody.it { break-inside: avoid; page-break-inside: avoid; }
  .items tr.nm td { border-bottom: 0; padding-bottom: 0; }
  .items tr.nm td.n { border-bottom: 1px dotted #000; vertical-align: top; }
  .items tr.vals td { padding-top: 0.2mm; vertical-align: middle; }
  .items .urc { padding-right: 1.5mm; overflow-wrap: break-word; } /* Urdu name stays inside the item column, clear of the numbers */
  .items .n { font-weight: 700; }
  .items .name { font-size: 13.5px; font-weight: 800; line-height: 1.3; overflow-wrap: break-word; word-break: normal; }
  .items .ur { font: 700 14px/1.8 "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", serif;
               text-align: left; display: block; max-width: 100%; overflow-wrap: break-word; padding-bottom: .4mm; }
  .items .q, .items td.r { font-family: ui-monospace, Consolas, "Courier New", monospace; font-size: 11.5px; font-weight: 800; color: #000;
                           white-space: nowrap; font-variant-numeric: tabular-nums; letter-spacing: -.2px; overflow-wrap: normal; }
  .items .q { text-align: center; }
  .items td.r { padding-left: 1mm; }
  .items th.q { text-align: center; }
  .grand { margin-top: 2mm; border: 2px solid #000; padding: 2mm 3.5mm; gap: 3mm; display: flex; align-items: center; justify-content: space-between; }
  .grand span:first-child { font-size: 14px; font-weight: 800; letter-spacing: 2px; }
  .grand span:last-child { font: 900 18px ui-monospace, Consolas, "Courier New", monospace; min-width:0; text-align:right; color: #000; white-space: nowrap; font-variant-numeric: tabular-nums; overflow-wrap: normal; }
  .settle { margin-top: 1.5mm; border: 1.5px solid #000; padding: 1mm 3.5mm; break-inside: avoid; }
  .settle div { display: flex; justify-content: space-between; align-items: center; padding: 0.6mm 0; font-size: 13px; font-weight: 700; }
  .settle div { gap: 2mm; }
  .settle div > span:first-child { white-space: nowrap; flex: 0 0 auto; } /* "Total Amount کل رقم" stays on one line */
  .settle div > span:last-child { font: 800 13.5px ui-monospace, Consolas, "Courier New", monospace; color: #000; white-space: nowrap; font-variant-numeric: tabular-nums; overflow-wrap: normal; }
  .settle .lbl-ur { font: 700 14.5px/1.7 "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", serif; margin-left: 1.5mm; }
  .settle .bal { border-top: 1px dashed #000; margin-top: 0.4mm; padding-top: 1mm; font-size: 14.5px; font-weight: 800; }
  .settle .bal > span:last-child { font-size: 15.5px; font-weight: 900; }
  .weight { margin-top: 1.5mm; border: 1.5px dashed #000; padding: 1.6mm 3.5mm; gap: 3mm; display: flex; align-items: center; justify-content: space-between; }
  .weight span:first-child { font-size: 13px; font-weight: 800; letter-spacing: 1.5px; }
  .weight span:last-child { font: 900 17px ui-monospace, Consolas, "Courier New", monospace; color: #000; white-space: nowrap; font-variant-numeric: tabular-nums; overflow-wrap: normal; }
  .payrow { display: flex; align-items: center; justify-content: space-between; margin-top: 2mm; font-weight: 700; }
  .pay { display: inline-block; background: #000; color: #fff; padding: 0.6mm 3mm; border-radius: 2mm; font-weight: 800; letter-spacing: 1px; font-size: 12px; }
  .thanks { font-size: 15px; font-weight: 800; margin-top: 1mm; }
  .policy { font: 700 15px/2.1 "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", serif; margin-top: 1mm; text-align: center; }
</style></head><body><div class="wrap">
  <div class="c">
    <img class="logo" src="${mark}" alt="">
    ${SHOP.address ? `<div class="addr">${esc(SHOP.address)}</div>` : ""}
  </div>
  <div class="title">SALES RECEIPT</div>
  <table class="meta">
    ${sale.customerName ? `<tr><td>Customer Name</td><td class="b">${esc(sale.customerName)}</td></tr>` : ""}
    <tr><td>Customer No</td><td>#${sale.customerNo ?? ""}</td></tr>
    <tr><td>Date / Time</td><td>${format(date, "dd/MM/yyyy, hh:mm a")}</td></tr>
  </table>
  <table class="items" style="margin-top:2.5mm">
    <colgroup><col class="n"><col><col class="q"><col class="rt"><col class="am"></colgroup>
    <thead><tr><th class="n">#</th><th>Item</th><th class="q">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead>
    ${rows}
  </table>
  <div class="payrow"><span>Payment</span><span class="pay">${esc(payment)}</span></div>
  <div class="grand"><span>TOTAL</span><span${fit(fmt(total), 44, 18)}>${fmt(total)}</span></div>
  <div class="settle">
    ${hasPreviousBalance ? `<div><span>Previous Balance <span class="lbl-ur" dir="rtl" lang="ur">پرانا بقایا</span></span><span${fit(fmt(previous), 22, 13.5)}>${fmt(previous)}</span></div>
    <div><span>Total Amount <span class="lbl-ur" dir="rtl" lang="ur">کل رقم</span></span><span${fit(fmt(totalDue), 29, 13.5)}>${fmt(totalDue)}</span></div>` : ""}
    <div><span>Paid <span class="lbl-ur" dir="rtl" lang="ur">ادا شدہ</span></span><span${fit(fmt(paid), 31, 13.5)}>${fmt(paid)}</span></div>
    <div class="bal"><span>Balance <span class="lbl-ur" dir="rtl" lang="ur">بقایا</span></span><span${fit(fmt(balance), 31, 15.5)}>${fmt(balance)}</span></div>
  </div>
  <div class="weight"><span>TOTAL WEIGHT</span><span>${fmtKg(Number(totalWeight(lines)) || 0)}</span></div>
  <hr>
  <div class="c">
    <div class="thanks">${esc(SHOP.receiptFooter)}</div>
    <div class="policy" dir="rtl" lang="ur">${esc(SHOP.receiptPolicy)}</div>
  </div>
</div></body></html>`
}

/** One print job per complete sale. */
export function printReceipt(sale: Sale) {
  return printDocument(receiptHtml(sale), null, { filename: `receipt-${sale.customerNo}.pdf`, format: "receipt" })
}
