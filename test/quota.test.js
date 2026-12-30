import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAgyUsageJson, formatCountdown, formatExactTime } from '../lib/quota.js'
import { buildMiniBar, buildStripData, buildQuotaPanelView, buildCommandsPanelView } from '../lib/view.js'
import { AGY_COMMANDS, buildCommandActionHandlers } from '../lib/commands.js'
import { createQuotaController } from '../lib/index.js'

const SAMPLE_JSON = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.7143497467041016,
              reset_time: '2027-01-02T05:03:33Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.9789736866950989,
              reset_time: '2026-12-30T06:27:15Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1 },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 },
          ],
        },
      ],
    },
  },
})

test('parses agy usage --json and builds <=24 char mini-bar strip', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const snap = parseAgyUsageJson(SAMPLE_JSON, now, 'turn')

  assert.equal(snap.primary.intPercent5h, 98)
  assert.equal(snap.primary.intPercentWeekly, 71)
  assert.equal(snap.primary.percent5h, 97.9)
  assert.equal(snap.primary.percentWeekly, 71.4)

  assert.equal(buildMiniBar(100), '▰▰▰▰▰')
  assert.equal(buildMiniBar(76), '▰▰▰▰▱')
  assert.equal(buildMiniBar(66), '▰▰▰▱▱')
  assert.equal(buildMiniBar(40), '▰▰▱▱▱')
  assert.equal(buildMiniBar(12), '▰▱▱▱▱')
  assert.equal(buildMiniBar(0), '▱▱▱▱▱')

  const stripZh = buildStripData({ snapshot: snap, error: null }, 'zh-CN')
  assert.equal(stripZh.text, '5h▰▰▰▰▰98% 周▰▰▰▰▱71%')
  assert.ok(stripZh.text.length <= 24)
  assert.equal(stripZh.tone, 'good')

  // Even 100% / 100% stays within 24 UTF-16 code units (22 chars)
  const snap100 = parseAgyUsageJson(
    SAMPLE_JSON.replace('0.7143497467041016', '1').replace('0.9789736866950989', '1'),
    now
  )
  const strip100 = buildStripData({ snapshot: snap100, error: null }, 'zh-CN')
  assert.equal(strip100.text, '5h▰▰▰▰▰100% 周▰▰▰▰▰100%')
  assert.ok(strip100.text.length <= 24)

  const strip100En = buildStripData({ snapshot: snap100, error: null }, 'en-US')
  assert.equal(strip100En.text, '5h▰▰▰▰▰100% W▰▰▰▰▰100%')
  assert.ok(strip100En.text.length <= 24)
})

test('formats countdowns, exact timestamps, and lossless detail panel view', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const snap = parseAgyUsageJson(SAMPLE_JSON, now, 'manual')

  const cd5h = formatCountdown(snap.primary.resetMs5h, now, 'zh-CN', snap.primary.percent5h)
  assert.equal(cd5h, '4小时52分后重置')

  const exact5h = formatExactTime(snap.primary.resetMs5h, now, 'zh-CN', 'Asia/Shanghai')
  assert.equal(exact5h, '今天 14:27:15')

  const view = buildQuotaPanelView({ snapshot: snap, error: null }, { locale: 'zh-CN' }, now)
  assert.equal(view.type, 'stack')
  assert.ok(Array.isArray(view.children))
  assert.ok(Buffer.byteLength(JSON.stringify(view), 'utf8') < 16 * 1024)
})

test('controller deduplicates concurrent refreshes and respects passive staleness', async () => {
  let calls = 0
  const controller = createQuotaController({
    dshGo: { refresh: () => {}, storage: { get: async () => undefined, set: async () => {} } },
    runner: async () => {
      calls += 1
      return SAMPLE_JSON
    },
  })

  await Promise.all([
    controller.refresh({ force: true, source: 'init' }),
    controller.refresh({ force: true, source: 'init' }),
  ])
  assert.equal(calls, 1)

  // Passive refresh right after should skip (power saving)
  await controller.refresh({ force: false, source: 'panel' })
  assert.equal(calls, 1)

  // Manual force refresh always runs
  await controller.refresh({ force: true, source: 'manual' })
  assert.equal(calls, 2)

  controller.dispose()
})

test('yields during session wakeup window and coalesces burst wakeup triggers', async () => {
  let calls = 0
  const controller = createQuotaController({
    dshGo: { refresh: () => {}, storage: { get: async () => undefined, set: async () => {} } },
    wakeupYieldMs: 120,
    passiveStaleMs: 60_000,
    runner: async () => {
      calls += 1
      return SAMPLE_JSON
    },
  })

  // Simulate simultaneous cold boot + session.opened + strip mount burst
  controller.schedulePassiveRefresh('init')
  controller.schedulePassiveRefresh('session')
  controller.schedulePassiveRefresh('strip')

  // Must yield completely during the initial handshake window (0 subprocesses spawned)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(calls, 0)

  // After the quiet yield window passes, coalesces into exactly 1 subprocess call
  await new Promise((r) => setTimeout(r, 110))
  assert.equal(calls, 1)

  // Subsequent strip re-mount within 60s passive cooldown spawns 0 subprocesses
  controller.schedulePassiveRefresh('strip')
  await new Promise((r) => setTimeout(r, 160))
  assert.equal(calls, 1)

  controller.dispose()
})

test('renders dual-tab v2 view, v1 fallback view, and valid command action effects', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const snap = parseAgyUsageJson(SAMPLE_JSON, now, 'manual')

  // v2 tabs view when App supports tabs
  const tabbedView = buildQuotaPanelView(
    { snapshot: snap, error: null },
    { locale: 'zh-CN', components: ['stack', 'row', 'text', 'metric', 'progress', 'keyValue', 'actions', 'list', 'tabs'] },
    now
  )
  assert.equal(tabbedView.v, 2)
  assert.equal(tabbedView.children[0].type, 'tabs')
  assert.equal(tabbedView.children[0].items.length, 2)
  assert.equal(tabbedView.children[0].items[0].label, '额度详情')
  assert.equal(tabbedView.children[0].items[1].label, '快捷指令')

  // Graceful v1 fallback when older App lacks tabs
  const fallbackView = buildQuotaPanelView(
    { snapshot: snap, error: null },
    { locale: 'zh-CN', components: ['stack', 'row', 'text', 'metric', 'progress', 'keyValue', 'actions', 'list'] },
    now
  )
  assert.equal(fallbackView.v, undefined)
  assert.ok(fallbackView.children.some((n) => n.type === 'list'))

  // Dedicated commands sheet
  const cmdPanel = buildCommandsPanelView({ locale: 'zh-CN' })
  assert.equal(cmdPanel.type, 'stack')
  assert.equal(cmdPanel.children[1].items.length, AGY_COMMANDS.length)

  // Command action handlers
  const handlers = buildCommandActionHandlers()
  const compactRes = handlers['cmd:compact']({}, { locale: 'zh-CN' })
  assert.equal(compactRes.insert, '/compact')
  assert.equal(compactRes.copy, '/compact')
  assert.ok([...compactRes.toast].length <= 40)

  const planRes = handlers['cmd:plan']({}, { locale: 'zh-CN' })
  assert.equal(planRes.insert, '/plan ')
  assert.equal(planRes.copy, '/plan ')
  assert.ok([...planRes.toast].length <= 40)
})
