import { createEmptyCalibration, fetchAgyQuota, updateRatioCalibration } from './quota.js'
import { buildCommandActionHandlers } from './commands.js'
import { classifyAgyError, probeGoogleReachability } from './netcheck.js'
import {
  CACHE_TTL_MS,
  buildCommandsPanelView,
  buildQuotaPanelView,
  buildStripData,
  buildTextSummary,
  getCacheRemainingMs,
} from './view.js'

export const name = 'dsh-go-agy-quota'

export const PASSIVE_STALE_MS = 60_000
export const TURN_COOLDOWN_MS = 3_000
export const WAKEUP_YIELD_MS = 2_800
export const TURN_SETTLE_DELAY_MS = 1_500
export const NET_PROBE_STALE_MS = 25_000
const CACHE_TICK_MS = 30_000
const PANEL_OPEN_DELAY_MS = 350
const STORAGE_KEY = 'agy_quota_snapshot_v1'
const STORAGE_CAL_KEY = 'agy_quota_calibration_v1'

export function createQuotaController({
  dshGo,
  runner,
  netProber,
  wakeupYieldMs = WAKEUP_YIELD_MS,
  turnSettleDelayMs = TURN_SETTLE_DELAY_MS,
  passiveStaleMs = PASSIVE_STALE_MS,
  cacheTickMs = CACHE_TICK_MS,
} = {}) {
  const state = {
    snapshot: null,
    calibration: createEmptyCalibration(),
    error: null,
    loading: false,
    activePage: 'quota',
    cacheWarmAt: 0,
    lastFailure: null,
    net: null,
  }

  /** @type {Set<{ emit: Function, locale: string }>} */
  const stripSubscribers = new Set()
  /** @type {Set<Function>} */
  const panelSubscribers = new Set()

  let inFlight = null
  let netInFlight = null
  let turnTimer = null
  let passiveTimer = null
  let cacheTimer = null
  let disposed = false

  function notifyAll() {
    if (disposed) return
    const now = Date.now()
    for (const sub of stripSubscribers) {
      try {
        sub.emit(buildStripData(state, sub.locale, now))
      } catch {
        // ignore subscriber errors
      }
    }
    for (const emit of panelSubscribers) {
      try {
        emit({
          updatedAt: state.snapshot?.updatedAt ?? null,
          hasError: Boolean(state.error),
          cacheWarmAt: state.cacheWarmAt,
          netReachable: state.net?.reachable ?? null,
          now,
        })
      } catch {
        // ignore
      }
    }
    try {
      dshGo?.refresh?.('agy-quota')
    } catch {
      // ignore
    }
  }

  function stopCacheTimer() {
    if (cacheTimer) {
      clearInterval(cacheTimer)
      cacheTimer = null
    }
  }

  /**
   * Mark the 5-minute implicit Prompt Cache as warm and tick once every 30s.
   * As soon as 5 minutes expire, the timer self-terminates (zero idle drain!).
   */
  function markCacheWarm(atMs = Date.now()) {
    if (disposed) return
    state.cacheWarmAt = atMs
    state.lastFailure = null
    stopCacheTimer()
    notifyAll()

    cacheTimer = setInterval(() => {
      if (disposed || getCacheRemainingMs(state.cacheWarmAt, Date.now()) <= 0) {
        stopCacheTimer()
      }
      notifyAll()
    }, cacheTickMs)
    if (typeof cacheTimer?.unref === 'function') cacheTimer.unref()
  }

  function markTurnFailed(payload) {
    if (disposed) return
    state.lastFailure = {
      at: payload?.at || Date.now(),
      reason: payload?.reason || 'failed',
      sessionId: payload?.scope?.sessionId ?? null,
    }
    notifyAll()
    // Immediately check in background if forgotten VPN caused the failure
    void probeNetwork({ force: true })
  }

  async function probeNetwork({ force = false, signal } = {}) {
    if (disposed) return state.net
    const age = state.net?.checkedAt ? Date.now() - state.net.checkedAt : Infinity
    if (!force && age < NET_PROBE_STALE_MS) return state.net
    if (netInFlight) return netInFlight

    netInFlight = (async () => {
      try {
        const res = typeof netProber === 'function'
          ? await netProber({ signal })
          : await probeGoogleReachability({ signal })
        const prevReachable = state.net?.reachable
        state.net = res
        if (prevReachable !== res.reachable || res.reachable === false) {
          notifyAll()
        }
        return res
      } finally {
        netInFlight = null
      }
    })()

    return netInFlight
  }

  /**
   * Non-blocking (< 1ms!) before-send guard: never awaits network so it can never hit the 300ms timeout.
   * Relies on background probes triggered when the user entered the app/session to type.
   */
  function evaluateBeforeSend(input) {
    const isEn = input?.locale?.toLowerCase?.().startsWith('en')
    const netAge = state.net?.checkedAt ? Date.now() - state.net.checkedAt : Infinity

    // Always kick off a fresh non-blocking probe in background if stale
    if (netAge >= NET_PROBE_STALE_MS) {
      void probeNetwork({ force: true })
    }

    // 1. Known offline VPN within the last 90 seconds
    if (state.net?.reachable === false && netAge < 90_000) {
      return {
        allow: true,
        confirmPrompt: isEn
          ? 'Google is currently unreachable (VPN may be off). Sending now can wedge the session with M427. Turn on US/SG/JP VPN first, or tap Confirm to send anyway.'
          : '检测到当前连不上 Google（可能忘开 VPN）。此时发送易导致反重力模型表超时卡死(M427)，建议点取消并先开好 新加坡/日本/美国 VPN 再发。仍要直接发送吗？',
      }
    }

    // 2. Known unsupported region error from recent check
    if (state.error && classifyAgyError(state.error) === 'unsupported_region') {
      return {
        allow: true,
        confirmPrompt: isEn
          ? 'Your current VPN region appears unsupported (e.g. HK). Switch to SG/JP/US before sending, or tap Confirm to try anyway.'
          : '当前 VPN 节点地区可能不受支持（如香港 HK 会报 location 错误），建议切至 新加坡/日本/美国 节点后再发。仍要继续发送吗？',
      }
    }

    return { allow: true }
  }

  async function loadCachedSnapshot() {
    try {
      const [cached, cachedCal] = await Promise.all([
        dshGo?.storage?.get?.(STORAGE_KEY),
        dshGo?.storage?.get?.(STORAGE_CAL_KEY),
      ])
      if (cachedCal && typeof cachedCal === 'object') {
        state.calibration = {
          ratios: { ...(cachedCal.ratios ?? {}), ...(state.calibration.ratios ?? {}) },
          anchors: { ...(state.calibration.anchors ?? {}), ...(cachedCal.anchors ?? {}) },
        }
      }
      if (cached && typeof cached === 'object' && Array.isArray(cached.groups) && !state.snapshot) {
        state.snapshot = { ...cached, source: 'cache' }
      }
      if (cached || cachedCal) {
        notifyAll()
      }
    } catch {
      // storage is optional on older bridges
    }
  }

  async function saveCachedSnapshot(snapshot) {
    try {
      await dshGo?.storage?.set?.(STORAGE_KEY, snapshot)
    } catch {
      // ignore
    }
  }

  async function saveCachedCalibration(calibration) {
    try {
      await dshGo?.storage?.set?.(STORAGE_CAL_KEY, calibration)
    } catch {
      // ignore
    }
  }

  async function refresh({ force = false, source = 'init', signal } = {}) {
    if (disposed) return state
    const age = state.snapshot?.updatedAt ? Date.now() - state.snapshot.updatedAt : Infinity
    if (!force) {
      if (source === 'turn' && age < TURN_COOLDOWN_MS) return state
      if (source !== 'turn' && age < passiveStaleMs) return state
    }

    if (inFlight) return inFlight

    state.loading = true
    inFlight = (async () => {
      try {
        const snapshot = await fetchAgyQuota({ signal, source, runner })
        const calUpdate = updateRatioCalibration(state.calibration, snapshot, snapshot.updatedAt)
        state.calibration = calUpdate.calibration
        state.snapshot = snapshot
        state.error = null
        // Successful agy API call also proves Google connectivity is healthy!
        if (!state.net || state.net.reachable === false) {
          state.net = { reachable: true, latencyMs: state.net?.latencyMs ?? 0, checkedAt: Date.now(), error: null }
        }
        void saveCachedSnapshot(snapshot)
        if (calUpdate.changed) {
          void saveCachedCalibration(state.calibration)
        }
      } catch (err) {
        if (!signal?.aborted) {
          state.error = err?.stderr?.trim() || err?.message || String(err)
        }
      } finally {
        state.loading = false
        inFlight = null
        notifyAll()
      }
      return state
    })()

    return inFlight
  }

  function schedulePassiveRefresh(source = 'strip', delayMs = wakeupYieldMs) {
    if (disposed) return
    if (passiveTimer) clearTimeout(passiveTimer)
    passiveTimer = setTimeout(() => {
      passiveTimer = null
      void probeNetwork({ force: false })
      void refresh({ force: false, source })
    }, delayMs)
    if (typeof passiveTimer?.unref === 'function') passiveTimer.unref()
  }

  function scheduleTurnRefresh() {
    if (disposed) return
    if (turnTimer) clearTimeout(turnTimer)
    turnTimer = setTimeout(() => {
      turnTimer = null
      void refresh({ force: false, source: 'turn' })
    }, turnSettleDelayMs)
    if (typeof turnTimer?.unref === 'function') turnTimer.unref()
  }

  function dispose() {
    disposed = true
    if (turnTimer) {
      clearTimeout(turnTimer)
      turnTimer = null
    }
    if (passiveTimer) {
      clearTimeout(passiveTimer)
      passiveTimer = null
    }
    stopCacheTimer()
    stripSubscribers.clear()
    panelSubscribers.clear()
  }

  return {
    state,
    stripSubscribers,
    panelSubscribers,
    loadCachedSnapshot,
    probeNetwork,
    evaluateBeforeSend,
    markCacheWarm,
    markTurnFailed,
    refresh,
    schedulePassiveRefresh,
    scheduleTurnRefresh,
    notifyAll,
    dispose,
  }
}

export function apply(ctx, options = {}) {
  ctx.inject(['dshGo'], (nativeCtx) => {
    const dshGo = nativeCtx.dshGo
    const hasLifecycleHooks = typeof dshGo.onEvent === 'function'
    const commandActions = buildCommandActionHandlers()
    const controller = createQuotaController({
      dshGo,
      runner: options.runner,
      netProber: options.netProber,
      wakeupYieldMs: options.wakeupYieldMs,
      turnSettleDelayMs: options.turnSettleDelayMs,
      passiveStaleMs: options.passiveStaleMs,
      cacheTickMs: options.cacheTickMs,
    })
    const disposers = [() => controller.dispose()]

    let lastUnsubscribedSessionId = null
    let lastUnsubscribedAt = 0

    void controller.loadCachedSnapshot().finally(() => {
      controller.schedulePassiveRefresh('init')
    })

    // 1. Status strip right above the input box (`composer.strip`)
    disposers.push(
      dshGo.strip('agy-strip', (scope, emit, caps) => {
        const sub = { emit, locale: caps?.locale || 'zh-CN' }
        controller.stripSubscribers.add(sub)
        emit(buildStripData(controller.state, sub.locale, Date.now()))

        const sid = scope?.sessionId ?? null
        if (!hasLifecycleHooks && sid && sid === lastUnsubscribedSessionId && Date.now() - lastUnsubscribedAt < 300_000) {
          controller.markCacheWarm(Date.now())
          controller.scheduleTurnRefresh()
        } else {
          controller.schedulePassiveRefresh('strip')
        }

        return () => {
          controller.stripSubscribers.delete(sub)
          if (sid) {
            lastUnsubscribedSessionId = sid
            lastUnsubscribedAt = Date.now()
          }
        }
      })
    )

    // 2. Main panel (`agy-quota`)
    disposers.push(
      dshGo.panel('agy-quota', {
        view: (_scope, caps) => buildQuotaPanelView(controller.state, caps, Date.now()),
        data: (_scope, emit) => {
          controller.panelSubscribers.add(emit)
          emit({
            updatedAt: controller.state.snapshot?.updatedAt ?? null,
            hasError: Boolean(controller.state.error),
            cacheWarmAt: controller.state.cacheWarmAt,
            netReachable: controller.state.net?.reachable ?? null,
            now: Date.now(),
          })
          controller.schedulePassiveRefresh('panel', PANEL_OPEN_DELAY_MS)

          const uiTick = setInterval(() => {
            try {
              dshGo.refresh('agy-quota')
            } catch {
              // ignore
            }
          }, 15_000)
          if (typeof uiTick?.unref === 'function') uiTick.unref()

          return () => {
            clearInterval(uiTick)
            controller.panelSubscribers.delete(emit)
            controller.state.activePage = 'quota'
          }
        },
        actions: {
          ...commandActions,
          'view:commands': () => {
            controller.state.activePage = 'commands'
            return { refresh: 'agy-quota' }
          },
          'view:quota': () => {
            controller.state.activePage = 'quota'
            return { refresh: 'agy-quota' }
          },
          refresh: (_scope, event) => {
            const isEn = event?.locale?.toLowerCase?.().startsWith('en')
            return {
              pending: {
                label: isEn ? 'Checking…' : '正在测网与刷新',
                timeoutMs: 18_000,
              },
              result: async (signal) => {
                const net = await controller.probeNetwork({ force: true, signal })
                if (!net.reachable) {
                  controller.notifyAll()
                  return {
                    toast: isEn ? 'VPN offline: cannot reach Google' : 'Google 未连通，请先开启 VPN',
                  }
                }
                await controller.refresh({ force: true, source: 'manual', signal })
                if (controller.state.error) {
                  const kind = classifyAgyError(controller.state.error)
                  if (kind === 'unsupported_region') {
                    return {
                      toast: isEn ? 'Unsupported VPN region (avoid HK)' : '节点地区不支持(避开香港)，请换美/日/新',
                    }
                  }
                  return {
                    toast: isEn ? 'Quota check failed, see notice' : '额度读取异常，请看面板顶部提示',
                  }
                }
                // Network + AGY API both healthy -> clear failure warning!
                controller.state.lastFailure = null
                controller.notifyAll()
                const p = controller.state.snapshot?.primary
                const summary = p ? `5h:${p.intPercent5h ?? '--'}% 周:${p.intPercentWeekly ?? '--'}%` : ''
                return {
                  toast: isEn
                    ? `OK (${net.latencyMs}ms) · ${summary}`
                    : `连通正常(${net.latencyMs}ms) · ${summary}`,
                }
              },
            }
          },
          copy: (_scope, event) => {
            const isEn = event?.locale?.toLowerCase?.().startsWith('en')
            return {
              copy: buildTextSummary(controller.state, event?.locale, Date.now()),
              toast: isEn ? 'Quota summary copied' : '已复制额度详情',
            }
          },
        },
      })
    )

    // 3. Dedicated quick-commands sheet (`agy-commands`)
    disposers.push(
      dshGo.panel('agy-commands', {
        view: (_scope, caps) => buildCommandsPanelView(caps),
        actions: commandActions,
      })
    )

    // 4. Lifecycle hooks: cache warmth timer + instant failed-turn detection + wakeup yield
    if (hasLifecycleHooks) {
      disposers.push(
        dshGo.onEvent('turn.completed', (payload) => {
          if (payload?.reason === 'failed' || payload?.reason === 'refused') {
            controller.markTurnFailed(payload)
            return
          }
          if (!payload?.reason || payload.reason === 'completed') {
            controller.markCacheWarm(Date.now())
          }
          controller.scheduleTurnRefresh()
        })
      )
      disposers.push(
        dshGo.onEvent('session.opened', () => {
          controller.schedulePassiveRefresh('session')
        })
      )
      disposers.push(
        dshGo.onEvent('app.foreground', () => {
          // Probe VPN connectivity quietly right when user brings App to foreground (after walking away!)
          void controller.probeNetwork({ force: true })
          controller.schedulePassiveRefresh('foreground')
        })
      )
    }

    // 5. Optional before-send guard (prevents sending into a VPN-off state that freezes agy acp with M427)
    if (typeof dshGo.onBeforeSend === 'function') {
      disposers.push(
        dshGo.onBeforeSend((input) => controller.evaluateBeforeSend(input))
      )
    }

    if (typeof nativeCtx.on === 'function') {
      nativeCtx.on('dispose', () => {
        for (const fn of disposers.splice(0)) {
          try {
            fn()
          } catch {
            // ignore
          }
        }
      })
    }
  })
}

export default { name, apply }
