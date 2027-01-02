import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { jsPDF } from 'jspdf'
const compile=path=>stripTypeScriptTypes(readFileSync(new URL(path,import.meta.url),'utf8').replace(/^import .*$/gm,'').replaceAll('export ',''))
const {receiptHeightMm,measureReceipt}=runInNewContext(`${compile('../src/lib/receiptLayout.ts')};({receiptHeightMm,measureReceipt})`)
const SHOP=runInNewContext(`${compile('../src/pos/lib/config.ts')};SHOP`)
const receiptHtml=runInNewContext(`${compile('../src/pos/lib/receipt.ts')};receiptHtml`,{SHOP,URL,window:{location:{origin:'https://shop.test'}},format:()=> '16 Nov 2026',fmt:n=>`Rs ${n.toFixed(2)}`,fmtKg:n=>`${n} kg`,remainingBalance:s=>Math.max(0,s.total-(s.paidAmount??(s.payment==='Cash'?s.total:0))),receiptSummary:s=>{const previous=Number(s.previousBalance)||0,totalDue=s.total+previous,paid=s.paidAmount??(s.payment==='Cash'?totalDue:0);return{previous,totalDue,paid,balance:Math.max(0,totalDue-paid)}},totalWeight:lines=>lines.reduce((sum,l)=>sum+l.qty,0)})
for(const count of [1,30,75])test(`${count} receipt items remain sequential with one footer and exact return policy`,()=>{
 const lines=Array.from({length:count},(_,i)=>({name:`Item-${i+1} <rice>`,nameUr:'چاول',qty:1,rate:100}))
 const html=receiptHtml({id:'receipt',customerNo:1,createdAt:'2026-11-16',lines,total:count*100,payment:'Cash',customerName:'Name'})
 assert.equal((html.match(/class="name"/g)||[]).length,count)
 assert.equal((html.match(/خریدا ہوا مال واپس ہو جائے گا/g)||[]).length,1)
 assert.ok(html.indexOf('Item-1 ')<=html.indexOf(`Item-${count} `));assert.ok(html.includes('&lt;rice&gt;'))
 assert.ok(!html.includes('Receipt No'));assert.ok(html.includes('<span>Paid') && html.includes('Balance '));assert.ok(!html.includes('80mm auto'));assert.ok(!html.includes('واپس نہیں'))
})
test('long thermal content gets a one-page PDF height instead of A4 or clipping',()=>{
 const doc={querySelector:()=>({scrollHeight:8000,getBoundingClientRect:()=>({height:8000})})}
 const size=measureReceipt(doc)
 const pdf=new jsPDF({unit:'mm',format:[80,size.heightMm]})
 assert.equal(pdf.getNumberOfPages(),1)
 assert.ok(Math.abs(pdf.internal.pageSize.getHeight()-size.heightMm)<0.1)
 assert.equal(receiptHeightMm(8000),2120)
 assert.throws(()=>receiptHeightMm(100000),/exceeds/)
})
test('the slip leaves the browser no room for its date/URL header and footer, and keeps its own edge space',()=>{
 const html=receiptHtml({id:'r',customerNo:1,createdAt:'2026-11-16',lines:[{name:'A',qty:1,rate:1}],total:1,payment:'Cash'})
 // A fixed page size (e.g. 80mm 150mm) makes Chrome centre it on larger paper and print its header/footer around it.
 assert.deepEqual(html.match(/@page\s*{[^}]*}/g),['@page { size: auto; margin: 0mm; }'])
 assert.match(html,/\.wrap {[^}]*padding: 6mm clamp\(1mm, calc\(50% - 35mm\), 4mm\)/)
})
test('Previous Balance and Total Amount print only when the sale has a previous balance',()=>{
 const slip=previousBalance=>receiptHtml({id:'r',customerNo:1,createdAt:'2026-11-16',lines:[{name:'A',qty:1,rate:100}],total:100,payment:'Cash',previousBalance})
 const rows=html=>[...html.slice(html.indexOf('<div class="settle">')).matchAll(/<span>(Previous Balance|Total Amount|Paid|Balance) <span class="lbl-ur"/g)].map(m=>m[1])
 assert.deepEqual(rows(slip(70)),['Previous Balance','Total Amount','Paid','Balance'])
 assert.ok(slip(70).includes('Rs 170.00'))
 for(const none of [0,undefined,null,'']){
  assert.deepEqual(rows(slip(none)),['Paid','Balance'])
  assert.ok(!slip(none).includes('پرانا بقایا')&&!slip(none).includes('<span>Total Amount'))
  assert.ok(slip(none).includes('TOTAL WEIGHT'))
 }
})
