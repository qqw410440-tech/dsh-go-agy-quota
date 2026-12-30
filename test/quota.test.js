import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAgyUsageJson, formatCountdown, formatExactTime } from '../lib/quota.js'
import { buildMiniBar, buildStripData, buildQuotaPanelView, buildCommandsPanelView, CACHE_TTL_MS } from '../lib/view.js'
import { AGY_COMMANDS, buildCommandActionHandlers } from '../lib/commands.js'
import { classifyAgyError } from '../lib/netcheck.js'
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

test('formats countdowns, exact timestamps, and never duplicates bars after JSON cache clone', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const rawSnap = parseAgyUsageJson(SAMPLE_JSON, now, 'manual')
  // Simulate storage cache JSON round-trip where bucket5h !== buckets[1] by reference
  const cachedSnap = JSON.parse(JSON.stringify(rawSnap))

  const cd5h = formatCountdown(cachedSnap.primary.resetMs5h, now, 'zh-CN', cachedSnap.primary.percent5h)
  assert.equal(cd5h, '4小时52分后重置')

  const exact5h = formatExactTime(cachedSnap.primary.resetMs5h, now, 'zh-CN', 'Asia/Shanghai')
  assert.equal(exact5h, '今天 14:27:15')

  const view = buildQuotaPanelView({ snapshot: cachedSnap, error: null, activePage: 'quota' }, { locale: 'zh-CN' }, now)
  // Pure v1 (no v: 2 extra anti-spoofing border box)
  assert.equal(view.v, undefined)
  assert.equal(view.type, 'stack')

  // Must have exact 4 progress bars (2 for Gemini + 2 for Claude/GPT), never 8
  const progressNodes = view.children.filter((n) => n.type === 'progress')
  assert.equal(progressNodes.length, 4)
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

  await controller.refresh({ force: false, source: 'panel' })
  assert.equal(calls, 1)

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

  controller.schedulePassiveRefresh('init')
  controller.schedulePassiveRefresh('session')
  controller.schedulePassiveRefresh('strip')

  await new Promise((r) => setTimeout(r, 60))
  assert.equal(calls, 0)

  await new Promise((r) => setTimeout(r, 110))
  assert.equal(calls, 1)

  controller.schedulePassiveRefresh('strip')
  await new Promise((r) => setTimeout(r, 160))
  assert.equal(calls, 1)

  controller.dispose()
})

test('renders crisp untruncated v1 commands view and valid command action effects', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const snap = parseAgyUsageJson(SAMPLE_JSON, now, 'manual')

  // Every Chinese description stays <= 15 chars so mobile single-line subtitle never ellipses
  for (const cmd of AGY_COMMANDS) {
    assert.ok([...cmd.zh.desc].length <= 15, `${cmd.id} zh desc too long: ${cmd.zh.desc}`)
  }

  const switchedView = buildQuotaPanelView(
    { snapshot: snap, error: null, activePage: 'commands' },
    { locale: 'zh-CN' },
    now
  )
  assert.equal(switchedView.v, undefined)
  const listNode = switchedView.children.find((n) => n.type === 'list')
  assert.equal(listNode.items.length, AGY_COMMANDS.length)
  assert.equal(listNode.items[0].trailing, undefined)

  const cmdPanel = buildCommandsPanelView({ locale: 'zh-CN' })
  assert.equal(cmdPanel.v, undefined)
  assert.equal(cmdPanel.type, 'stack')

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

test('displays 5-min prompt cache warmth within 24 UTF-16 units and expires cleanly', () => {
  const now = Date.parse('2026-12-30T01:35:00Z')
  const snap100 = parseAgyUsageJson(
    SAMPLE_JSON.replace('0.7143497467041016', '1').replace('0.9789736866950989', '1'),
    now
  )

  // Just completed turn (4m20s left -> ceil = 5m)
  const warm5 = buildStripData({ snapshot: snap100, cacheWarmAt: now - 40_000 }, 'zh-CN', now)
  assert.equal(warm5.text, '5h▰▰▰▰100% 周▰▰▰▰100% 热5m')
  assert.ok(warm5.text.length <= 24)

  // Final minute (< 60s left -> ⏳1m + amber warn tone)
  const warm1 = buildStripData({ snapshot: snap100, cacheWarmAt: now - (CACHE_TTL_MS - 30_000) }, 'zh-CN', now)
  assert.equal(warm1.text, '5h▰▰▰▰100% 周▰▰▰▰100% ⏳1m')
  assert.ok(warm1.text.length <= 24)
  assert.equal(warm1.tone, 'warn')

  // English at 100%/100%
  const warmEn = buildStripData({ snapshot: snap100, cacheWarmAt: now - 40_000 }, 'en-US', now)
  assert.equal(warmEn.text, '5h▰▰▰▰100% W▰▰▰▰100% c5m')
  assert.ok(warmEn.text.length <= 24)

  // Expired (>= 5m) -> reverts to normal 5-segment strip
  const cold = buildStripData({ snapshot: snap100, cacheWarmAt: now - CACHE_TTL_MS - 1 }, 'zh-CN', now)
  assert.equal(cold.text, '5h▰▰▰▰▰100% 周▰▰▰▰▰100%')
  assert.equal(cold.tone, 'good')
})

test('detects VPN offline, unsupported location errors, and guards beforeSend non-blockingly', async () => {
  assert.equal(classifyAgyError('This feature is not available in your location.'), 'unsupported_region')
  assert.equal(classifyAgyError('unknown model key MODEL_PLACEHOLDER_M427: model not found'), 'model_placeholder')

  let netOnline = false
  const controller = createQuotaController({
    dshGo: { refresh: () => {}, storage: { get: async () => undefined, set: async () => {} } },
    netProber: async () => ({
      reachable: netOnline,
      latencyMs: netOnline ? 180 : 50,
      checkedAt: Date.now(),
      error: netOnline ? null : 'ENETUNREACH',
    }),
    runner: async () => SAMPLE_JSON,
  })

  // Background probe detects VPN is OFF
  await controller.probeNetwork({ force: true })
  const stripOffline = buildStripData(controller.state, 'zh-CN')
  assert.equal(stripOffline.tone, 'bad')
  assert.ok(stripOffline.text.includes('VPN未连通'))
  assert.ok(stripOffline.text.length <= 24)

  // beforeSend warns immediately (< 1ms) with confirmPrompt <= 160 chars
  const decisionOff = controller.evaluateBeforeSend({ text: 'hello', locale: 'zh-CN' })
  assert.equal(decisionOff.allow, true)
  assert.ok(typeof decisionOff.confirmPrompt === 'string' && decisionOff.confirmPrompt.length <= 160)

  // Turn VPN ON -> probe succeeds -> beforeSend passes silently
  netOnline = true
  await controller.probeNetwork({ force: true })
  const decisionOn = controller.evaluateBeforeSend({ text: 'hello', locale: 'zh-CN' })
  assert.deepEqual(decisionOn, { allow: true })

  controller.dispose()
})
