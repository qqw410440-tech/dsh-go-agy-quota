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
  if (/^gemini models$/i.test(name)) return 'Gemini 模型组（主力）'
  if (/^claude and gpt models$/i.test(name)) return 'Claude 与 GPT 模型组'
  return name
}

function formatPctText(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—'
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`
}

function toLosslessView(view) {
  return JSON.parse(JSON.stringify(view))
}

/**
 * Build the beginner-friendly slash commands section children (`text` + clickable `list`).
 */
export function buildCommandsSectionChildren(locale = 'zh-CN') {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  return [
    {
      type: 'text',
      tone: 'muted',
      text: isEn
        ? 'Tap any command to insert into the chat box (also copied to clipboard). Commands marked "Prefix" leave a trailing space for your task.'
        : '点按即可填入输入框（同步复制到剪贴板）；标有「补需求」的指令末尾已留好空格，可接着输入你的问题。',
    },
    {
      type: 'list',
      items: AGY_COMMANDS.map((item) => {
        const copy = isEn ? item.en : item.zh
        return {
          title: `${copy.name}  ${item.command}`,
          subtitle: copy.desc,
          trailing: item.needsArgs
            ? (isEn ? 'Prefix' : '补需求')
            : (isEn ? 'Insert' : '直填'),
          icon: item.icon,
          action: `cmd:${item.id}`,
        }
      }),
    },
  ]
}

/**
 * Standalone commands panel view (`agy-commands`, opened via `+` -> `AGY指令`).
 */
export function buildCommandsPanelView(caps = {}) {
  const locale = caps?.locale || 'zh-CN'
  return toLosslessView({
    type: 'stack',
    children: buildCommandsSectionChildren(locale),
  })
}

function buildQuotaSectionChildren(state, locale, nowMs) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const tz = resolveDisplayTimeZone()
  const snap = state?.snapshot
  const children = []

  if (state?.error) {
    children.push({
      type: 'callout',
      tone: snap ? 'warn' : 'bad',
      text: isEn
        ? `Refresh failed: ${String(state.error).slice(0, 160)}${snap ? ' (showing cached data)' : ''}`
        : `读取失败：${String(state.error).slice(0, 160)}${snap ? '（当前显示上次缓存）' : ''}`,
    })
  }

  if (!snap) {
    if (!state?.error) {
      children.push({
        type: 'callout',
        tone: 'info',
        text: isEn
          ? 'Reading Antigravity quota via `agy usage --json`…'
          : '正在通过本地 `agy usage --json` 读取反重力额度…',
      })
    }
    children.push({
      type: 'actions',
      items: [
        {
          label: isEn ? 'Refresh Now' : '立即刷新',
          action: 'refresh',
          icon: 'refresh',
        },
      ],
    })
    return children
  }

  // 1. Top primary metric cards (5h & Weekly)
  const p = snap.primary ?? {}
  children.push({
    type: 'row',
    children: [
      {
        type: 'metric',
        label: isEn ? '5-Hour Limit' : '5小时滚动额度',
        value: formatPctText(p.percent5h),
        tone: toneForPercent(p.percent5h),
        caption: formatCountdown(p.resetMs5h, nowMs, locale, p.percent5h),
      },
      {
        type: 'metric',
        label: isEn ? 'Weekly Limit' : '7天周额度',
        value: formatPctText(p.percentWeekly),
        tone: toneForPercent(p.percentWeekly),
        caption: formatCountdown(p.resetMsWeekly, nowMs, locale, p.percentWeekly),
      },
    ],
  })

  // 2. Per-group progress bars + exact reset times & countdowns
  for (const group of snap.groups ?? []) {
    children.push({
      type: 'text',
      text: `**${localizeGroupName(group.name, isEn)}**`,
    })

    const kvItems = []

    if (group.bucket5h) {
      const b = group.bucket5h
      const countdown = formatCountdown(b.resetMs, nowMs, locale, b.percent)
      const exact = formatExactTime(b.resetMs, nowMs, locale, tz)
      children.push({
        type: 'progress',
        label: isEn ? '5-Hour Remaining' : '5小时剩余额度',
        value: b.percent ?? 0,
        max: 100,
        tone: toneForPercent(b.percent),
        caption: `${formatPctText(b.percent)} · ${countdown}`,
      })
      kvItems.push({
        label: isEn ? '5h Reset At' : '5h 重置时间',
        value: b.resetMs ? `${exact}（${countdown.replace(/后重置$/, '后')}）` : countdown,
      })
    }

    if (group.bucketWeekly) {
      const b = group.bucketWeekly
      const countdown = formatCountdown(b.resetMs, nowMs, locale, b.percent)
      const exact = formatExactTime(b.resetMs, nowMs, locale, tz)
      children.push({
        type: 'progress',
        label: isEn ? 'Weekly Remaining' : '周剩余额度',
        value: b.percent ?? 0,
        max: 100,
        tone: toneForPercent(b.percent),
        caption: `${formatPctText(b.percent)} · ${countdown}`,
      })
      kvItems.push({
        label: isEn ? 'Weekly Reset At' : '周额度重置时间',
        value: b.resetMs ? `${exact}（${countdown.replace(/后重置$/, '后')}）` : countdown,
      })
    }

    for (const b of group.buckets ?? []) {
      if (b === group.bucket5h || b === group.bucketWeekly) continue
      const countdown = formatCountdown(b.resetMs, nowMs, locale, b.percent)
      children.push({
        type: 'progress',
        label: b.name,
        value: b.percent ?? 0,
        max: 100,
        tone: toneForPercent(b.percent),
        caption: `${formatPctText(b.percent)} · ${countdown}`,
      })
    }

    if (kvItems.length > 0) {
      children.push({
        type: 'keyValue',
        items: kvItems,
      })
    }
  }

  // 3. Last updated & battery-saving refresh mode metadata
  const updatedExact = formatExactTime(snap.updatedAt, nowMs, locale, tz)
  const updatedAge = formatRelativeAge(snap.updatedAt, nowMs, locale)
  const sourceText = formatSourceLabel(snap.source, locale)

  children.push({
    type: 'keyValue',
    items: [
      {
        label: isEn ? 'Last Checked' : '上次读取时间',
        value: `${updatedExact}（${updatedAge} · ${sourceText}）`,
      },
      {
        label: isEn ? 'Refresh Mode' : '省电刷新策略',
        value: isEn ? 'After each turn + manual' : '每轮对话后自动 + 手动刷新',
      },
    ],
  })

  // 4. Action buttons
  children.push({
    type: 'actions',
    items: [
      {
        label: isEn ? 'Refresh Now' : '立即刷新',
        action: 'refresh',
        icon: 'refresh',
      },
      {
        label: isEn ? 'Copy Summary' : '复制额度摘要',
        action: 'copy',
        icon: 'copy',
      },
    ],
  })

  return children
}

/**
 * Main bottom-sheet view (`agy-quota`):
 * Uses native zero-latency v2 `tabs` ("额度详情" | "快捷指令") when supported by the App,
 * and gracefully falls back to a clean stacked v1 layout on older App versions.
 */
export function buildQuotaPanelView(state, caps = {}, nowMs = Date.now()) {
  const locale = caps?.locale || 'zh-CN'
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en')
  const quotaChildren = buildQuotaSectionChildren(state, locale, nowMs)
  const commandChildren = buildCommandsSectionChildren(locale)

  const supportsTabs = !Array.isArray(caps?.components) || caps.components.includes('tabs')
  if (supportsTabs) {
    return toLosslessView({
      v: 2,
      type: 'stack',
      accent: 'app',
      children: [
        {
          type: 'tabs',
          items: [
            {
              label: isEn ? 'Quota' : '额度详情',
              children: quotaChildren,
            },
            {
              label: isEn ? 'Commands' : '快捷指令',
              children: commandChildren,
            },
          ],
        },
      ],
    })
  }

  return toLosslessView({
    type: 'stack',
    children: [
      ...quotaChildren,
      {
        type: 'text',
        text: isEn ? '**Quick Commands**' : '**AGY 快捷指令**',
      },
      ...commandChildren,
    ],
  })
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
