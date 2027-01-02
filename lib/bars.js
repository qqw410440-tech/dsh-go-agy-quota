import { deflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[n] = c >>> 0
}

function crc32(buf, start = 0, end = buf.length) {
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = data.length
  const out = Buffer.allocUnsafe(12 + len)
  out.writeUInt32BE(len, 0)
  out.write(type, 4, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out, 4, 8 + len), 8 + len)
  return out
}

export function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.allocUnsafe((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowSrc = y * stride
    const rowDst = y * (stride + 1)
    raw[rowDst] = 1 // PNG Sub filter compresses horizontal capsule runs tightly
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[rowSrc + x - 4] : 0
      raw[rowDst + 1 + x] = (rgba[rowSrc + x] - left) & 0xff
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

function blendPixel(buf, idx, r, g, b, a) {
  if (a <= 0) return
  if (a >= 0.999) {
    buf[idx] = r
    buf[idx + 1] = g
    buf[idx + 2] = b
    buf[idx + 3] = 255
    return
  }
  const dstA = buf[idx + 3] / 255
  const outA = a + dstA * (1 - a)
  if (outA <= 1e-5) return
  const inv = 1 - a
  buf[idx] = Math.round((r * a + buf[idx] * dstA * inv) / outA)
  buf[idx + 1] = Math.round((g * a + buf[idx + 1] * dstA * inv) / outA)
  buf[idx + 2] = Math.round((b * a + buf[idx + 2] * dstA * inv) / outA)
  buf[idx + 3] = Math.round(outA * 255)
}

function sdRoundRect(px, py, x0, y0, x1, y1, r) {
  const dx = Math.abs(px - (x0 + x1) * 0.5) - ((x1 - x0) * 0.5 - r)
  const dy = Math.abs(py - (y0 + y1) * 0.5) - ((y1 - y0) * 0.5 - r)
  return Math.hypot(dx > 0 ? dx : 0, dy > 0 ? dy : 0) + Math.min(Math.max(dx, dy), 0) - r
}

function fillRoundRect(buf, W, H, x0, y0, x1, y1, r, color, alpha = 1) {
  if (x1 <= x0 || y1 <= y0) return
  const minX = Math.max(0, Math.floor(x0 - 1))
  const maxX = Math.min(W - 1, Math.ceil(x1 + 1))
  const minY = Math.max(0, Math.floor(y0 - 1))
  const maxY = Math.min(H - 1, Math.ceil(y1 + 1))
  const rr = Math.min(r, (x1 - x0) * 0.5, (y1 - y0) * 0.5)
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5
    for (let x = minX; x <= maxX; x++) {
      const cov = clamp01(0.5 - sdRoundRect(x + 0.5, py, x0, y0, x1, y1, rr))
      if (cov > 0) blendPixel(buf, (y * W + x) * 4, color[0], color[1], color[2], cov * alpha)
    }
  }
}

const GLYPHS = {
  '0': [['arc', 0.5, 0.28, 0.34, 0.24, 180, 360], [0.16, 0.28, 0.16, 0.72], [0.84, 0.28, 0.84, 0.72], ['arc', 0.5, 0.72, 0.34, 0.24, 0, 180]],
  '1': [[0.28, 0.22, 0.52, 0.06], [0.52, 0.06, 0.52, 0.94], [0.26, 0.94, 0.78, 0.94]],
  '2': [['arc', 0.5, 0.29, 0.33, 0.23, 190, 385], [0.79, 0.39, 0.16, 0.94], [0.16, 0.94, 0.85, 0.94]],
  '3': [['arc', 0.48, 0.27, 0.32, 0.21, 195, 450], [0.36, 0.48, 0.48, 0.48], ['arc', 0.48, 0.71, 0.35, 0.23, -90, 165]],
  '4': [[0.66, 0.06, 0.14, 0.66], [0.14, 0.66, 0.88, 0.66], [0.66, 0.06, 0.66, 0.94]],
  '5': [[0.8, 0.06, 0.22, 0.06], [0.22, 0.06, 0.19, 0.46], ['arc', 0.49, 0.68, 0.35, 0.26, -125, 160]],
  '6': [['arc', 0.53, 0.28, 0.31, 0.22, 180, 335], [0.22, 0.28, 0.17, 0.68], ['arc', 0.5, 0.69, 0.33, 0.25, 0, 360]],
  '7': [[0.15, 0.06, 0.85, 0.06], [0.85, 0.06, 0.38, 0.94]],
  '8': [['arc', 0.5, 0.27, 0.3, 0.21, 0, 360], ['arc', 0.5, 0.71, 0.34, 0.23, 0, 360]],
  '9': [['arc', 0.5, 0.31, 0.33, 0.25, 0, 360], [0.83, 0.31, 0.78, 0.72], ['arc', 0.47, 0.72, 0.31, 0.22, 0, 155]],
  '.': [['dot', 0.5, 0.89, 1.3]],
  '%': [['arc', 0.26, 0.24, 0.155, 0.155, 0, 360, 0.84], [0.8, 0.1, 0.2, 0.9, 0.9], ['arc', 0.74, 0.76, 0.155, 0.155, 0, 360, 0.84]],
  H: [[0.18, 0.06, 0.18, 0.94], [0.82, 0.06, 0.82, 0.94], [0.18, 0.5, 0.82, 0.5]],
  D: [[0.18, 0.06, 0.18, 0.94], [0.18, 0.06, 0.48, 0.06], [0.18, 0.94, 0.48, 0.94], ['arc', 0.48, 0.5, 0.36, 0.44, -90, 90]],
  W: [[0.08, 0.06, 0.27, 0.94], [0.27, 0.94, 0.5, 0.34], [0.5, 0.34, 0.73, 0.94], [0.73, 0.94, 0.92, 0.06]],
  '-': [[0.2, 0.52, 0.8, 0.52]],
  '~': [['arc', 0.3, 0.52, 0.17, 0.12, 180, 360], ['arc', 0.64, 0.52, 0.17, 0.12, 0, 180]],
  '>': [[0.1, 0.52, 0.86, 0.52], [0.56, 0.24, 0.88, 0.52], [0.56, 0.8, 0.88, 0.52]],
}

const CHAR_W = { '.': 0.36, '1': 0.72, '-': 0.6, '~': 0.78, '>': 0.94, '%': 1.08, W: 1.16, ' ': 0.46 }

function sdSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const len2 = vx * vx + vy * vy
  const t = len2 > 1e-6 ? clamp01(((px - ax) * vx + (py - ay) * vy) / len2) : 0
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

function expandGlyphSegments(glyph, x, y, w, h) {
  const segs = []
  for (const prim of glyph) {
    if (prim[0] === 'arc') {
      const [, cx, cy, rx, ry, a0, a1, wScale = 1] = prim
      const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) / 18))
      for (let i = 0; i < steps; i++) {
        const t0 = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180
        const t1 = ((a0 + ((a1 - a0) * (i + 1)) / steps) * Math.PI) / 180
        segs.push([x + (cx + rx * Math.cos(t0)) * w, y + (cy + ry * Math.sin(t0)) * h, x + (cx + rx * Math.cos(t1)) * w, y + (cy + ry * Math.sin(t1)) * h, wScale])
      }
    } else if (prim[0] === 'dot') {
      const px = x + prim[1] * w
      const py = y + prim[2] * h
      segs.push([px, py, px, py, prim[3] ?? 1.25])
    } else {
      segs.push([x + prim[0] * w, y + prim[1] * h, x + prim[2] * w, y + prim[3] * h, prim[4] ?? 1])
    }
  }
  return segs
}

function measureVectorText(str, fontH, tracking = 2) {
  const baseW = fontH * 0.66
  let total = 0
  for (let i = 0; i < str.length; i++) {
    total += baseW * (CHAR_W[str[i]] ?? 0.88) + (i < str.length - 1 ? tracking : 0)
  }
  return total
}

function drawVectorText(buf, W, H, str, xStart, yTop, fontH, strokeRadius, color, alpha = 1, tracking = 2) {
  const baseW = fontH * 0.66
  let curX = xStart
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    const cw = baseW * (CHAR_W[ch] ?? 0.88)
    const glyph = GLYPHS[ch]
    if (glyph) {
      const segs = expandGlyphSegments(glyph, curX, yTop, cw, fontH)
      const pad = strokeRadius * 1.5 + 1.5
      const minX = Math.max(0, Math.floor(curX - pad))
      const maxX = Math.min(W - 1, Math.ceil(curX + cw + pad))
      const minY = Math.max(0, Math.floor(yTop - pad))
      const maxY = Math.min(H - 1, Math.ceil(yTop + fontH + pad))
      for (let py = minY; py <= maxY; py++) {
        const cy = py + 0.5
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5
          let minD = 1e9
          for (let s = 0; s < segs.length; s++) {
            const sg = segs[s]
            const r = strokeRadius * sg[4]
            if (cx < Math.min(sg[0], sg[2]) - r - 1 || cx > Math.max(sg[0], sg[2]) + r + 1) continue
            if (cy < Math.min(sg[1], sg[3]) - r - 1 || cy > Math.max(sg[1], sg[3]) + r + 1) continue
            const d = sdSegment(cx, cy, sg[0], sg[1], sg[2], sg[3]) - r
            if (d < minD) minD = d
          }
          if (minD < 0.5) blendPixel(buf, (py * W + px) * 4, color[0], color[1], color[2], clamp01(0.5 - minD) * alpha)
        }
      }
    }
    curX += cw + tracking
  }
  return curX
}

// Contrast-verified palette for both Light (#F8FAFE) and Dark (#22252E) themes
const COLORS = {
  good: [32, 180, 118],
  warn: [229, 149, 26],
  bad: [224, 79, 95],
  burnSafeA: [139, 92, 246],
  burnSafeB: [174, 148, 252],
  burnOverA: [244, 63, 94],
  burnOverB: [252, 125, 144],
  slate: [120, 130, 150],
  track: [128, 138, 158],
}

const semanticRgb = (pct) => (pct >= 50 ? COLORS.good : pct >= 20 ? COLORS.warn : COLORS.bad)

function fmtNum(pct) {
  if (!Number.isFinite(pct)) return '0%'
  const r = Math.round(pct * 10) / 10
  return Number.isInteger(r) ? `${r}%` : `${r.toFixed(1)}%`
}

function drawPillBadge(buf, W, H, label, x0, y0, pillW, color) {
  fillRoundRect(buf, W, H, x0, y0, x0 + pillW, y0 + 25, 7, color, 0.16)
  const tw = measureVectorText(label, 13.5, 2)
  drawVectorText(buf, W, H, label, x0 + (pillW - tw) * 0.5, y0 + 5.8, 13.5, 1.32, color, 1, 2)
}

const MAX_BAR_CACHE = 24
const barDataUriCache = new Map()

export function renderGroupDualBarPng({
  percent5h = 100,
  percentWeekly = 100,
  projectedBurnPct = 28,
  projectedAfterPct = 72,
  willExhaustWeekly = false,
  calibrated = false,
} = {}) {
  const W = 560
  const H = 140
  const buf = new Uint8Array(W * H * 4)

  const p5 = Math.max(0, Math.min(100, Number(percent5h) || 0))
  const pW = Math.max(0, Math.min(100, Number(percentWeekly) || 0))
  const burn = Math.max(0, Number(projectedBurnPct) || 0)
  const after = Math.max(0, Math.min(pW, Number.isFinite(projectedAfterPct) ? projectedAfterPct : Math.max(0, pW - burn)))

  const barX0 = 4
  const barX1 = W - 4
  const barW = barX1 - barX0
  const barH = 18
  const barR = 9

  // Row 1: 5H Rolling Quota
  const c5 = semanticRgb(p5)
  drawPillBadge(buf, W, H, '5H', barX0, 6, 46, c5)
  const s5 = fmtNum(p5)
  drawVectorText(buf, W, H, s5, barX1 - measureVectorText(s5, 16.5, 2), 10, 16.5, 1.48, c5, 1, 2)

  fillRoundRect(buf, W, H, barX0, 39, barX1, 39 + barH, barR, COLORS.track, 0.22)
  if (p5 > 0.2) {
    const fillW = p5 >= 99.6 ? barW : Math.max(barH, (p5 / 100) * barW)
    fillRoundRect(buf, W, H, barX0, 39, Math.min(barX1, barX0 + fillW), 39 + barH, barR, c5, 1)
  }

  // Row 2: 7D Weekly Quota + 5H Projected Consumption Slice
  const burnMain = willExhaustWeekly ? COLORS.burnOverA : COLORS.burnSafeA
  const burnStripe = willExhaustWeekly ? COLORS.burnOverB : COLORS.burnSafeB
  const cWBase = semanticRgb(pW)
  const r2Top = 78
  drawPillBadge(buf, W, H, '7D', barX0, r2Top, 46, willExhaustWeekly ? COLORS.burnOverA : cWBase)

  if (burn >= 0.1 && p5 > 0.2) {
    const burnLabel = `${calibrated ? '-' : '~'}${fmtNum(burn)} 5H`
    const pillX0 = barX0 + 54
    const pillW = measureVectorText(burnLabel, 11.8, 1.8) + 18
    fillRoundRect(buf, W, H, pillX0, r2Top + 0.5, pillX0 + pillW, r2Top + 24.5, 7, burnMain, 0.16)
    drawVectorText(buf, W, H, burnLabel, pillX0 + 9, r2Top + 6.5, 11.8, 1.16, burnMain, 1, 1.8)
  }

  const sNow = fmtNum(pW)
  const wNow = measureVectorText(sNow, 16.5, 2)
  if (burn >= 0.2 && pW > 0 && p5 > 0.2) {
    const sAfter = fmtNum(after)
    const wAfter = measureVectorText(sAfter, 16.5, 2)
    const wArrow = measureVectorText('>', 12.5, 1.6)
    const xAfter = barX1 - wAfter
    const xArrow = xAfter - 8 - wArrow
    drawVectorText(buf, W, H, sNow, xArrow - 8 - wNow, r2Top + 4, 16.5, 1.48, cWBase, 1, 2)
    drawVectorText(buf, W, H, '>', xArrow, r2Top + 6.2, 12.5, 1.22, COLORS.slate, 0.85, 1.6)
    drawVectorText(buf, W, H, sAfter, xAfter, r2Top + 4, 16.5, 1.48, willExhaustWeekly ? COLORS.burnOverA : burnMain, 1, 2)
  } else {
    drawVectorText(buf, W, H, sNow, barX1 - wNow, r2Top + 4, 16.5, 1.48, cWBase, 1, 2)
  }

  const yW0 = 111
  const yW1 = yW0 + barH
  const safeEndX = barX0 + (after >= 99.6 ? barW : (after / 100) * barW)
  const weekEndX = barX0 + (pW >= 99.6 ? barW : (pW / 100) * barW)
  const demandEndX = barX0 + (Math.min(100, burn) / 100) * barW
  const gapHalf = after > 0.6 && pW - after > 0.6 ? 1.3 : 0

  for (let y = yW0 - 1; y <= yW1 + 1; y++) {
    if (y < 0 || y >= H) continue
    const py = y + 0.5
    for (let x = barX0 - 1; x <= barX1 + 1; x++) {
      if (x < 0 || x >= W) continue
      const px = x + 0.5
      const outerCov = clamp01(0.5 - sdRoundRect(px, py, barX0, yW0, barX1, yW1, barR))
      if (outerCov <= 0) continue

      const idx = (y * W + x) * 4
      blendPixel(buf, idx, COLORS.track[0], COLORS.track[1], COLORS.track[2], 0.22 * outerCov)

      if (willExhaustWeekly && px > weekEndX && px <= demandEndX) {
        blendPixel(buf, idx, burnMain[0], burnMain[1], burnMain[2], (demandEndX - px < 2.6 ? 0.68 : 0.2) * outerCov)
      }

      if (pW > 0.2 && px <= Math.max(barX0 + 5, weekEndX)) {
        if (gapHalf && Math.abs(px - safeEndX) < gapHalf) continue
        if (px < safeEndX - gapHalf) {
          blendPixel(buf, idx, cWBase[0], cWBase[1], cWBase[2], outerCov)
        } else {
          const stripeMix = clamp01(0.5 - (Math.abs(((px + py) % 11.5) - 5.75) - 2.15)) * 0.56
          blendPixel(
            buf,
            idx,
            Math.round(burnMain[0] * (1 - stripeMix) + burnStripe[0] * stripeMix),
            Math.round(burnMain[1] * (1 - stripeMix) + burnStripe[1] * stripeMix),
            Math.round(burnMain[2] * (1 - stripeMix) + burnStripe[2] * stripeMix),
            outerCov
          )
        }
      }
    }
  }

  return encodeRgbaPng(W, H, buf)
}

export function renderGroupDualBarDataUri(params = {}) {
  const key = [
    Math.round((Number(params.percent5h) || 0) * 10),
    Math.round((Number(params.percentWeekly) || 0) * 10),
    Math.round((Number(params.projectedBurnPct) || 0) * 10),
    Math.round((Number(params.projectedAfterPct) || 0) * 10),
    params.willExhaustWeekly ? 1 : 0,
    params.calibrated ? 1 : 0,
  ].join('|')

  const cached = barDataUriCache.get(key)
  if (cached) return cached

  const uri = `data:image/png;base64,${renderGroupDualBarPng(params).toString('base64')}`
  if (barDataUriCache.size >= MAX_BAR_CACHE) {
    barDataUriCache.delete(barDataUriCache.keys().next().value)
  }
  barDataUriCache.set(key, uri)
  return uri
}
