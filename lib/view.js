import {
  formatCountdown,
  formatExactTime,
  formatRelativeAge,
  formatSourceLabel,
  resolveDisplayTimeZone,
  toneForPercent,
} from './quota.js'
import { AGY_COMMANDS } from './commands.js'

const STRIP_MAX_CHARS = 24

function truncateChars(str, max = STRIP_MAX_CHARS) {
  const chars = [...String(str ?? '')]
  if (chars.length <= max) return chars.join('')
  return chars.slice(0, max - 1).join('') + '…'
}

/**
 * Build a 5-segment inline mini progress bar using geometric blocks:
 *   95–100% -> ▰▰▰▰▰
 *   70–94%  -> ▰▰▰▰▱
 *   50–69%  -> ▰▰▰▱▱
 *   30–49%  -> ▰▰▱▱▱
 *   1–29%   -> ▰▱▱▱▱
 *   0%      -> ▱▱▱▱▱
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

/**
 * Strip payload above the input box (`composer.strip`, <= 24 chars):
 *   zh: "5h▰▰▰▰▱76% 周▰▰▰▱▱66%" (max 22 chars at 100%/100%)
 *   en: "5h▰▰▰▰▱76% W▰▰▰▱▱66%" (max 22 chars at 100%/100%)
 */
export function buildStripData(state, locale = 'zh-CN') {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const snap = state?.snapshot

  if (!snap) {
    if (state?.error) {
      return {
        text: truncateChars(isEn ? 'AGY Quota unavailable' : 'AGY 额度未就绪(点此查看)'),
        icon: 'warning',
        tone: 'warn',
      }
    }
    return {
      text: truncateChars(isEn ? 'AGY Quota…' : 'AGY 额度读取中…'),
      icon: 'bolt',
      tone: 'muted',
    }
  }

  const p5h = snap.primary?.intPercent5h
  const pWeek = snap.primary?.intPercentWeekly
  const bar5h = buildMiniBar(p5h, 5)
  const barWeek = buildMiniBar(pWeek, 5)
  const s5h = p5h !== null && p5h !== undefined ? `${p5h}%` : '--'
  const sWeek = pWeek !== null && pWeek !== undefined ? `${pWeek}%` : '--'

  const rawText = isEn
    ? `5h${bar5h}${s5h} W${barWeek}${sWeek}`
    : `5h${bar5h}${s5h} 周${barWeek}${sWeek}`

  const candidates = [p5h, pWeek].filter((v) => typeof v === 'number' && Number.isFinite(v))
  const minPct = candidates.length > 0 ? Math.min(...candidates) : null

  let tone = toneForPercent(minPct)
  let icon = minPct !== null && minPct < 20 ? 'warning' : 'bolt'
  if (state?.error) {
    tone = 'warn'
  }

  return {
    text: truncateChars(rawText, STRIP_MAX_CHARS),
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
  // Use concise HH:MM (or MM-DD HH:MM) without seconds so progress captions stay crisp on 1 line
  const exact = formatExactTime(bucket.resetMs, nowMs, locale, tz).replace(/:\d{2}$/, '')
  return isEn ? `${pctStr} · Reset ${exact}` : `${pctStr} · ${exact} 重置`
}

function toLosslessView(view) {
  return JSON.parse(JSON.stringify(view))
}

/**
 * Pure v1 commands list (no v2 extra "插件内容" border box, no trailing badge stealing width).
 */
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

/**
 * Standalone commands panel view (`agy-commands`, opened from `插件` capsule or `+` menu).
 */
export function buildCommandsPanelView(caps = {}) {
  const locale = caps?.locale || 'zh-CN'
  return toLosslessView({
    type: 'stack',
    children: buildCommandsSectionChildren(locale, { showBackToQuota: false }),
  })
}

/**
 * Pure v1 quota & commands view (`agy-quota`):
 * - Uses pure v1 (`type: 'stack'` without `v: 2`) to eliminate the extra "🧩 插件内容" nested box.
 * - Deduplicates buckets by `id` (fixing JSON cache deserialization duplicates).
 * - Clean hierarchy: big metric countdowns at top, exact reset clock times on progress bars,
 *   1-line muted timestamp footer, and a sleek 2-pill bottom bar `[刷新额度] [快捷指令]`.
 */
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

  if (state?.error) {
    children.push({
      type: 'callout',
      tone: snap ? 'warn' : 'bad',
      text: isEn
        ? `Refresh failed: ${String(state.error).slice(0, 160)}${snap ? ' (cached)' : ''}`
        : `读取失败：${String(state.error).slice(0, 160)}${snap ? '（显示上次缓存）' : ''}`,
    })
  }

  if (!snap) {
    if (!state?.error) {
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
          label: isEn ? 'Refresh' : '立即刷新',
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

  // 1. Top hero metrics: bold percentage + human-readable reset countdown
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

  // 2. Per-group progress bars: visual bar + exact reset clock time (zero duplicate bars!)
  for (const group of snap.groups ?? []) {
    children.push({
      type: 'text',
      text: `**${localizeGroupName(group.name, isEn)}**`,
    })

    const shownIds = new Set()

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
      children.push({
        type: 'progress',
        label: isEn ? 'Weekly' : '7天周额度',
        value: b.percent ?? 0,
        max: 100,
        tone: toneForPercent(b.percent),
        caption: formatShortResetCaption(b, nowMs, locale, tz),
      })
    }

    // Compare by bucket `id` (NOT object reference!) so cached JSON snapshots never render twice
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

  // 3. Single-line muted footer timestamp
  const updatedExact = formatExactTime(snap.updatedAt, nowMs, locale, tz)
  const updatedAge = formatRelativeAge(snap.updatedAt, nowMs, locale)
  const sourceText = formatSourceLabel(snap.source, locale)
  children.push({
    type: 'text',
    tone: 'muted',
    text: isEn
      ? `Updated ${updatedExact} (${updatedAge} · ${sourceText})`
      : `更新于 ${updatedExact}（${updatedAge} · ${sourceText}）`,
  })

  // 4. Sleek 2-pill side-by-side bottom bar
  children.push({
    type: 'actions',
    items: [
      {
        label: isEn ? 'Refresh' : '刷新额度',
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
      const reset = b.resetMs
        ? `${formatExactTime(b.resetMs, nowMs, locale, tz)} (${formatCountdown(b.resetMs, nowMs, locale, b.percent)})`
        : formatCountdown(b.resetMs, nowMs, locale, b.percent)
      lines.push(`- ${isEn ? 'Weekly' : '周额度'}: ${formatPctText(b.percent)} | ${reset}`)
    }
  }
  lines.push(
    `${isEn ? 'Checked' : '读取时间'}: ${formatExactTime(snap.updatedAt, nowMs, locale, tz)}`
  )
  return lines.join('\n')
}
