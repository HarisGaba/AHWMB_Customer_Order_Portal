import test from 'node:test'
import assert from 'node:assert/strict'
import { jsPDF } from 'jspdf'
import { heavyText } from '../src/lib/pdfText.ts'

test('PDF amounts are drawn filled + outlined (thick), and the next text is plain again', () => {
  const doc = new jsPDF({ unit: 'mm', format: 'a5', compress: false })
  doc.setLineWidth(0.4); doc.setDrawColor(120); const before = doc.getDrawColor()
  doc.text('Remaining Balance:', 10, 10)
  heavyText(doc, 'Rs. 2,112,318', 100, 10, { align: 'right' }, 0.18)
  doc.text('Thank You', 10, 20)
  const out = doc.output()
  const page = out.slice(out.indexOf('BT'), out.lastIndexOf('ET') + 2)
  const amount = page.indexOf('Rs. 2,112,318'), after = page.indexOf('Thank You')
  assert.match(page.slice(0, amount), /2 Tr\s*$|2 Tr[\s\S]*$/, 'amount uses fill-then-stroke')
  assert.match(page.slice(amount, after), /0 Tr/, 'next text back to fill only')
  assert.equal(doc.getLineWidth(), 0.4, 'line width restored for the boxes')
  assert.equal(doc.getDrawColor(), before, 'draw colour restored')
})
