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

export const isEnLocale = (locale) => typeof locale === 'string' && /^en/i.test(locale)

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
  return Math.round(Math.max(0, Math.min(1, fraction)) * 1000) / 10
}

export function roundIntPercent(fraction) {
  const pct = clampPercent(fraction)
  return pct === null ? null : Math.round(pct)
}

export function toneForPercent(pct) {
  if (pct === null || !Number.isFinite(pct)) return 'info'
  return pct >= 50 ? 'good' : pct >= 20 ? 'warn' : 'bad'
}

/**
 * Default 5h -> Weekly pool ratio before empirical calibration (~28% of Weekly per 100% 5h bar).
 * Within each Antigravity model group, `ΔWeekly / Δ5h = Limit_5h / Limit_Weekly` is constant for the user's tier.
 */
export const DEFAULT_5H_TO_WEEKLY_RATIO = 0.28
const MIN_VALID_RATIO = 0.02
const MAX_VALID_RATIO = 1.05
const MIN_CALIBRATION_DELTA_5H = 0.008

export function normalizeGroupKey(groupName) {
  const s = String(groupName ?? '').trim().toLowerCase()
  if (s.includes('gemini')) return 'gemini'
  if (s.includes('claude') || s.includes('gpt') || s.includes('3p')) return '3p'
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default'
}

export const createEmptyCalibration = () => ({ ratios: {}, anchors: {} })

function isSameWindow(anchor, frac5h, fracWeekly, resetMs5h, resetMsWeekly) {
  if (!anchor || typeof anchor.frac5h !== 'number' || typeof anchor.fracWeekly !== 'number') return false
  if (frac5h > anchor.frac5h + 0.002 || fracWeekly > anchor.fracWeekly + 0.002) return false
  if (Number.isFinite(anchor.resetMs5h) && Number.isFinite(resetMs5h) && Math.abs(resetMs5h - anchor.resetMs5h) > 30 * 60_000) {
    return false
  }
  if (Number.isFinite(anchor.resetMsWeekly) && Number.isFinite(resetMsWeekly) && Math.abs(resetMsWeekly - anchor.resetMsWeekly) > 60 * 60_000) {
    return false
  }
  return true
}

export function updateRatioCalibration(prevCalibration, snapshot, nowMs = Date.now()) {
  const base = prevCalibration && typeof prevCalibration === 'object' ? prevCalibration : createEmptyCalibration()
  const ratios = { ...(base.ratios ?? {}) }
  const anchors = { ...(base.anchors ?? {}) }
  let changed = false

  for (const group of snapshot?.groups ?? []) {
    const f5 = group?.bucket5h?.remainingFraction
    const fW = group?.bucketWeekly?.remainingFraction
    if (!Number.isFinite(f5) || !Number.isFinite(fW)) continue

    const key = normalizeGroupKey(group.name)
    const r5 = group.bucket5h?.resetMs ?? null
    const rW = group.bucketWeekly?.resetMs ?? null
    const anchor = anchors[key]

    if (!isSameWindow(anchor, f5, fW, r5, rW)) {
      anchors[key] = { frac5h: f5, fracWeekly: fW, resetMs5h: r5, resetMsWeekly: rW, updatedAt: nowMs }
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
        if (existing?.calibrated && Number.isFinite(existing.ratio)) {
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
        anchors[key] = { frac5h: f5, fracWeekly: fW, resetMs5h: r5, resetMsWeekly: rW, updatedAt: nowMs }
        changed = true
      }
    }
  }

  return { calibration: { ratios, anchors }, changed }
}

export function computeWeeklyProjection(bucket5h, bucketWeekly, ratioEntry = null) {
  const p5 = Number.isFinite(bucket5h?.percent) ? bucket5h.percent : null
  const pW = Number.isFinite(bucketWeekly?.percent) ? bucketWeekly.percent : null
  const calibrated = Boolean(ratioEntry?.calibrated && Number.isFinite(ratioEntry?.ratio))
  const ratio = calibrated ? Math.max(MIN_VALID_RATIO, Math.min(1.0, ratioEntry.ratio)) : DEFAULT_5H_TO_WEEKLY_RATIO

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

  const f5 = Number.isFinite(bucket5h?.remainingFraction) ? Math.max(0, Math.min(1, bucket5h.remainingFraction)) * 100 : p5
  const fW = Number.isFinite(bucketWeekly?.remainingFraction) ? Math.max(0, Math.min(1, bucketWeekly.remainingFraction)) * 100 : pW
  const rawBurn = f5 * ratio
  const rawAfter = Math.max(0, fW - rawBurn)

  return {
    ratio,
    calibrated,
    percent5h: p5,
    percentWeekly: pW,
    projectedBurnPct: Math.round(rawBurn * 10) / 10,
    projectedAfterPct: Math.round(rawAfter * 10) / 10,
    burnSlicePct: Math.round(Math.min(fW, rawBurn) * 10) / 10,
    willExhaustWeekly: f5 > 0.5 && fW > 0.1 && rawBurn >= fW - 0.05,
  }
}

export function parseAgyUsageJson(rawText, nowMs = Date.now(), source = 'auto') {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) throw new Error('agy usage returned empty output')

  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  const jsonSlice = firstBrace >= 0 && lastBrace > firstBrace ? trimmed.slice(firstBrace, lastBrace + 1) : trimmed
  const parsed = JSON.parse(jsonSlice)
  const rawGroups = parsed?.command?.data?.groups
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) {
    throw new Error(parsed?.error || parsed?.response || 'No quota groups found in agy usage output')
  }

  const groups = rawGroups.map((group, idx) => {
    const rawBuckets = Array.isArray(group?.buckets) ? group.buckets : []
    const buckets = rawBuckets.map((b) => {
      const resetTime = typeof b?.reset_time === 'string' && b.reset_time.trim() ? b.reset_time.trim() : null
      const resetMs = resetTime ? Date.parse(resetTime) : null
      return {
        id: String(b?.id ?? `${idx}-${b?.window ?? 'bucket'}`),
        name: String(b?.name ?? b?.window ?? 'Quota'),
        window: b?.window === '5h' || b?.window === 'weekly' ? b.window : String(b?.window ?? ''),
        remainingFraction: typeof b?.remaining_fraction === 'number' ? b.remaining_fraction : null,
        percent: clampPercent(b?.remaining_fraction),
        intPercent: roundIntPercent(b?.remaining_fraction),
        resetTime,
        resetMs: Number.isFinite(resetMs) ? resetMs : null,
      }
    })
    return {
      name: String(group?.name ?? `Group ${idx + 1}`),
      buckets,
      bucket5h: buckets.find((b) => b.window === '5h' || /5h|five\s*hour/i.test(`${b.id} ${b.name}`)) ?? null,
      bucketWeekly: buckets.find((b) => b.window === 'weekly' || /week/i.test(`${b.id} ${b.name}`)) ?? null,
    }
  })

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
      percentWeekly: primaryGroup.bucketWeekly?.percent ?? null,
      intPercentWeekly: primaryGroup.bucketWeekly?.intPercent ?? null,
      resetMsWeekly: primaryGroup.bucketWeekly?.resetMs ?? null,
    },
  }
}

export async function fetchAgyQuota({ signal, source = 'auto', timeoutMs = 12_000, runner } = {}) {
  if (typeof runner === 'function') {
    return parseAgyUsageJson(await runner({ signal, timeoutMs }), Date.now(), source)
  }
  const bin = await resolveAgyBinary()
  const { stdout } = await execFileAsync(bin, ['usage', '--json'], {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    signal,
    env: { ...process.env, NO_COLOR: '1' },
  })
  return parseAgyUsageJson(stdout, Date.now(), source)
}

export function formatCountdown(resetMs, nowMs = Date.now(), locale = 'zh-CN', percent = null) {
  const isEn = isEnLocale(locale)
  if (!Number.isFinite(resetMs)) {
    return percent !== null && percent >= 99.9
      ? (isEn ? 'Unused (starts on use)' : '未消耗（使用后开始计时）')
      : (isEn ? 'No reset timer' : '暂无重置计时')
  }
  const diffMs = resetMs - nowMs
  if (diffMs <= 0) return isEn ? 'Reset time reached' : '已到重置时间（待刷新）'

  const totalMinutes = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) return isEn ? `Resets in ${days}d ${hours}h` : `${days}天${hours}小时后重置`
  if (hours > 0) return isEn ? `Resets in ${hours}h ${minutes}m` : `${hours}小时${minutes}分后重置`
  if (minutes > 0) return isEn ? `Resets in ${minutes}m` : `${minutes}分钟后重置`
  const seconds = Math.max(1, Math.ceil(diffMs / 1000))
  return isEn ? `Resets in ${seconds}s` : `${seconds}秒后重置`
}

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
  for (const part of fmt.formatToParts(new Date(ms))) map[part.type] = part.value
  if (map.hour === '24') map.hour = '00'
  return map
}

export function formatExactTime(targetMs, nowMs = Date.now(), locale = 'zh-CN', timeZone = resolveDisplayTimeZone()) {
  if (!Number.isFinite(targetMs)) return '—'
  const target = getDateParts(targetMs, timeZone)
  const now = getDateParts(nowMs, timeZone)
  const sameDay = target.year === now.year && target.month === now.month && target.day === now.day
  if (sameDay) {
    const hms = `${target.hour}:${target.minute}:${target.second}`
    return isEnLocale(locale) ? `Today ${hms}` : `今天 ${hms}`
  }
  return `${target.month}-${target.day} ${target.hour}:${target.minute}`
}

export function formatRelativeAge(updatedAt, nowMs = Date.now(), locale = 'zh-CN') {
  const isEn = isEnLocale(locale)
  if (!Number.isFinite(updatedAt)) return isEn ? 'Never' : '尚未读取'
  const diffSec = Math.max(0, Math.floor((nowMs - updatedAt) / 1000))
  if (diffSec < 10) return isEn ? 'just now' : '刚刚'
  if (diffSec < 60) return isEn ? `${diffSec}s ago` : `${diffSec}秒前`
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return isEn ? `${mins}m ago` : `${mins}分钟前`
  const hours = Math.floor(mins / 60)
  return isEn ? `${hours}h ago` : `${hours}小时前`
}

const SOURCE_LABELS = {
  turn: ['after turn', '对话后自动'],
  manual: ['manual', '手动刷新'],
  panel: ['panel open', '打开面板'],
  foreground: ['app foreground', '切回前台'],
  session: ['session wakeup', '会话挂载'],
  strip: ['session wakeup', '会话挂载'],
  cache: ['cached', '本地缓存'],
}

export function formatSourceLabel(source, locale = 'zh-CN') {
  const pair = SOURCE_LABELS[source] || ['initial', '启动读取']
  return isEnLocale(locale) ? pair[0] : pair[1]
}
