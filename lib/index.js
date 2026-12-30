import { fetchAgyQuota } from './quota.js'
import { buildQuotaPanelView, buildStripData, buildTextSummary } from './view.js'

export const name = 'dsh-go-agy-quota'

// Minimum age before passive triggers (strip mount / session wakeup / app foreground / panel open) re-fetch
export const PASSIVE_STALE_MS = 60_000
// Minimum cooldown between automatic turn-completed refreshes
export const TURN_COOLDOWN_MS = 3_000
// Quiet yield window on session wakeup / strip mount / app foreground so we never contend with
// DSH Go's dual `agy acp` cold-start TLS handshakes (~1.5s dynamic model catalog fetch window)
export const WAKEUP_YIELD_MS = 2_800
// Small delay after turn.completed so remote quota accounting settles
export const TURN_SETTLE_DELAY_MS = 1_500
const PANEL_OPEN_DELAY_MS = 350
const STORAGE_KEY = 'agy_quota_snapshot_v1'

export function createQuotaController({
  dshGo,
  runner,
  wakeupYieldMs = WAKEUP_YIELD_MS,
  turnSettleDelayMs = TURN_SETTLE_DELAY_MS,
  passiveStaleMs = PASSIVE_STALE_MS,
} = {}) {
  const state = {
    snapshot: null,
    error: null,
    loading: false,
  }

  /** @type {Set<{ emit: Function, locale: string }>} */
  const stripSubscribers = new Set()
  /** @type {Set<Function>} */
  const panelSubscribers = new Set()

  let inFlight = null
  let turnTimer = null
  let passiveTimer = null
  let disposed = false

  function notifyAll() {
    if (disposed) return
    for (const sub of stripSubscribers) {
      try {
        sub.emit(buildStripData(state, sub.locale))
      } catch {
        // ignore subscriber errors
      }
    }
    for (const emit of panelSubscribers) {
      try {
        emit({
          updatedAt: state.snapshot?.updatedAt ?? null,
          hasError: Boolean(state.error),
          now: Date.now(),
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

  async function loadCachedSnapshot() {
    try {
      const cached = await dshGo?.storage?.get?.(STORAGE_KEY)
      if (cached && typeof cached === 'object' && Array.isArray(cached.groups) && !state.snapshot) {
        state.snapshot = { ...cached, source: 'cache' }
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
      // ignore storage quota / bridge differences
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
        state.snapshot = snapshot
        state.error = null
        void saveCachedSnapshot(snapshot)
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

  /**
   * Debounced passive refresh: yields network & CPU during session wakeup (`openAcpSession`)
   * so `agy usage --json` never races `agy acp`'s 1.5s dynamic model catalog fetch.
   * Subsequent wakeup events push the timer back to guarantee a clean quiet window.
   */
  function schedulePassiveRefresh(source = 'strip', delayMs = wakeupYieldMs) {
    if (disposed) return
    if (passiveTimer) clearTimeout(passiveTimer)
    passiveTimer = setTimeout(() => {
      passiveTimer = null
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
    stripSubscribers.clear()
    panelSubscribers.clear()
  }

  return {
    state,
    stripSubscribers,
    panelSubscribers,
    loadCachedSnapshot,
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
    const controller = createQuotaController({
      dshGo,
      runner: options.runner,
      wakeupYieldMs: options.wakeupYieldMs,
      turnSettleDelayMs: options.turnSettleDelayMs,
      passiveStaleMs: options.passiveStaleMs,
    })
    const disposers = [() => controller.dispose()]

    // Track recently active sessionId on older apps without `onEvent('turn.completed')`
    let lastUnsubscribedSessionId = null
    let lastUnsubscribedAt = 0

    // Hydrate cached snapshot immediately (0 ms), then yield before initial subprocess fetch
    void controller.loadCachedSnapshot().finally(() => {
      controller.schedulePassiveRefresh('init')
    })

    // 1. Status strip right above the input box (`composer.strip`)
    disposers.push(
      dshGo.strip('agy-strip', (scope, emit, caps) => {
        const sub = { emit, locale: caps?.locale || 'zh-CN' }
        controller.stripSubscribers.add(sub)
        emit(buildStripData(controller.state, sub.locale))

        const sid = scope?.sessionId ?? null
        if (!hasLifecycleHooks && sid && sid === lastUnsubscribedSessionId && Date.now() - lastUnsubscribedAt < 300_000) {
          // Fallback for older bridges without hooks: strip re-mounted right after reply generation finished
          controller.scheduleTurnRefresh()
        } else {
          // Session wakeup / tab switch: yield 2.8s so `agy acp` finishes session/resume handshake undisturbed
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

    // 2. Detail panel (`panels` -> `agy-quota`) opened when tapping the strip
    disposers.push(
      dshGo.panel('agy-quota', {
        view: (_scope, caps) => buildQuotaPanelView(controller.state, caps, Date.now()),
        data: (_scope, emit) => {
          controller.panelSubscribers.add(emit)
          emit({
            updatedAt: controller.state.snapshot?.updatedAt ?? null,
            hasError: Boolean(controller.state.error),
            now: Date.now(),
          })
          controller.schedulePassiveRefresh('panel', PANEL_OPEN_DELAY_MS)

          // Only while the detail panel is actively open on screen, tick countdown labels every 30s (no subprocess call!)
          const uiTick = setInterval(() => {
            try {
              dshGo.refresh('agy-quota')
            } catch {
              // ignore
            }
          }, 30_000)
          if (typeof uiTick?.unref === 'function') uiTick.unref()

          return () => {
            clearInterval(uiTick)
            controller.panelSubscribers.delete(emit)
          }
        },
        actions: {
          refresh: (_scope, event) => {
            const isEn = event?.locale?.toLowerCase?.().startsWith('en')
            return {
              pending: {
                label: isEn ? 'Refreshing…' : '正在刷新额度',
                timeoutMs: 15_000,
              },
              result: async (signal) => {
                await controller.refresh({ force: true, source: 'manual', signal })
                if (controller.state.error) {
                  return {
                    toast: isEn ? 'Refresh failed, check panel' : '刷新失败，请查看面板提示',
                  }
                }
                const strip = buildStripData(controller.state, event?.locale)
                return {
                  toast: isEn ? `Updated · ${strip.text}` : `已更新 · ${strip.text}`,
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

    // 3. Lifecycle hooks:
    //    - `turn.completed`: refresh after turn settles
    //    - `session.opened` / `app.foreground`: push back passive timer by 2.8s to yield bandwidth to ACP resume
    if (hasLifecycleHooks) {
      disposers.push(
        dshGo.onEvent('turn.completed', () => {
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
          controller.schedulePassiveRefresh('foreground')
        })
      )
    }

    // Cleanup on plugin unload/reload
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
