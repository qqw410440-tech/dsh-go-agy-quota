import {
  computeWeeklyProjection,
  formatCountdown,
  formatExactTime,
  formatRelativeAge,
  formatSourceLabel,
  normalizeGroupKey,
  resolveDisplayTimeZone,
  toneForPercent,
} from './quota.js'
import { AGY_COMMANDS } from './commands.js'
import { classifyAgyError } from './netcheck.js'
import { renderGroupDualBarDataUri } from './bars.js'

const STRIP_MAX_UNITS = 24
export const CACHE_TTL_MS = 5 * 60_000

/**
 * Truncate strictly within `maxUnits` UTF-16 code units (JSON Schema `maxLength: 24`)
 * without splitting a surrogate pair.
 */
export function truncateUtf16(str, maxUnits = STRIP_MAX_UNITS) {
  const s = String(str ?? '')
  if (s.length <= maxUnits) return s
  let out = ''
  for (const ch of s) {
    if (out.length + ch.length + 1 > maxUnits) break
    out += ch
  }
  return out + '…'
}

/**
 * Build an N-segment inline mini progress bar using geometric blocks (`▰` / `▱`, 1 UTF-16 unit each).
 */
export function buildMiniBar(pct, width = 5) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return '▱'.repeat(width)
  }
  const clamped = Math.max(0, Math.min(100, pct))
  if (clamped <= 0) return '▱'.repeat(width)
  const filled = clamped >= 95
    ? width
    : Math.max(1, Math.min(width - 1, Math.round((clamped / 100) * width)))
  return '▰'.repeat(filled) + '▱'.repeat(width - filled)
}

export function getCacheRemainingMs(cacheWarmAt, nowMs = Date.now()) {
  if (!Number.isFinite(cacheWarmAt) || cacheWarmAt <= 0) return 0
  const elapsed = nowMs - cacheWarmAt
  if (elapsed < 0 || elapsed >= CACHE_TTL_MS) return 0
  return CACHE_TTL_MS - elapsed
}

/**
 * Strip payload above the input box (`composer.strip`, strictly <= 24 UTF-16 units):
 * - Alert priority 1 (VPN unreachable): "VPN未连通 · 点此测网防卡死"
 * - Alert priority 2 (Recent turn failed): "会话报错 · 点此查看恢复指引"
 * - Normal with active 5-min Prompt Cache: "5h▰▰▰▱56% 周▰▰▱▱36% 热4m" (last min: "⏳1m")
 * - Normal with cold cache (> 5m): "5h▰▰▰▱▱56% 周▰▰▱▱▱36%"
 */
export function buildStripData(state, locale = 'zh-CN', nowMs = Date.now()) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const snap = state?.snapshot

  if (state?.net?.reachable === false) {
    return {
      text: truncateUtf16(isEn ? 'VPN offline · Tap check' : 'VPN未连通 · 点此测网防卡死'),
      icon: 'warning',
      tone: 'bad',
    }
  }

  if (state?.lastFailure && nowMs - state.lastFailure.at < 10 * 60_000) {
    return {
      text: truncateUtf16(isEn ? 'Turn failed · Tap help' : '会话报错 · 点此查看恢复指引'),
      icon: 'warning',
      tone: 'bad',
    }
  }

  if (!snap) {
    if (state?.error) {
      return {
        text: truncateUtf16(isEn ? 'AGY Quota unavailable' : 'AGY 额度未就绪(点此查看)'),
        icon: 'warning',
        tone: 'warn',
      }
    }
    return {
      text: truncateUtf16(isEn ? 'AGY Quota…' : 'AGY 额度读取中…'),
      icon: 'bolt',
      tone: 'muted',
    }
  }

  const p5h = snap.primary?.intPercent5h
  const pWeek = snap.primary?.intPercentWeekly
  const s5h = p5h !== null && p5h !== undefined ? `${p5h}%` : '--'
  const sWeek = pWeek !== null && pWeek !== undefined ? `${pWeek}%` : '--'

  const cacheRemMs = getCacheRemainingMs(state?.cacheWarmAt, nowMs)
  let rawText
  if (cacheRemMs > 0) {
    const remMin = Math.max(1, Math.ceil(cacheRemMs / 60_000))
    const bar5h = buildMiniBar(p5h, 4)
    const barWeek = buildMiniBar(pWeek, 4)
    // Note: '热' and '⏳' (U+23F3) are both single BMP UTF-16 code units (length === 1).
    // Worst case at 100%/100%: "5h▰▰▰▰100% 周▰▰▰▰100% 热5m" === 24 UTF-16 units!
    const cacheTag = remMin <= 1
      ? `⏳1m`
      : (isEn ? `c${remMin}m` : `热${remMin}m`)
    rawText = isEn
      ? `5h${bar5h}${s5h} W${barWeek}${sWeek} ${cacheTag}`
      : `5h${bar5h}${s5h} 周${barWeek}${sWeek} ${cacheTag}`
  } else {
    const bar5h = buildMiniBar(p5h, 5)
    const barWeek = buildMiniBar(pWeek, 5)
    rawText = isEn
      ? `5h${bar5h}${s5h} W${barWeek}${sWeek}`
      : `5h${bar5h}${s5h} 周${barWeek}${sWeek}`
  }

  const candidates = [p5h, pWeek].filter((v) => typeof v === 'number' && Number.isFinite(v))
  const minPct = candidates.length > 0 ? Math.min(...candidates) : null

  let tone = toneForPercent(minPct)
  let icon = minPct !== null && minPct < 20 ? 'warning' : 'bolt'
  if (cacheRemMs > 0 && cacheRemMs <= 60_000 && tone === 'good') {
    // Gentle amber cue in the final 60s before the 5-min prompt cache expires
    tone = 'warn'
  }
  if (state?.error) {
    tone = 'warn'
  }

  return {
    text: truncateUtf16(rawText, STRIP_MAX_UNITS),
    icon,
    tone,
  }
}

function localizeGroupName(name, isEn) {
  if (isEn) return name
  if (/^gemini models$/i.test(name)) return 'Gemini 模型组'
  if (/^claude and gpt models$/i.test(name)) return 'Claude & GPT 组'
  return name
}

function formatPctText(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—'
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`
}

function formatShortResetCaption(bucket, nowMs, locale, tz) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const pctStr = formatPctText(bucket?.percent)
  if (!Number.isFinite(bucket?.resetMs)) {
    if (bucket?.percent !== null && bucket?.percent >= 99.9) {
      return isEn ? `${pctStr} · Unused` : `${pctStr} · 未使用`
    }
    return pctStr
  }
  const exact = formatExactTime(bucket.resetMs, nowMs, locale, tz).replace(/(\d{2}:\d{2}):\d{2}$/, '$1')
  return isEn ? `${pctStr} · Reset ${exact}` : `${pctStr} · ${exact} 重置`
}

function canRenderImage(caps) {
  return !Array.isArray(caps?.components) || caps.components.includes('image')
}

function formatGroupDualBarCaption(group, proj, nowMs, locale, tz) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const b5 = group?.bucket5h
  const bW = group?.bucketWeekly
  const unusedBoth =
    !Number.isFinite(b5?.resetMs) &&
    !Number.isFinite(bW?.resetMs) &&
    (b5?.percent ?? 0) >= 99.9 &&
    (bW?.percent ?? 0) >= 99.9

  let resetLine
  if (unusedBoth) {
    resetLine = isEn ? 'Unused (timer starts on first use)' : '尚未消耗（使用后开始计时）'
  } else {
    const r5 = Number.isFinite(b5?.resetMs)
      ? formatExactTime(b5.resetMs, nowMs, locale, tz).replace(/(\d{2}:\d{2}):\d{2}$/, '$1')
      : (isEn ? 'Unused' : '未使用')
    const rW = Number.isFinite(bW?.resetMs)
      ? formatExactTime(bW.resetMs, nowMs, locale, tz).replace(/(\d{2}:\d{2}):\d{2}$/, '$1')
      : (isEn ? 'Unused' : '未使用')
    resetLine = isEn
      ? `Reset: 5h ${r5} · Wk ${rW}`
      : `重置：5h ${r5} · 周 ${rW}`
  }

  let projLine = ''
  const approx = proj.calibrated ? '' : '~'
  if ((proj.percentWeekly ?? 0) <= 0.1) {
    projLine = isEn ? 'Weekly quota exhausted until reset' : '周额度已用尽，需等待重置'
  } else if ((proj.percent5h ?? 0) <= 0.2 || (proj.projectedBurnPct ?? 0) < 0.1) {
    projLine = isEn ? 'Current 5h window exhausted' : '本轮 5h 已用尽，等重置后恢复'
  } else if (proj.willExhaustWeekly) {
    projLine = isEn
      ? `Red stripe: full 5h needs ${approx}${formatPctText(proj.projectedBurnPct)} weekly (weekly hits 0% first)`
      : `红斜纹：跑完本轮5h需周 ${approx}${formatPctText(proj.projectedBurnPct)}（周额度会先见底）`
  } else {
    projLine = isEn
      ? `Violet stripe: full 5h uses ${approx}${formatPctText(proj.projectedBurnPct)} weekly (${formatPctText(proj.projectedAfterPct)} left)`
      : `紫斜纹：跑完本轮5h耗周 ${approx}${formatPctText(proj.projectedBurnPct)}（跑满后周剩 ${formatPctText(proj.projectedAfterPct)}）`
  }

  return [resetLine, projLine].filter(Boolean).join('\n')
}

function toLosslessView(view) {
  return JSON.parse(JSON.stringify(view))
}

export function buildCommandsSectionChildren(locale = 'zh-CN', { showBackToQuota = false } = {}) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const children = [
    {
      type: 'text',
      tone: 'muted',
      text: isEn
        ? 'Tap any item to insert into the input box (also copied to clipboard).'
        : '点按任意指令即填入输入框（同步复制）；下拉面板即可返回对话发送。',
    },
    {
      type: 'list',
      items: AGY_COMMANDS.map((item) => {
        const copy = isEn ? item.en : item.zh
        return {
          title: `${copy.name}  ${item.command}`,
          subtitle: copy.desc,
          icon: item.icon,
          action: `cmd:${item.id}`,
        }
      }),
    },
  ]

  if (showBackToQuota) {
    children.push({
      type: 'actions',
      items: [
        {
          label: isEn ? 'Back to Quota' : '返回额度详情',
          action: 'view:quota',
          icon: 'chart',
          style: 'plain',
        },
      ],
    })
  }

  return children
}

export function buildCommandsPanelView(caps = {}) {
  const locale = caps?.locale || 'zh-CN'
  return toLosslessView({
    type: 'stack',
    children: buildCommandsSectionChildren(locale, { showBackToQuota: false }),
  })
}

function buildDiagnosticsCallout(state, isEn, nowMs) {
  if (state?.net?.reachable === false) {
    return {
      type: 'callout',
      tone: 'bad',
      text: isEn
        ? 'Google is unreachable (VPN off or disconnected). Turn on VPN (US/SG/JP, avoid HK) and tap "Refresh & Check" before sending to prevent M427 session freeze.'
        : '当前无法连接 Google（VPN 未开或断连）。请先连上 新加坡/日本/美国 节点（避开香港 HK），再点下方「刷新与测网」，可防止会话卡死报 M427。',
    }
  }

  const errKind = state?.error ? classifyAgyError(state.error) : null
  if (errKind === 'unsupported_region') {
    return {
      type: 'callout',
      tone: 'bad',
      text: isEn
        ? 'Current VPN region is unsupported ("not available in your location", e.g. HK). Switch proxy node to Singapore, Japan, or US and tap "Refresh & Check".'
        : '当前 VPN 节点地区不受支持（如香港 HK 会报 not available in your location）。请切换至 新加坡 / 日本 / 美国 节点后点「刷新与测网」。',
    }
  }

  if (state?.lastFailure && nowMs - state.lastFailure.at < 10 * 60_000) {
    return {
      type: 'callout',
      tone: 'warn',
      text: isEn
        ? 'Last turn failed: ① If "not available in your location", switch VPN to SG/JP/US; ② If "<0.1s M427 model not found", ensure VPN is connected, tap "Refresh & Check", then restart local engine once.'
        : '检测到刚发生会话报错：① 若报 location 地区不支持，请将 VPN 换至新加坡/日本/美国（避开香港）；② 若 <0.1秒 报 M427，说明断网唤醒卡死了进程，请连稳 VPN 后去「引擎」页重启一次（建议给 DSH Go 开分应用代理）。',
    }
  }

  if (state?.error) {
    return {
      type: 'callout',
      tone: state?.snapshot ? 'warn' : 'bad',
      text: isEn
        ? `Quota read error: ${String(state.error).slice(0, 140)}`
        : `额度读取提示：${String(state.error).slice(0, 140)}`,
    }
  }

  return null
}

export function buildQuotaPanelView(state, caps = {}, nowMs = Date.now()) {
  const locale = caps?.locale || 'zh-CN'
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')

  if (state?.activePage === 'commands') {
    return toLosslessView({
      type: 'stack',
      children: buildCommandsSectionChildren(locale, { showBackToQuota: true }),
    })
  }

  const tz = resolveDisplayTimeZone()
  const snap = state?.snapshot
  const children = []

  const diag = buildDiagnosticsCallout(state, isEn, nowMs)
  if (diag) {
    children.push(diag)
  }

  if (!snap) {
    if (!diag) {
      children.push({
        type: 'callout',
        tone: 'info',
        text: isEn
          ? 'Reading Antigravity quota…'
          : '正在读取反重力额度…',
      })
    }
    children.push({
      type: 'actions',
      items: [
        {
          label: isEn ? 'Refresh & Check' : '刷新与测网',
          action: 'refresh',
          icon: 'refresh',
          style: 'primary',
        },
        {
          label: isEn ? 'Commands' : '快捷指令',
          action: 'view:commands',
          icon: 'command',
          style: 'plain',
        },
      ],
    })
    return toLosslessView({ type: 'stack', children })
  }

  // 1. Top hero metrics
  const p = snap.primary ?? {}
  children.push({
    type: 'row',
    children: [
      {
        type: 'metric',
        label: isEn ? 'Gemini · 5h' : 'Gemini · 5小时',
        value: formatPctText(p.percent5h),
        tone: toneForPercent(p.percent5h),
        caption: formatCountdown(p.resetMs5h, nowMs, locale, p.percent5h),
      },
      {
        type: 'metric',
        label: isEn ? 'Gemini · Weekly' : 'Gemini · 周额度',
        value: formatPctText(p.percentWeekly),
        tone: toneForPercent(p.percentWeekly),
        caption: formatCountdown(p.resetMsWeekly, nowMs, locale, p.percentWeekly),
      },
    ],
  })

  // 2. Per-group quota meters (4:1 dual-segment Retina graphic with progress fallback)
  const useDualBarImage = canRenderImage(caps)
  for (const group of snap.groups ?? []) {
    const localizedName = localizeGroupName(group.name, isEn)
    children.push({
      type: 'text',
      text: `**${localizedName}**`,
    })

    const shownIds = new Set()
    const groupKey = normalizeGroupKey(group.name)
    const ratioEntry = state?.calibration?.ratios?.[groupKey] ?? null

    if (group.bucket5h && group.bucketWeekly && useDualBarImage) {
      shownIds.add(group.bucket5h.id)
      shownIds.add(group.bucketWeekly.id)
      const proj = computeWeeklyProjection(group.bucket5h, group.bucketWeekly, ratioEntry)
      children.push({
        type: 'image',
        src: renderGroupDualBarDataUri(proj),
        aspect: 4,
        alt: isEn
          ? `${localizedName}: 5h ${formatPctText(proj.percent5h)}, Weekly ${formatPctText(proj.percentWeekly)}`
          : `${localizedName}：5h ${formatPctText(proj.percent5h)}，周 ${formatPctText(proj.percentWeekly)}`,
        caption: formatGroupDualBarCaption(group, proj, nowMs, locale, tz),
      })
    } else {
      if (group.bucket5h) {
        const b = group.bucket5h
        shownIds.add(b.id)
        children.push({
          type: 'progress',
          label: isEn ? '5-Hour' : '5小时额度',
          value: b.percent ?? 0,
          max: 100,
          tone: toneForPercent(b.percent),
          caption: formatShortResetCaption(b, nowMs, locale, tz),
        })
      }

      if (group.bucketWeekly) {
        const b = group.bucketWeekly
        shownIds.add(b.id)
        const proj = group.bucket5h
          ? computeWeeklyProjection(group.bucket5h, b, ratioEntry)
          : null
        const baseCaption = formatShortResetCaption(b, nowMs, locale, tz)
        const projSuffix = proj && proj.projectedBurnPct >= 0.1
          ? (isEn
              ? ` (after 5h: ${proj.calibrated ? '' : '~'}${formatPctText(proj.projectedAfterPct)})`
              : `（跑完5h剩 ${proj.calibrated ? '' : '~'}${formatPctText(proj.projectedAfterPct)}）`)
          : ''
        children.push({
          type: 'progress',
          label: isEn ? 'Weekly' : '7天周额度',
          value: b.percent ?? 0,
          max: 100,
          tone: proj?.willExhaustWeekly ? 'bad' : toneForPercent(b.percent),
          caption: `${baseCaption}${projSuffix}`,
        })
      }
    }

    for (const b of group.buckets ?? []) {
      if (shownIds.has(b.id) || b.window === '5h' || b.window === 'weekly') continue
      children.push({
        type: 'progress',
        label: b.name,
        value: b.percent ?? 0,
        max: 100,
        tone: toneForPercent(b.percent),
        caption: formatShortResetCaption(b, nowMs, locale, tz),
      })
    }
  }

  // 3. Prompt Cache warmth & network latency status line (concise, zero clutter)
  const cacheRemMs = getCacheRemainingMs(state?.cacheWarmAt, nowMs)
  if (cacheRemMs > 0) {
    const mins = Math.floor(cacheRemMs / 60_000)
    const secs = Math.floor((cacheRemMs % 60_000) / 1000)
    const timeLeft = mins > 0 ? `${mins}分${secs}秒` : `${secs}秒`
    children.push({
      type: 'text',
      tone: 'muted',
      text: isEn
        ? `Prompt Cache warm: ~${mins}m ${secs}s left (follow-ups & /compact use ~90% cheaper cached input)`
        : `缓存余温：约剩 ${timeLeft}（趁热追问或起身前 /compact 可享约 1 折缓存输入）`,
    })
  }

  const updatedExact = formatExactTime(snap.updatedAt, nowMs, locale, tz)
  const updatedAge = formatRelativeAge(snap.updatedAt, nowMs, locale)
  const netBadge = state?.net?.reachable === true && state?.net?.latencyMs
    ? (isEn ? ` · Google ${state.net.latencyMs}ms` : ` · 连通 ${state.net.latencyMs}ms`)
    : ''
  children.push({
    type: 'text',
    tone: 'muted',
    text: isEn
      ? `Updated ${updatedExact} (${updatedAge} · ${formatSourceLabel(snap.source, locale)})${netBadge}`
      : `更新于 ${updatedExact}（${updatedAge} · ${formatSourceLabel(snap.source, locale)}）${netBadge}`,
  })

  // 4. Sleek 2-pill side-by-side bottom bar
  children.push({
    type: 'actions',
    items: [
      {
        label: isEn ? 'Refresh & Check' : '刷新与测网',
        action: 'refresh',
        icon: 'refresh',
        style: 'plain',
      },
      {
        label: isEn ? 'Commands' : '快捷指令',
        action: 'view:commands',
        icon: 'command',
        style: 'primary',
      },
    ],
  })

  return toLosslessView({ type: 'stack', children })
}

export function buildTextSummary(state, locale = 'zh-CN', nowMs = Date.now()) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const snap = state?.snapshot
  if (!snap) {
    return isEn ? 'AGY Quota: unavailable' : '反重力额度：暂无数据'
  }
  const tz = resolveDisplayTimeZone()
  const lines = []
  for (const g of snap.groups ?? []) {
    lines.push(`[${localizeGroupName(g.name, isEn)}]`)
    if (g.bucket5h) {
      const b = g.bucket5h
      const reset = b.resetMs
        ? `${formatExactTime(b.resetMs, nowMs, locale, tz)} (${formatCountdown(b.resetMs, nowMs, locale, b.percent)})`
        : formatCountdown(b.resetMs, nowMs, locale, b.percent)
      lines.push(`- 5h: ${formatPctText(b.percent)} | ${reset}`)
    }
    if (g.bucketWeekly) {
      const b = g.bucketWeekly
      const ratioEntry = state?.calibration?.ratios?.[normalizeGroupKey(g.name)] ?? null
      const proj = g.bucket5h ? computeWeeklyProjection(g.bucket5h, b, ratioEntry) : null
      const projNote = proj && proj.projectedBurnPct >= 0.1
        ? (isEn
            ? ` (full 5h -> ${proj.calibrated ? '' : '~'}${formatPctText(proj.projectedAfterPct)})`
            : ` (跑完5h预计剩 ${proj.calibrated ? '' : '~'}${formatPctText(proj.projectedAfterPct)})`)
        : ''
      const reset = b.resetMs
        ? `${formatExactTime(b.resetMs, nowMs, locale, tz)} (${formatCountdown(b.resetMs, nowMs, locale, b.percent)})`
        : formatCountdown(b.resetMs, nowMs, locale, b.percent)
      lines.push(`- ${isEn ? 'Weekly' : '周额度'}: ${formatPctText(b.percent)}${projNote} | ${reset}`)
    }
  }
  lines.push(
    `${isEn ? 'Checked' : '读取时间'}: ${formatExactTime(snap.updatedAt, nowMs, locale, tz)}`
  )
  return lines.join('\n')
}
