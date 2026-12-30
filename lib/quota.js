import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'

const CANDIDATE_AGY_BINS = [
  process.env.AGY_BIN,
  'agy',
  '/usr/local/bin/agy',
  '/usr/bin/agy',
  '/root/.local/bin/agy',
].filter(Boolean)

function execFileAsync(bin, args, options) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout
        err.stderr = stderr
        reject(err)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

async function resolveAgyBinary() {
  for (const candidate of CANDIDATE_AGY_BINS) {
    if (!candidate.includes('/')) continue
    try {
      await access(candidate, fsConstants.X_OK)
      return candidate
    } catch {
      // try next
    }
  }
  return 'agy'
}

export function clampPercent(fraction) {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return null
  const raw = Math.max(0, Math.min(1, fraction)) * 100
  return Math.round(raw * 10) / 10
}

export function roundIntPercent(fraction) {
  const pct = clampPercent(fraction)
  return pct === null ? null : Math.round(pct)
}

export function toneForPercent(pct) {
  if (pct === null || !Number.isFinite(pct)) return 'info'
  if (pct >= 50) return 'good'
  if (pct >= 20) return 'warn'
  return 'bad'
}

/**
 * Default 5h -> Weekly pool ratio before empirical calibration (~28% of Weekly per 100% 5h bar).
 * Within each Antigravity model group, every turn deducts `cost / Limit_5h` and `cost / Limit_Weekly`,
 * so `ΔWeekly / Δ5h = Limit_5h / Limit_Weekly` is an invariant constant for the user's tier.
 */
export const DEFAULT_5H_TO_WEEKLY_RATIO = 0.28
const MIN_VALID_RATIO = 0.02
const MAX_VALID_RATIO = 1.05
const MIN_CALIBRATION_DELTA_5H = 0.008 // >= 0.8% cumulative 5h drop from window anchor

export function normalizeGroupKey(groupName) {
  const s = String(groupName ?? '').trim().toLowerCase()
  if (s.includes('gemini')) return 'gemini'
  if (s.includes('claude') || s.includes('gpt') || s.includes('3p')) return '3p'
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default'
}

export function createEmptyCalibration() {
  return {
    ratios: {},
    anchors: {},
  }
}

function isSameWindow(anchor, frac5h, fracWeekly, resetMs5h, resetMsWeekly) {
  if (!anchor || typeof anchor.frac5h !== 'number' || typeof anchor.fracWeekly !== 'number') {
    return false
  }
  // If either remaining fraction jumped upward by > 0.2%, a quota reset occurred
  if (frac5h > anchor.frac5h + 0.002 || fracWeekly > anchor.fracWeekly + 0.002) {
    return false
  }
  if (Number.isFinite(anchor.resetMs5h) && Number.isFinite(resetMs5h)) {
    if (Math.abs(resetMs5h - anchor.resetMs5h) > 30 * 60_000) return false
  }
  if (Number.isFinite(anchor.resetMsWeekly) && Number.isFinite(resetMsWeekly)) {
    if (Math.abs(resetMsWeekly - anchor.resetMsWeekly) > 60 * 60_000) return false
  }
  return true
}

/**
 * Update empirical 5h -> Weekly conversion ratios per model group from consecutive quota snapshots.
 * Returns `{ calibration, changed }`.
 */
export function updateRatioCalibration(prevCalibration, snapshot, nowMs = Date.now()) {
  const base = prevCalibration && typeof prevCalibration === 'object'
    ? prevCalibration
    : createEmptyCalibration()
  const ratios = { ...(base.ratios ?? {}) }
  const anchors = { ...(base.anchors ?? {}) }
  let changed = false

  for (const group of snapshot?.groups ?? []) {
    const f5 = group?.bucket5h?.remainingFraction
    const fW = group?.bucketWeekly?.remainingFraction
    if (typeof f5 !== 'number' || !Number.isFinite(f5) || typeof fW !== 'number' || !Number.isFinite(fW)) {
      continue
    }
    const key = normalizeGroupKey(group.name)
    const r5 = group.bucket5h?.resetMs ?? null
    const rW = group.bucketWeekly?.resetMs ?? null
    const anchor = anchors[key]

    if (!isSameWindow(anchor, f5, fW, r5, rW)) {
      anchors[key] = {
        frac5h: f5,
        fracWeekly: fW,
        resetMs5h: r5,
        resetMsWeekly: rW,
        updatedAt: nowMs,
      }
      changed = true
      continue
    }

    const d5 = anchor.frac5h - f5
    const dW = anchor.fracWeekly - fW
    if (d5 >= MIN_CALIBRATION_DELTA_5H && dW > 0.0005) {
      const observed = dW / d5
      if (observed >= MIN_VALID_RATIO && observed <= MAX_VALID_RATIO) {
        const clampedObs = Math.min(1.0, observed)
        const existing = ratios[key]
        let nextRatio = clampedObs
        let nextWeight = d5
        if (existing?.calibrated && typeof existing.ratio === 'number' && Number.isFinite(existing.ratio)) {
          const prevWeight = Math.min(0.6, Math.max(0.02, Number(existing.sampleWeight) || 0.05))
          nextWeight = Math.min(1.0, prevWeight + d5)
          nextRatio = (existing.ratio * prevWeight + clampedObs * d5) / (prevWeight + d5)
        }
        ratios[key] = {
          ratio: Math.round(nextRatio * 10000) / 10000,
          calibrated: true,
          sampleWeight: Math.round(nextWeight * 10000) / 10000,
          updatedAt: nowMs,
        }
        // Advance anchor after accumulating a solid chunk so calibration stays fresh without losing small-turn precision
        anchors[key] = {
          frac5h: f5,
          fracWeekly: fW,
          resetMs5h: r5,
          resetMsWeekly: rW,
          updatedAt: nowMs,
        }
        changed = true
      }
    }
  }

  return {
    calibration: { ratios, anchors },
    changed,
  }
}

/**
 * Compute how much of the Weekly quota will be consumed if the remaining 5h quota runs down to 0%.
 */
export function computeWeeklyProjection(bucket5h, bucketWeekly, ratioEntry = null) {
  const p5 = typeof bucket5h?.percent === 'number' && Number.isFinite(bucket5h.percent)
    ? bucket5h.percent
    : null
  const pW = typeof bucketWeekly?.percent === 'number' && Number.isFinite(bucketWeekly.percent)
    ? bucketWeekly.percent
    : null

  const calibrated = Boolean(
    ratioEntry?.calibrated &&
    typeof ratioEntry?.ratio === 'number' &&
    Number.isFinite(ratioEntry.ratio)
  )
  const ratio = calibrated
    ? Math.max(MIN_VALID_RATIO, Math.min(1.0, ratioEntry.ratio))
    : DEFAULT_5H_TO_WEEKLY_RATIO

  if (p5 === null || pW === null) {
    return {
      ratio,
      calibrated,
      percent5h: p5,
      percentWeekly: pW,
      projectedBurnPct: null,
      projectedAfterPct: null,
      burnSlicePct: null,
      willExhaustWeekly: false,
    }
  }

  const f5 = typeof bucket5h?.remainingFraction === 'number' && Number.isFinite(bucket5h.remainingFraction)
    ? Math.max(0, Math.min(1, bucket5h.remainingFraction)) * 100
    : p5
  const fW = typeof bucketWeekly?.remainingFraction === 'number' && Number.isFinite(bucketWeekly.remainingFraction)
    ? Math.max(0, Math.min(1, bucketWeekly.remainingFraction)) * 100
    : pW

  const rawBurn = f5 * ratio
  const rawAfter = Math.max(0, fW - rawBurn)
  const projectedBurnPct = Math.round(rawBurn * 10) / 10
  const projectedAfterPct = Math.round(rawAfter * 10) / 10
  const burnSlicePct = Math.round(Math.min(fW, rawBurn) * 10) / 10
  const willExhaustWeekly = f5 > 0.5 && fW > 0.1 && rawBurn >= fW - 0.05

  return {
    ratio,
    calibrated,
    percent5h: p5,
    percentWeekly: pW,
    projectedBurnPct,
    projectedAfterPct,
    burnSlicePct,
    willExhaustWeekly,
  }
}

/**
 * Parse JSON output from `agy usage --json`.
 */
export function parseAgyUsageJson(rawText, nowMs = Date.now(), source = 'auto') {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) {
    throw new Error('agy usage returned empty output')
  }

  // Extract JSON object even if CLI printed warnings before/after
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  const jsonSlice = firstBrace >= 0 && lastBrace > firstBrace
    ? trimmed.slice(firstBrace, lastBrace + 1)
    : trimmed

  const parsed = JSON.parse(jsonSlice)
  const rawGroups = parsed?.command?.data?.groups
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    throw new Error(parsed?.error || parsed?.response || 'No quota groups found in agy usage output')
  }

  const groups = rawGroups.map((group, idx) => {
    const rawBuckets = Array.isArray(group?.buckets) ? group.buckets : []
    const buckets = rawBuckets.map((b) => {
      const pct = clampPercent(b?.remaining_fraction)
      const intPct = roundIntPercent(b?.remaining_fraction)
      const resetTime = typeof b?.reset_time === 'string' && b.reset_time.trim()
        ? b.reset_time.trim()
        : null
      const resetMs = resetTime ? Date.parse(resetTime) : null
      return {
        id: String(b?.id ?? `${idx}-${b?.window ?? 'bucket'}`),
        name: String(b?.name ?? b?.window ?? 'Quota'),
        window: b?.window === '5h' || b?.window === 'weekly' ? b.window : String(b?.window ?? ''),
        remainingFraction: typeof b?.remaining_fraction === 'number' ? b.remaining_fraction : null,
        percent: pct,
        intPercent: intPct,
        resetTime,
        resetMs: Number.isFinite(resetMs) ? resetMs : null,
      }
    })

    const bucket5h = buckets.find((b) => b.window === '5h' || /5h|five\s*hour/i.test(b.id) || /five\s*hour/i.test(b.name)) ?? null
    const bucketWeekly = buckets.find((b) => b.window === 'weekly' || /week/i.test(b.id) || /week/i.test(b.name)) ?? null

    return {
      name: String(group?.name ?? `Group ${idx + 1}`),
      description: typeof group?.description === 'string' ? group.description : '',
      buckets,
      bucket5h,
      bucketWeekly,
    }
  })

  // Primary group: prefer Gemini Models, otherwise first group
  const primaryGroup = groups.find((g) => /gemini/i.test(g.name)) ?? groups[0]

  return {
    ok: true,
    updatedAt: nowMs,
    source,
    groups,
    primary: {
      groupName: primaryGroup.name,
      percent5h: primaryGroup.bucket5h?.percent ?? null,
      intPercent5h: primaryGroup.bucket5h?.intPercent ?? null,
      resetMs5h: primaryGroup.bucket5h?.resetMs ?? null,
      resetTime5h: primaryGroup.bucket5h?.resetTime ?? null,
      percentWeekly: primaryGroup.bucketWeekly?.percent ?? null,
      intPercentWeekly: primaryGroup.bucketWeekly?.intPercent ?? null,
      resetMsWeekly: primaryGroup.bucketWeekly?.resetMs ?? null,
      resetTimeWeekly: primaryGroup.bucketWeekly?.resetTime ?? null,
    },
  }
}

export async function fetchAgyQuota({ signal, source = 'auto', timeoutMs = 12_000, runner } = {}) {
  if (typeof runner === 'function') {
    const raw = await runner({ signal, timeoutMs })
    return parseAgyUsageJson(raw, Date.now(), source)
  }
  const bin = await resolveAgyBinary()
  const { stdout } = await execFileAsync(bin, ['usage', '--json'], {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    signal,
    env: {
      ...process.env,
      NO_COLOR: '1',
    },
  })
  return parseAgyUsageJson(stdout, Date.now(), source)
}

/**
 * Format countdown string like "4小时52分后重置" / "3天3小时后重置"
 */
export function formatCountdown(resetMs, nowMs = Date.now(), locale = 'zh-CN', percent = null) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  if (!Number.isFinite(resetMs)) {
    if (percent !== null && percent >= 99.9) {
      return isEn ? 'Unused (starts on use)' : '未消耗（使用后开始计时）'
    }
    return isEn ? 'No reset timer' : '暂无重置计时'
  }

  const diffMs = resetMs - nowMs
  if (diffMs <= 0) {
    return isEn ? 'Reset time reached' : '已到重置时间（待刷新）'
  }

  const totalMinutes = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) {
    return isEn
      ? `Resets in ${days}d ${hours}h`
      : `${days}天${hours}小时后重置`
  }
  if (hours > 0) {
    return isEn
      ? `Resets in ${hours}h ${minutes}m`
      : `${hours}小时${minutes}分后重置`
  }
  if (minutes > 0) {
    return isEn
      ? `Resets in ${minutes}m`
      : `${minutes}分钟后重置`
  }
  const seconds = Math.max(1, Math.ceil(diffMs / 1000))
  return isEn ? `Resets in ${seconds}s` : `${seconds}秒后重置`
}

/**
 * Format exact clock timestamp in Asia/Shanghai (UTC+8) when system TZ is UTC/unset,
 * or system local timezone when configured.
 */
export function resolveDisplayTimeZone() {
  const envTz = process.env.AGY_QUOTA_TZ || process.env.TZ
  if (envTz && envTz !== 'UTC' && envTz !== 'Etc/UTC') return envTz
  try {
    const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (sysTz && sysTz !== 'UTC' && sysTz !== 'Etc/UTC') return sysTz
  } catch {
    // fallback below
  }
  return 'Asia/Shanghai'
}

function getDateParts(ms, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const map = {}
  for (const part of fmt.formatToParts(new Date(ms))) {
    map[part.type] = part.value
  }
  // Normalize "24" hour edge case
  if (map.hour === '24') map.hour = '00'
  return map
}

export function formatExactTime(targetMs, nowMs = Date.now(), locale = 'zh-CN', timeZone = resolveDisplayTimeZone()) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  if (!Number.isFinite(targetMs)) {
    return isEn ? '—' : '—'
  }
  const target = getDateParts(targetMs, timeZone)
  const now = getDateParts(nowMs, timeZone)

  const sameDay = target.year === now.year && target.month === now.month && target.day === now.day
  const hm = `${target.hour}:${target.minute}`
  const hms = `${target.hour}:${target.minute}:${target.second}`

  if (sameDay) {
    return isEn ? `Today ${hms}` : `今天 ${hms}`
  }
  return `${target.month}-${target.day} ${hm}`
}

export function formatRelativeAge(updatedAt, nowMs = Date.now(), locale = 'zh-CN') {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  if (!Number.isFinite(updatedAt)) return isEn ? 'Never' : '尚未读取'
  const diffSec = Math.max(0, Math.floor((nowMs - updatedAt) / 1000))
  if (diffSec < 10) return isEn ? 'just now' : '刚刚'
  if (diffSec < 60) return isEn ? `${diffSec}s ago` : `${diffSec}秒前`
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return isEn ? `${mins}m ago` : `${mins}分钟前`
  const hours = Math.floor(mins / 60)
  return isEn ? `${hours}h ago` : `${hours}小时前`
}

export function formatSourceLabel(source, locale = 'zh-CN') {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  switch (source) {
    case 'turn':
      return isEn ? 'after turn' : '对话后自动'
    case 'manual':
      return isEn ? 'manual' : '手动刷新'
    case 'panel':
      return isEn ? 'panel open' : '打开面板'
    case 'foreground':
      return isEn ? 'app foreground' : '切回前台'
    case 'session':
    case 'strip':
      return isEn ? 'session wakeup' : '会话挂载'
    case 'cache':
      return isEn ? 'cached' : '本地缓存'
    default:
      return isEn ? 'initial' : '启动读取'
  }
}
