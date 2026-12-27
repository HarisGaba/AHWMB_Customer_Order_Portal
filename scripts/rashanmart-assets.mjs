// Builds the RashanMart images (logo, loader, app icons, favicon, share banner) from the brand graphic.
// Run: node scripts/rashanmart-assets.mjs            (source: brand-src/rashanmart-source.png, 1536x1024)
// Bills are NOT affected: receipts and invoices keep /logo.png.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { loadImage, createCanvas } = require('canvas')
const img = await loadImage(process.argv[2] || 'brand-src/rashanmart-source.png')
const png = (c, f) => { writeFileSync(f, c.toBuffer('image/png')); console.log('wrote', f, c.width + 'x' + c.height) }

// Cream background of the graphic around the logo.
const BG = [246, 239, 226]

/** Cut a region out with a transparent background: dark or strongly coloured pixels are logo, light pale ones background.
 *  Edge pixels are un-mixed from the cream so they do not leave a light halo. `drop(x, y, lum)` removes extra pixels. */
// Blurred plants in the photo's right corners are not part of the logo.
const corners = (x, y) => (x > 815 && y < 142) || (x > 790 && y > 285)
function cutout(sx, sy, sw, sh, scale, drop = corners) {
  const c = createCanvas(sw, sh), g = c.getContext('2d'); g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  const im = g.getImageData(0, 0, sw, sh), d = im.data
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = (y * sw + x) * 4, r = d[i], gg = d[i + 1], b = d[i + 2]
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = 0.3 * r + 0.59 * gg + 0.11 * b, sat = mx ? (mx - mn) / mx : 0
    let a = Math.max(0, Math.min(1, Math.max((200 - lum) / 70, (sat - 0.33) / 0.27)))
    if (drop(sx + x, sy + y, r, gg, b, sat)) a = 0
    if (a > 0 && a < 1) for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, Math.round((d[i + k] - (1 - a) * BG[k]) / a)))
    d[i + 3] = Math.round(a * 255)
  }
  g.putImageData(im, 0, 0)
  const o = createCanvas(Math.round(sw * scale), Math.round(sh * scale)), og = o.getContext('2d')
  og.imageSmoothingQuality = 'high'; og.drawImage(c, 0, 0, o.width, o.height)
  return o
}

// Full logo: cart, leaves, house, "RashanMart", swoosh and the tagline "Quality Rashan, Har Ghar Tak."
const full = cutout(22, 22, 864, 308, 1.5)
png(full, 'public/brand/rashanmart-logo.png')
// Logo without the tagline (header, POS sidebar): ends under the swoosh.
const mark = cutout(22, 22, 864, 244, 1.5)
png(mark, 'public/brand/rashanmart-logo-notag.png')
// Emblem for icons: the cart with the leaves (roof tip and the "R" removed).
const leafy = (r, g, b, sat) => g > r * 1.12 && g > 115 && sat > 0.38
const emblem = cutout(28, 26, 228, 236, 2, (x, y, r, g, b, sat) => (x >= 158 && y <= 141 && !leafy(r, g, b, sat)) || (x >= 214 && y >= 140) || (y >= 240 && r > g + 30) || y >= 260)
png(emblem, 'public/brand/rashanmart-emblem.png')
// Thermal receipt mark: the same cart + leaves in solid black on white (thermal printers are black-only),
// hard edges so it prints crisp. No name text: the receipt shows the mark only.
{
  const c = createCanvas(emblem.width, emblem.height), g = c.getContext('2d')
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height)
  const t = createCanvas(emblem.width, emblem.height), tg = t.getContext('2d'); tg.drawImage(emblem, 0, 0)
  const im = tg.getImageData(0, 0, t.width, t.height), d = im.data
  for (let i = 0; i < d.length; i += 4) { const on = d[i + 3] > 110; d[i] = d[i + 1] = d[i + 2] = on ? 0 : 255; d[i + 3] = 255 }
  g.putImageData(im, 0, 0)
  png(c, 'public/brand/rashanmart-receipt-mark.png')
}

// Loading screen: the full logo on the cream loader page.
{
  const pad = 60, c = createCanvas(full.width + pad * 2, full.height + pad * 2)
  c.getContext('2d').drawImage(full, pad, pad)
  png(c, 'public/brand/rashanmart-splash.png')
}

// Square icons: emblem centred on white (solid, no transparency, so iOS/Android show it cleanly).
const icon = (size, f, safe = 0.74) => {
  const c = createCanvas(size, size), g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, size, size)
  const s = Math.min(size * safe / emblem.width, size * safe / emblem.height), w = emblem.width * s, h = emblem.height * s
  g.imageSmoothingQuality = 'high'; g.drawImage(emblem, (size - w) / 2, (size - h) / 2, w, h)
  png(c, f); return c
}
for (const s of [72, 96, 128, 192, 512]) icon(s, `public/icons/icon-${s}.png`)
icon(512, 'public/icons/icon-maskable-512.png', 0.6)
icon(192, 'public/icons/icon-maskable-192.png', 0.6)
icon(180, 'public/icons/apple-touch-icon.png', 0.78)
// New file names so phones cannot reuse the old cached Daily Basket icon.
for (const z of [180, 167, 152]) icon(z, `public/icons/rashanmart-apple-${z}.png`, 0.78)
icon(180, 'public/apple-touch-icon.png', 0.78)
icon(180, 'public/apple-touch-icon-precomposed.png', 0.78)
icon(48, 'public/icons/favicon-48.png', 0.9)
const f32 = icon(32, 'public/icons/favicon-32.png', 0.94), f16 = icon(16, 'public/icons/favicon-16.png', 0.96)
const bufs = [f16, f32].map(c => c.toBuffer('image/png'))
const head = Buffer.alloc(6 + 16 * bufs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(bufs.length, 4)
let off = head.length
bufs.forEach((b, i) => { const s = [16, 32][i], o = 6 + 16 * i; head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(off, o + 12); off += b.length })
writeFileSync('public/favicon.ico', Buffer.concat([head, ...bufs])); console.log('wrote public/favicon.ico')

// Share preview (WhatsApp / Facebook link card): the whole brand graphic, 1200x800 JPEG.
{
  const c = createCanvas(1200, 800), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 1200, 800)
  writeFileSync('public/images/rashanmart-banner.jpg', c.toBuffer('image/jpeg', { quality: 0.88 })); console.log('wrote public/images/rashanmart-banner.jpg')
}
