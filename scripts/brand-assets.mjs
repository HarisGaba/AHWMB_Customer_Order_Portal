// Builds the Daily Basket images from the two source graphics (logo card + banner card):
// trims the black margins, fills the card's rounded corners with the card green, and writes
// the header logo, square emblem, banner, favicons and app icons. Run: node scripts/brand-assets.mjs <logo.png> <banner.png>
// Better PNGs later? Replace public/brand/*.png and public/images/daily-basket-banner.png (same names) and re-run for icons.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { loadImage, createCanvas } = require('canvas')
const [logoSrc, bannerSrc] = process.argv.slice(2)
const CARD = { x: 157, y: 39, w: 710, h: 471 } // green card inside the 1024x523 source images
const GREEN = '#062d12'

const sampleGreen = (img) => { const c = createCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(CARD.x + 40, CARD.y + CARD.h - 40, 1, 1).data; return `rgb(${d[0]},${d[1]},${d[2]})` }
/** Crop a region of the card onto a canvas filled with the card colour (removes black borders/corners). */
function crop(img, sx, sy, sw, sh, outW, outH, fill, pad = 0) {
  const c = createCanvas(outW, outH); const g = c.getContext('2d')
  g.fillStyle = fill; g.fillRect(0, 0, outW, outH)
  const scale = Math.min((outW - 2 * pad) / sw, (outH - 2 * pad) / sh)
  const dw = sw * scale, dh = sh * scale
  g.imageSmoothingQuality = 'high'
  // clip to the card (rounded corners stay card-green, never black)
  g.save(); g.beginPath(); g.roundRect((outW - dw) / 2 + (CARD.x - sx) * scale, (outH - dh) / 2 + (CARD.y - sy) * scale, CARD.w * scale, CARD.h * scale, 14 * scale); g.clip()
  g.drawImage(img, sx, sy, sw, sh, (outW - dw) / 2, (outH - dh) / 2, dw, dh); g.restore()
  return c
}
const png = (c, f) => { writeFileSync(f, c.toBuffer('image/png')); console.log('wrote', f, c.width + 'x' + c.height) }

const logo = await loadImage(logoSrc), banner = await loadImage(bannerSrc)
const fill = sampleGreen(logo)
// Header / admin logo: arc, leaf, "Daily Basket" and the tagline (wide).
png(crop(logo, 215, 44, 594, 330, 1188, 660, fill), 'public/brand/daily-basket-logo.png')
// Square emblem (no tagline): favicon, app icons, loader.
// Soft edges so the cut-out blends into the background (no visible box).
function feathered(img, sx, sy, sw, sh, size, pad, bg) {
  const scale = Math.min((size - 2 * pad) / sw, (size - 2 * pad) / sh), dw = sw * scale, dh = sh * scale
  const part = createCanvas(Math.round(dw), Math.round(dh)); const p = part.getContext('2d')
  p.imageSmoothingQuality = 'high'; p.drawImage(img, sx, sy, sw, sh, 0, 0, part.width, part.height)
  const f = Math.round(Math.min(dw, dh) * 0.12); p.globalCompositeOperation = 'destination-in'
  for (const [x0, y0, x1, y1] of [[0, 0, f, 0], [part.width, 0, part.width - f, 0], [0, 0, 0, f], [0, part.height, 0, part.height - f]]) {
    const g = p.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)'); p.fillStyle = g; p.fillRect(0, 0, part.width, part.height)
  }
  const c = createCanvas(size, size); const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, size, size)
  g.drawImage(part, (size - part.width) / 2, (size - part.height) / 2); return c
}
const px = (img, x, y) => { const c = createCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(x, y, 1, 1).data; return `rgb(${d[0]},${d[1]},${d[2]})` }
const emblem = feathered(logo, 300, 39, 424, 300, 512, 26, px(logo, 262, 250))
png(emblem, 'public/brand/daily-basket-emblem.png')
// Full banner for the hero slot.
png(crop(banner, CARD.x, CARD.y, CARD.w, CARD.h, CARD.w * 2, CARD.h * 2, sampleGreen(banner)), 'public/images/daily-basket-banner.png')

const icon = (size, f, radius = 0) => { const c = createCanvas(size, size); const g = c.getContext('2d'); if (radius) { g.beginPath(); g.roundRect(0, 0, size, size, radius); g.clip() } g.imageSmoothingQuality = 'high'; g.drawImage(emblem, 0, 0, size, size); png(c, f); return c }
for (const s of [72, 96, 128, 192, 512]) icon(s, `public/icons/icon-${s}.png`)
icon(180, 'public/icons/apple-touch-icon.png')
icon(48, 'public/icons/favicon-48.png')
const f32 = icon(32, 'public/icons/favicon-32.png'), f16 = icon(16, 'public/icons/favicon-16.png')
// favicon.ico with 16 and 32 px PNG images inside.
const imgs = [f16, f32].map(c => c.toBuffer('image/png'))
const head = Buffer.alloc(6 + 16 * imgs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4)
let off = head.length
imgs.forEach((b, i) => { const s = [16, 32][i], o = 6 + 16 * i; head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(off, o + 12); off += b.length })
writeFileSync('public/favicon.ico', Buffer.concat([head, ...imgs])); console.log('wrote public/favicon.ico')

// Transparent versions (gold only, background removed) for the header and the loading screen.
// Gold pixels are bright in red; the green background is almost zero in red, so red sets the opacity.
function transparent(canvas, out) {
  const c = createCanvas(canvas.width, canvas.height); const g = c.getContext('2d'); g.drawImage(canvas, 0, 0)
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data
  for (let i = 0; i < d.length; i += 4) {
    const a = Math.max(0, Math.min(1, (d[i] - 28) / 70))
    d[i + 3] = Math.round(a * 255)
  }
  g.putImageData(im, 0, 0)
  // trim empty edges
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  const pad = 6, w = x1 - x0 + 1 + 2 * pad, h = y1 - y0 + 1 + 2 * pad
  const t = createCanvas(w, h); t.getContext('2d').drawImage(c, x0 - pad, y0 - pad, w, h, 0, 0, w, h)
  png(t, out)
}
transparent(crop(logo, 215, 44, 594, 330, 1188, 660, '#000'), 'public/brand/daily-basket-logo-clear.png')
transparent(crop(logo, 318, 44, 388, 300, 776, 600, '#000'), 'public/brand/daily-basket-emblem-clear.png')
