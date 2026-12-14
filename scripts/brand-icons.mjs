// Loading-screen card + app icons from the full Daily Basket graphic (green card inside a black frame).
// Run: node scripts/brand-icons.mjs <full-banner.png>
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { loadImage, createCanvas } = require('canvas')
const img = await loadImage(process.argv[2])
const png = (c, f) => { writeFileSync(f, c.toBuffer('image/png')); console.log('wrote', f, c.width + 'x' + c.height) }

// 1) Find the green card (black frame around it is much darker).
const all = createCanvas(img.width, img.height); const ag = all.getContext('2d'); ag.drawImage(img, 0, 0)
const D = ag.getImageData(0, 0, img.width, img.height).data
const G = (x, y) => D[(y * img.width + x) * 4 + 1]
const midY = img.height >> 1, midX = img.width >> 1, ON = 30
let L = 0; while (G(L, midY) < ON) L++
let R = img.width - 1; while (G(R, midY) < ON) R--
let T = 0; while (G(midX - 200, T) < 34) T++
let B = img.height - 1; while (G(midX - 200, B) < 34) B--
const card = { x: L + 1, y: T + 1, w: R - L - 1, h: B - T - 1 }
console.log('card', card)

// 2) Loading screen: the whole card (corners are rounded by CSS).
const sc = 1.5, splash = createCanvas(card.w * sc, card.h * sc), sg = splash.getContext('2d')
sg.imageSmoothingQuality = 'high'; 
sg.drawImage(img, card.x, card.y, card.w, card.h, 0, 0, splash.width, splash.height)
writeFileSync('public/brand/daily-basket-splash.jpg', splash.toBuffer('image/jpeg', { quality: 0.9 })); console.log('wrote splash.jpg', splash.width + 'x' + splash.height)

// 3) Gold logo only (arc, leaf, "Daily Basket", swoosh): background removed by brightness of red.
const rx = card.x + Math.round(card.w * 0.22), ry = card.y + 8, rw = Math.round(card.w * 0.56), rh = Math.round(card.h * 0.64)
const gold = createCanvas(rw, rh), gg = gold.getContext('2d'); gg.drawImage(img, rx, ry, rw, rh, 0, 0, rw, rh)
const im = gg.getImageData(0, 0, rw, rh), d = im.data
for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.round(255 * Math.max(0, Math.min(1, (d[i] - 30) / 70)))
gg.putImageData(im, 0, 0)
let x0 = rw, y0 = rh, x1 = 0, y1 = 0
for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) if (d[(y * rw + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
const gw = x1 - x0 + 1, gh = y1 - y0 + 1

// 4) Square icons: gold logo centred on solid brand green, inside the maskable safe zone (80%).
const GREEN = '#073d25'
const icon = (size, f, safe = 0.74) => {
  const c = createCanvas(size, size), g = c.getContext('2d'); g.fillStyle = GREEN; g.fillRect(0, 0, size, size)
  const s = Math.min(size * safe / gw, size * safe / gh), w = gw * s, h = gh * s
  g.imageSmoothingQuality = 'high'; g.drawImage(gold, x0, y0, gw, gh, (size - w) / 2, (size - h) / 2, w, h)
  png(c, f); return c
}
for (const s of [72, 96, 128, 192, 512]) icon(s, `public/icons/icon-${s}.png`)
icon(512, 'public/icons/icon-maskable-512.png', 0.62)
icon(192, 'public/icons/icon-maskable-192.png', 0.62)
icon(180, 'public/icons/apple-touch-icon.png', 0.78)
icon(48, 'public/icons/favicon-48.png', 0.9)
const f32 = icon(32, 'public/icons/favicon-32.png', 0.92), f16 = icon(16, 'public/icons/favicon-16.png', 0.94)
const bufs = [f16, f32].map(c => c.toBuffer('image/png'))
const head = Buffer.alloc(6 + 16 * bufs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(bufs.length, 4)
let off = head.length
bufs.forEach((b, i) => { const s = [16, 32][i], o = 6 + 16 * i; head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(off, o + 12); off += b.length })
writeFileSync('public/favicon.ico', Buffer.concat([head, ...bufs])); console.log('wrote public/favicon.ico')
