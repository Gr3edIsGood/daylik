/**
 * Generates PWA icon PNGs from scratch using only Node.js built-ins.
 * Output: public/icons/icon-192.png, icon-512.png, apple-touch-icon.png
 *
 * Icon design: purple (#5B5BD6) background with a white rounded "D" letterform.
 * We draw it pixel-by-pixel since we have no font/canvas library available.
 */

import { deflateSync } from 'zlib'
import { writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outDir    = join(__dirname, '../public/icons')

// ── CRC32 ─────────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let crc = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}

// ── PNG builder ───────────────────────────────────────────────────────────────
function makeChunk(type, data) {
  const len  = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const t    = Buffer.from(type)
  const crc  = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, crc])
}

function buildPNG(pixels, width, height) {
  // pixels: Uint8Array of RGBA values, row-major
  const sig  = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 6  // RGBA (color type 6)

  // Raw: filter byte per row + RGBA pixels
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0  // filter: None
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4
      const dst = y * (1 + width * 4) + 1 + x * 4
      raw[dst + 0] = pixels[src + 0]
      raw[dst + 1] = pixels[src + 1]
      raw[dst + 2] = pixels[src + 2]
      raw[dst + 3] = pixels[src + 3]
    }
  }

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ])
}

// ── Drawing helpers ───────────────────────────────────────────────────────────
function setPixel(pixels, width, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= width || y >= width) return
  const i = (y * width + x) * 4
  pixels[i] = r; pixels[i+1] = g; pixels[i+2] = b; pixels[i+3] = a
}

function fillRect(pixels, size, x0, y0, x1, y1, r, g, b) {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      setPixel(pixels, size, x, y, r, g, b)
}

function fillCircle(pixels, size, cx, cy, radius, r, g, b) {
  const r2 = radius * radius
  for (let y = cy - radius; y <= cy + radius; y++)
    for (let x = cx - radius; x <= cx + radius; x++)
      if ((x-cx)*(x-cx) + (y-cy)*(y-cy) <= r2)
        setPixel(pixels, size, x, y, r, g, b)
}

// Anti-aliased circle edge
function fillCircleAA(pixels, size, cx, cy, radius, r, g, b, a = 255) {
  const outer = (radius + 0.5) * (radius + 0.5)
  const inner = (radius - 0.5) * (radius - 0.5)
  for (let y = Math.floor(cy - radius - 1); y <= Math.ceil(cy + radius + 1); y++) {
    for (let x = Math.floor(cx - radius - 1); x <= Math.ceil(cx + radius + 1); x++) {
      const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy)
      if (d2 <= inner) {
        setPixel(pixels, size, x, y, r, g, b, a)
      } else if (d2 <= outer) {
        const alpha = Math.round(a * (1 - (Math.sqrt(d2) - radius)))
        setPixel(pixels, size, x, y, r, g, b, Math.max(0, Math.min(255, alpha)))
      }
    }
  }
}

// Draw a "D" letter using filled rectangles (no font needed)
function drawLetterD(pixels, size, offsetX, offsetY, letterSize, r, g, b) {
  const s = letterSize
  const ox = offsetX, oy = offsetY
  // Vertical stroke (left bar)
  fillRect(pixels, size, ox, oy, ox + Math.floor(s * 0.22), oy + s, r, g, b)
  // Top horizontal
  fillRect(pixels, size, ox, oy, ox + Math.floor(s * 0.75), oy + Math.floor(s * 0.13), r, g, b)
  // Bottom horizontal
  fillRect(pixels, size, ox, oy + Math.floor(s * 0.87), ox + Math.floor(s * 0.75), oy + s, r, g, b)
  // Right curve (approximated as a right-aligned arc)
  const cx = ox + Math.floor(s * 0.35)
  const cy = oy + Math.floor(s * 0.5)
  const rx = Math.floor(s * 0.46)
  const ry = Math.floor(s * 0.42)
  for (let y = oy; y < oy + s; y++) {
    for (let x = ox + Math.floor(s * 0.22); x < ox + s; x++) {
      const dx = (x - cx) / rx
      const dy = (y - cy) / ry
      const d  = dx * dx + dy * dy
      if (d <= 1.0 && d >= 0.6) setPixel(pixels, size, x, y, r, g, b)
    }
  }
  // Fill inside of D (between left bar and curve)
  for (let y = oy + Math.floor(s * 0.13); y < oy + Math.floor(s * 0.87); y++) {
    for (let x = ox + Math.floor(s * 0.22); x < ox + s; x++) {
      const dx = (x - cx) / rx
      const dy = (y - cy) / ry
      const d  = dx * dx + dy * dy
      if (d <= 0.6) setPixel(pixels, size, x, y, r, g, b)
    }
  }
}

// ── Icon generator ────────────────────────────────────────────────────────────
function generateIcon(size) {
  const pixels = new Uint8Array(size * size * 4)

  // Background: fully transparent
  pixels.fill(0)

  // Rounded rect background: purple #5B5BD6 = (91, 91, 214)
  const radius  = Math.floor(size * 0.22)
  const bg = [91, 91, 214]

  // Fill inner rect (non-rounded area)
  fillRect(pixels, size, radius, 0, size - radius, size, ...bg)
  fillRect(pixels, size, 0, radius, size, size - radius, ...bg)

  // Fill four rounded corners
  for (const [cx, cy] of [
    [radius, radius],
    [size - radius - 1, radius],
    [radius, size - radius - 1],
    [size - radius - 1, size - radius - 1],
  ]) fillCircleAA(pixels, size, cx, cy, radius, ...bg)

  // White "D" letter, centered
  const letterSize = Math.floor(size * 0.56)
  const lx = Math.floor((size - letterSize * 0.85) / 2)
  const ly = Math.floor((size - letterSize) / 2)
  drawLetterD(pixels, size, lx, ly, letterSize, 255, 255, 255)

  return buildPNG(pixels, size, size)
}

// ── Write files ───────────────────────────────────────────────────────────────
for (const [size, name] of [
  [192, 'icon-192.png'],
  [512, 'icon-512.png'],
  [180, 'apple-touch-icon.png'],
]) {
  const buf = generateIcon(size)
  writeFileSync(join(outDir, name), buf)
  console.log(`✓ ${name}  (${(buf.length / 1024).toFixed(1)} KB)`)
}

console.log('Done.')
