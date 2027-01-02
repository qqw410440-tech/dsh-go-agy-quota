import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  computeWeeklyProjection,
  createEmptyCalibration,
  formatCountdown,
  formatExactTime,
  parseAgyUsageJson,
  updateRatioCalibration,
} from '../lib/quota.js'
import { buildMiniBar, buildStripData, buildQuotaPanelView, buildCommandsPanelView, CACHE_TTL_MS } from '../lib/view.js'
import { renderGroupDualBarDataUri } from '../lib/bars.js'
import { AGY_COMMANDS, buildCommandActionHandlers } from '../lib/commands.js'
import { classifyAgyError } from '../lib/netcheck.js'
import { PONYTAIL_ID, ensurePonytailInstalled, listLocalSkills, toggleLocalSkill } from '../lib/skills.js'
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

  // Default v1 renders 2 dual-segment Retina 4:1 meter images (Gemini + Claude/GPT) and 0 extra progress rows
  const imageNodes = view.children.filter((n) => n.type === 'image')
  assert.equal(imageNodes.length, 2)
  assert.equal(imageNodes[0].aspect, 4)
  assert.ok(imageNodes[0].src.startsWith('data:image/png;base64,'))
  // Same-day HH:MM:SS trimmed to HH:MM, cross-day MM-DD HH:MM preserved intact!
  assert.ok(imageNodes[0].caption.includes('今天 14:27 · 周 01-02 13:03'), imageNodes[0].caption)
  assert.ok(Buffer.byteLength(JSON.stringify(view), 'utf8') < 30_000)

  // Fallback when host caps lack 'image' renders exact 4 progress bars, never 8
  const fallbackView = buildQuotaPanelView(
    { snapshot: cachedSnap, error: null, activePage: 'quota' },
    { locale: 'zh-CN', components: ['stack', 'row', 'text', 'metric', 'progress', 'actions', 'callout'] },
    now
  )
  const progressNodes = fallbackView.children.filter((n) => n.type === 'progress')
  assert.equal(progressNodes.length, 4)
})

test('calibrates 5h-to-weekly ratio across turns, survives 5h reset, and projects weekly burn segment', async () => {
  const t0 = Date.parse('2026-12-30T07:00:00Z')
  const makeSnap = (f5, fW, reset5h = '2026-12-30T11:27:15Z') =>
    parseAgyUsageJson(
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                buckets: [
                  { id: 'gemini-weekly', name: 'Weekly', window: 'weekly', remaining_fraction: fW, reset_time: '2027-01-02T05:03:33Z' },
                  { id: 'gemini-5h', name: '5h', window: '5h', remaining_fraction: f5, reset_time: reset5h },
                ],
              },
            ],
          },
        },
      }),
      t0
    )

  // Step 1: initial anchor at 5h=56.2%, Weekly=35.8%
  let cal = createEmptyCalibration()
  cal = updateRatioCalibration(cal, makeSnap(0.562, 0.358), t0).calibration
  assert.equal(cal.ratios.gemini, undefined)

  // Step 2: after work, 5h=10.0% (d5=0.462), Weekly=22.864% (dW=0.12936 -> exact ratio 0.28)
  cal = updateRatioCalibration(cal, makeSnap(0.10, 0.22864), t0 + 3600_000).calibration
  assert.equal(cal.ratios.gemini.calibrated, true)
  assert.ok(Math.abs(cal.ratios.gemini.ratio - 0.28) < 0.002)

  // Step 3: 5h refreshes back to 98.9%, Weekly stays at 22.8% -> learned ratio survives reset!
  const refreshedSnap = makeSnap(0.989, 0.228, '2026-12-30T20:01:45Z')
  cal = updateRatioCalibration(cal, refreshedSnap, t0 + 6 * 3600_000).calibration
  assert.equal(cal.ratios.gemini.calibrated, true)
  assert.ok(Math.abs(cal.ratios.gemini.ratio - 0.28) < 0.002)

  // Step 4: verify overdraft projection (98.9% * 0.28 = 27.7% > 22.8% -> weekly hits 0% first!)
  const gOver = refreshedSnap.groups[0]
  const projOver = computeWeeklyProjection(gOver.bucket5h, gOver.bucketWeekly, cal.ratios.gemini)
  assert.equal(projOver.willExhaustWeekly, true)
  assert.equal(projOver.projectedBurnPct, 27.7)
  assert.equal(projOver.projectedAfterPct, 0)

  // Step 5: verify healthy projection (5h=78.4%, Weekly=64.2% -> burn=22.0%, after=42.2%)
  const healthySnap = makeSnap(0.784, 0.642)
  const gOk = healthySnap.groups[0]
  const projOk = computeWeeklyProjection(gOk.bucket5h, gOk.bucketWeekly, cal.ratios.gemini)
  assert.equal(projOk.willExhaustWeekly, false)
  assert.equal(projOk.projectedBurnPct, 22)
  assert.equal(projOk.projectedAfterPct, 42.2)

  // Step 6: verify PNG header (560x140) and LRU cache identity
  const uri1 = renderGroupDualBarDataUri(projOk)
  const uri2 = renderGroupDualBarDataUri(projOk)
  assert.equal(uri1, uri2)
  const pngBytes = Buffer.from(uri1.slice('data:image/png;base64,'.length), 'base64')
  assert.equal(pngBytes.readUInt32BE(16), 560)
  assert.equal(pngBytes.readUInt32BE(20), 140)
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
    { snapshot: snap, error: null, activePage: 'commands', skills: [] },
    { locale: 'zh-CN' },
    now
  )
  assert.equal(switchedView.v, undefined)
  const listNodes = switchedView.children.filter((n) => n.type === 'list')
  assert.equal(listNodes.length, 2)
  assert.equal(listNodes[1].items.length, AGY_COMMANDS.length)
  assert.equal(listNodes[1].items[0].trailing, undefined)

  const cmdPanel = buildCommandsPanelView({ locale: 'zh-CN' })
  assert.equal(cmdPanel.v, undefined)
  assert.equal(cmdPanel.type, 'stack')

  const handlers = buildCommandActionHandlers()
  const compactRes = handlers['cmd:compact']({}, { locale: 'zh-CN' })
  assert.equal(compactRes.insert, '/compact')
  assert.equal(compactRes.copy, '/compact')
  assert.ok([...compactRes.toast].length <= 40)

  const ponytailRes = handlers['cmd:ponytail']({}, { locale: 'zh-CN' })
  assert.equal(ponytailRes.insert, '/ponytail ')
  assert.equal(ponytailRes.copy, '/ponytail ')
  assert.ok([...ponytailRes.toast].length <= 40)

  const planRes = handlers['cmd:plan']({}, { locale: 'zh-CN' })
  assert.equal(planRes.insert, '/plan ')
  assert.equal(planRes.copy, '/plan ')
  assert.ok([...planRes.toast].length <= 40)
})

test('installs on-demand Ponytail preset and toggles both plugin config.json and standalone SKILL.md', async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'agy-skills-test-'))
  const configDir = path.join(tmpRoot, 'config')
  const workspaceDir = path.join(tmpRoot, 'ws')
  try {
    // 1. Seed Ponytail plugin + a workspace standalone skill
    await ensurePonytailInstalled({ configDir })
    const wsSkillDir = path.join(workspaceDir, '.agents', 'skills', 'lit-review')
    await mkdir(wsSkillDir, { recursive: true })
    await writeFile(
      path.join(wsSkillDir, 'SKILL.md'),
      '---\nname: lit-review\ndescription: 文献统计与结项整理规范，自动核对格式\n---\n# Lit Review\n',
      'utf8'
    )

    let skills = await listLocalSkills({ configDir, workspaceDir })
    assert.equal(skills.length, 2)
    assert.equal(skills[0].id, PONYTAIL_ID)
    assert.equal(skills[0].enabled, true)
    for (const s of skills) {
      assert.ok([...s.descZh].length <= 15, `skill descZh too long: ${s.descZh}`)
    }

    // 2. Toggle Ponytail OFF -> verifies config.json plugins.ponytail.enabled === false
    const offRes = await toggleLocalSkill(PONYTAIL_ID, { configDir, workspaceDir })
    assert.equal(offRes.item.enabled, false)
    const cfgAfterOff = JSON.parse(await readFile(path.join(configDir, 'config.json'), 'utf8'))
    assert.equal(cfgAfterOff.plugins.ponytail.enabled, false)

    // ensurePonytailInstalled without forceEnable respects user's OFF preference
    await ensurePonytailInstalled({ configDir })
    const stillOff = await listLocalSkills({ configDir, workspaceDir })
    assert.equal(stillOff[0].enabled, false)

    // 3. Toggle workspace standalone skill OFF -> renames SKILL.md -> SKILL.disabled.md
    const wsId = skills[1].id
    const wsOff = await toggleLocalSkill(wsId, { configDir, workspaceDir })
    assert.equal(wsOff.item.enabled, false)
    await assert.doesNotReject(() => stat(path.join(wsSkillDir, 'SKILL.disabled.md')))

    // Toggle workspace standalone skill back ON -> restores SKILL.md
    const wsOn = await toggleLocalSkill(wsId, { configDir, workspaceDir })
    assert.equal(wsOn.item.enabled, true)
    await assert.doesNotReject(() => stat(path.join(wsSkillDir, 'SKILL.md')))

    // Rejects unknown/untrusted skill IDs
    await assert.rejects(() => toggleLocalSkill('plugin:../evil', { configDir, workspaceDir }))
  } finally {
    await rm(tmpRoot, { recursive: true, force: true })
  }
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
