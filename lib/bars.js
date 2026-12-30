import { deflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  }
  CRC_TABLE[n] = c >>> 0
}

function crc32(buf, start = 0, end = buf.length) {
  let c = 0xffffffff
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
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

  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 8-bit
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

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
  const cx = (x0 + x1) * 0.5
  const cy = (y0 + y1) * 0.5
  const hx = (x1 - x0) * 0.5 - r
  const hy = (y1 - y0) * 0.5 - r
  const dx = Math.abs(px - cx) - hx
  const dy = Math.abs(py - cy) - hy
  const outX = dx > 0 ? dx : 0
  const outY = dy > 0 ? dy : 0
  return Math.hypot(outX, outY) + Math.min(Math.max(dx, dy), 0) - r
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
      const d = sdRoundRect(x + 0.5, py, x0, y0, x1, y1, rr)
      const cov = clamp01(0.5 - d)
      if (cov > 0) {
        blendPixel(buf, (y * W + x) * 4, color[0], color[1], color[2], cov * alpha)
      }
    }
  }
}

// Normalized vector stroke glyphs ([0..1] x [0..1]) for razor-sharp SDF labels on all DPIs
const GLYPHS = {
  '0': [
    ['arc', 0.5, 0.28, 0.34, 0.24, 180, 360],
    [0.16, 0.28, 0.16, 0.72],
    [0.84, 0.28, 0.84, 0.72],
    ['arc', 0.5, 0.72, 0.34, 0.24, 0, 180],
  ],
  '1': [
    [0.28, 0.22, 0.52, 0.06],
    [0.52, 0.06, 0.52, 0.94],
    [0.26, 0.94, 0.78, 0.94],
  ],
  '2': [
    ['arc', 0.5, 0.29, 0.33, 0.23, 190, 385],
    [0.79, 0.39, 0.16, 0.94],
    [0.16, 0.94, 0.85, 0.94],
  ],
  '3': [
    ['arc', 0.48, 0.27, 0.32, 0.21, 195, 450],
    [0.36, 0.48, 0.48, 0.48],
    ['arc', 0.48, 0.71, 0.35, 0.23, -90, 165],
  ],
  '4': [
    [0.66, 0.06, 0.14, 0.66],
    [0.14, 0.66, 0.88, 0.66],
    [0.66, 0.06, 0.66, 0.94],
  ],
  '5': [
    [0.80, 0.06, 0.22, 0.06],
    [0.22, 0.06, 0.19, 0.46],
    ['arc', 0.49, 0.68, 0.35, 0.26, -125, 160],
  ],
  '6': [
    ['arc', 0.53, 0.28, 0.31, 0.22, 180, 335],
    [0.22, 0.28, 0.17, 0.68],
    ['arc', 0.50, 0.69, 0.33, 0.25, 0, 360],
  ],
  '7': [
    [0.15, 0.06, 0.85, 0.06],
    [0.85, 0.06, 0.38, 0.94],
  ],
  '8': [
    ['arc', 0.50, 0.27, 0.30, 0.21, 0, 360],
    ['arc', 0.50, 0.71, 0.34, 0.23, 0, 360],
  ],
  '9': [
    ['arc', 0.50, 0.31, 0.33, 0.25, 0, 360],
    [0.83, 0.31, 0.78, 0.72],
    ['arc', 0.47, 0.72, 0.31, 0.22, 0, 155],
  ],
  '.': [
    ['dot', 0.5, 0.89, 1.3],
  ],
  '%': [
    ['arc', 0.26, 0.24, 0.155, 0.155, 0, 360, 0.84],
    [0.80, 0.10, 0.20, 0.90, 0.9],
    ['arc', 0.74, 0.76, 0.155, 0.155, 0, 360, 0.84],
  ],
  'H': [
    [0.18, 0.06, 0.18, 0.94],
    [0.82, 0.06, 0.82, 0.94],
    [0.18, 0.50, 0.82, 0.50],
  ],
  'D': [
    [0.18, 0.06, 0.18, 0.94],
    [0.18, 0.06, 0.48, 0.06],
    [0.18, 0.94, 0.48, 0.94],
    ['arc', 0.48, 0.50, 0.36, 0.44, -90, 90],
  ],
  'W': [
    [0.08, 0.06, 0.27, 0.94],
    [0.27, 0.94, 0.50, 0.34],
    [0.50, 0.34, 0.73, 0.94],
    [0.73, 0.94, 0.92, 0.06],
  ],
  '-': [
    [0.20, 0.52, 0.80, 0.52],
  ],
  '~': [
    ['arc', 0.30, 0.52, 0.17, 0.12, 180, 360],
    ['arc', 0.64, 0.52, 0.17, 0.12, 0, 180],
  ],
  '>': [
    [0.10, 0.52, 0.86, 0.52],
    [0.56, 0.24, 0.88, 0.52],
    [0.56, 0.80, 0.88, 0.52],
  ],
}

function sdSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const len2 = vx * vx + vy * vy
  const t = len2 > 1e-6 ? clamp01((wx * vx + wy * vy) / len2) : 0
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
        segs.push([
          x + (cx + rx * Math.cos(t0)) * w,
          y + (cy + ry * Math.sin(t0)) * h,
          x + (cx + rx * Math.cos(t1)) * w,
          y + (cy + ry * Math.sin(t1)) * h,
          wScale,
        ])
      }
    } else if (prim[0] === 'dot') {
      const [, dx, dy, wScale = 1.25] = prim
      const px = x + dx * w
      const py = y + dy * h
      segs.push([px, py, px, py, wScale])
    } else {
      segs.push([
        x + prim[0] * w,
        y + prim[1] * h,
        x + prim[2] * w,
        y + prim[3] * h,
        prim[4] ?? 1,
      ])
    }
  }
  return segs
}

function charWidthFactor(ch) {
  if (ch === '.') return 0.36
  if (ch === '1') return 0.72
  if (ch === '-') return 0.60
  if (ch === '~') return 0.78
  if (ch === '>') return 0.94
  if (ch === '%') return 1.08
  if (ch === 'W') return 1.16
  if (ch === ' ') return 0.46
  return 0.88
}

function measureVectorText(str, fontH, tracking = 2) {
  const baseW = fontH * 0.66
  let total = 0
  for (let i = 0; i < str.length; i++) {
    total += baseW * charWidthFactor(str[i])
    if (i < str.length - 1) total += tracking
  }
  return total
}

function drawVectorText(buf, W, H, str, xStart, yTop, fontH, strokeRadius, color, alpha = 1, tracking = 2) {
  const baseW = fontH * 0.66
  let curX = xStart
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    const cw = baseW * charWidthFactor(ch)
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
            // Fast segment AABB reject before hypot
            const loX = (sg[0] < sg[2] ? sg[0] : sg[2]) - r - 1
            const hiX = (sg[0] > sg[2] ? sg[0] : sg[2]) + r + 1
            if (cx < loX || cx > hiX) continue
            const loY = (sg[1] < sg[3] ? sg[1] : sg[3]) - r - 1
            const hiY = (sg[1] > sg[3] ? sg[1] : sg[3]) + r + 1
            if (cy < loY || cy > hiY) continue
            const d = sdSegment(cx, cy, sg[0], sg[1], sg[2], sg[3]) - r
            if (d < minD) minD = d
          }
          if (minD < 0.5) {
            const cov = clamp01(0.5 - minD)
            blendPixel(buf, (py * W + px) * 4, color[0], color[1], color[2], cov * alpha)
          }
        }
      }
    }
    curX += cw + tracking
  }
  return curX
}

// Contrast-verified palette suitable for BOTH Light (#F8FAFE) and Dark (#22252E) surfaces
const COLORS = {
  good: [32, 180, 118],       // #20B476 Emerald
  warn: [229, 149, 26],       // #E5951A Warm Amber
  bad: [224, 79, 95],         // #E04F5F Coral Red
  burnSafeA: [139, 92, 246],  // #8B5CF6 Amethyst Violet (projected 5h slice when weekly survives)
  burnSafeB: [174, 148, 252], // #AE94FC Soft Violet 45° stripe
  burnOverA: [244, 63, 94],   // #F43F5E Rose Red (projected 5h slice when weekly hits 0% first)
  burnOverB: [252, 125, 144], // #FC7D90 Soft Rose 45° stripe
  slate: [120, 130, 150],     // #788296 Neutral slate arrow
  track: [128, 138, 158],     // Translucent stadium track
}

function semanticRgb(pct) {
  if (pct >= 50) return COLORS.good
  if (pct >= 20) return COLORS.warn
  return COLORS.bad
}

function fmtNum(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '0%'
  const r = Math.round(pct * 10) / 10
  return Number.isInteger(r) ? `${r}%` : `${r.toFixed(1)}%`
}

const MAX_BAR_CACHE = 24
const barDataUriCache = new Map()

/**
 * Render a 4:1 (560x140) transparent Retina dual-bar graphic for a model group:
 * - Row 1: [5H] rolling quota capsule bar + current %
 * - Row 2: [7D] weekly quota dual-segment capsule bar (remaining after 5h + striped 5h projected burn)
 *          + [-XX% 5H] badge + "current% -> after%" readout.
 */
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

  // ── ROW 1: 5H Rolling Quota ─────────────────────────────────────
  const c5 = semanticRgb(p5)
  fillRoundRect(buf, W, H, barX0, 6, barX0 + 46, 31, 7, c5, 0.16)
  const w5hTxt = measureVectorText('5H', 13.5, 2)
  drawVectorText(buf, W, H, '5H', barX0 + (46 - w5hTxt) * 0.5, 11.8, 13.5, 1.32, c5, 1, 2)

  const s5 = fmtNum(p5)
  const ws5 = measureVectorText(s5, 16.5, 2)
  drawVectorText(buf, W, H, s5, barX1 - ws5, 10, 16.5, 1.48, c5, 1, 2)

  const y50 = 39
  const y51 = y50 + barH
  fillRoundRect(buf, W, H, barX0, y50, barX1, y51, barR, COLORS.track, 0.22)
  if (p5 > 0.2) {
    const fillW = p5 >= 99.6 ? barW : Math.max(barH, (p5 / 100) * barW)
    fillRoundRect(buf, W, H, barX0, y50, Math.min(barX1, barX0 + fillW), y51, barR, c5, 1)
  }

  // ── ROW 2: 7D Weekly Quota + 5H Projected Consumption Slice ─────
  const burnMain = willExhaustWeekly ? COLORS.burnOverA : COLORS.burnSafeA
  const burnStripe = willExhaustWeekly ? COLORS.burnOverB : COLORS.burnSafeB
  const cWBase = semanticRgb(pW)
  const cBadge7d = willExhaustWeekly ? COLORS.burnOverA : cWBase

  const r2Top = 78
  fillRoundRect(buf, W, H, barX0, r2Top, barX0 + 46, r2Top + 25, 7, cBadge7d, 0.16)
  const w7dTxt = measureVectorText('7D', 13.5, 2)
  drawVectorText(buf, W, H, '7D', barX0 + (46 - w7dTxt) * 0.5, r2Top + 5.8, 13.5, 1.32, cBadge7d, 1, 2)

  // Compact projected burn tag next to [7D]: "-22% 5H" (calibrated) or "~28% 5H" (default estimate)
  if (burn >= 0.1 && p5 > 0.2) {
    const prefix = calibrated ? '-' : '~'
    const burnLabel = `${prefix}${fmtNum(burn)} 5H`
    const burnTextW = measureVectorText(burnLabel, 11.8, 1.8)
    const pillX0 = barX0 + 54
    const pillW = burnTextW + 18
    fillRoundRect(buf, W, H, pillX0, r2Top + 0.5, pillX0 + pillW, r2Top + 24.5, 7, burnMain, 0.16)
    drawVectorText(buf, W, H, burnLabel, pillX0 + 9, r2Top + 6.5, 11.8, 1.16, burnMain, 1, 1.8)
  }

  // Right percentage readout: "64.2% -> 42.2%" or "22.8% -> 0%"
  if (burn >= 0.2 && pW > 0 && p5 > 0.2) {
    const sAfter = fmtNum(after)
    const sNow = fmtNum(pW)
    const wAfter = measureVectorText(sAfter, 16.5, 2)
    const wArrow = measureVectorText('>', 12.5, 1.6)
    const wNow = measureVectorText(sNow, 16.5, 2)
    const xAfter = barX1 - wAfter
    const xArrow = xAfter - 8 - wArrow
    const xNow = xArrow - 8 - wNow
    const afterColor = willExhaustWeekly ? COLORS.burnOverA : burnMain
    drawVectorText(buf, W, H, sNow, xNow, r2Top + 4, 16.5, 1.48, cWBase, 1, 2)
    drawVectorText(buf, W, H, '>', xArrow, r2Top + 6.2, 12.5, 1.22, COLORS.slate, 0.85, 1.6)
    drawVectorText(buf, W, H, sAfter, xAfter, r2Top + 4, 16.5, 1.48, afterColor, 1, 2)
  } else {
    const sNow = fmtNum(pW)
    const wNow = measureVectorText(sNow, 16.5, 2)
    drawVectorText(buf, W, H, sNow, barX1 - wNow, r2Top + 4, 16.5, 1.48, cWBase, 1, 2)
  }

  // Segmented 7D stadium bar clipped cleanly to outer capsule
  const yW0 = 111
  const yW1 = yW0 + barH
  const weekFillW = pW >= 99.6 ? barW : (pW / 100) * barW
  const safeFillW = after >= 99.6 ? barW : (after / 100) * barW
  const safeEndX = barX0 + safeFillW
  const weekEndX = barX0 + weekFillW
  const demandEndX = barX0 + (Math.min(100, burn) / 100) * barW
  const hasGap = after > 0.6 && (pW - after) > 0.6
  const gapHalf = hasGap ? 1.3 : 0

  for (let y = yW0 - 1; y <= yW1 + 1; y++) {
    if (y < 0 || y >= H) continue
    const py = y + 0.5
    for (let x = barX0 - 1; x <= barX1 + 1; x++) {
      if (x < 0 || x >= W) continue
      const px = x + 0.5
      const dOuter = sdRoundRect(px, py, barX0, yW0, barX1, yW1, barR)
      const outerCov = clamp01(0.5 - dOuter)
      if (outerCov <= 0) continue

      const idx = (y * W + x) * 4
      // 1. Base translucent track
      blendPixel(buf, idx, COLORS.track[0], COLORS.track[1], COLORS.track[2], 0.22 * outerCov)

      // 2. Overdraft ghost demand extension [weekEndX .. demandEndX] when 5h needs more than remaining Weekly
      if (willExhaustWeekly && px > weekEndX && px <= demandEndX) {
        const isEndTick = demandEndX - px < 2.6
        blendPixel(
          buf,
          idx,
          burnMain[0],
          burnMain[1],
          burnMain[2],
          (isEndTick ? 0.68 : 0.20) * outerCov
        )
      }

      // 3. Remaining Weekly bar [barX0 .. weekEndX]: [Safe Weekly Color] + [Striped 5H Burn Slice]
      if (pW > 0.2 && px <= Math.max(barX0 + 5, weekEndX)) {
        if (hasGap && Math.abs(px - safeEndX) < gapHalf) {
          continue
        }
        if (px < safeEndX - gapHalf) {
          // Keep Weekly's own semantic color so the highlighted slice truly reads as "a marked segment on the Weekly bar"
          blendPixel(buf, idx, cWBase[0], cWBase[1], cWBase[2], outerCov)
        } else {
          // 45° diagonal hatch segment for projected 5h consumption
          const phase = (px + py) % 11.5
          const stripeDist = Math.abs(phase - 5.75) - 2.15
          const stripeMix = clamp01(0.5 - stripeDist) * 0.56
          const r = Math.round(burnMain[0] * (1 - stripeMix) + burnStripe[0] * stripeMix)
          const g = Math.round(burnMain[1] * (1 - stripeMix) + burnStripe[1] * stripeMix)
          const b = Math.round(burnMain[2] * (1 - stripeMix) + burnStripe[2] * stripeMix)
          blendPixel(buf, idx, r, g, b, outerCov)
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

  const png = renderGroupDualBarPng(params)
  const uri = `data:image/png;base64,${png.toString('base64')}`
  if (barDataUriCache.size >= MAX_BAR_CACHE) {
    const oldestKey = barDataUriCache.keys().next().value
    barDataUriCache.delete(oldestKey)
  }
  barDataUriCache.set(key, uri)
  return uri
}
