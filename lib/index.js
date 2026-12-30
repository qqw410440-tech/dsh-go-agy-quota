import { fetchAgyQuota } from './quota.js'
import { buildQuotaPanelView, buildStripData, buildTextSummary } from './view.js'

export const name = 'dsh-go-agy-quota'

// Minimum age before non-turn passive triggers (panel open / app foreground / strip re-sub) re-fetch
const PASSIVE_STALE_MS = 45_000
// Minimum cooldown between automatic turn-completed refreshes
const TURN_COOLDOWN_MS = 3_000
// Small delay after turn.completed so remote quota accounting settles
const TURN_SETTLE_DELAY_MS = 1_200
const STORAGE_KEY = 'agy_quota_snapshot_v1'

export function createQuotaController({ dshGo, runner } = {}) {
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
      if (source !== 'turn' && age < PASSIVE_STALE_MS) return state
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

  function scheduleTurnRefresh() {
    if (disposed) return
    if (turnTimer) clearTimeout(turnTimer)
    turnTimer = setTimeout(() => {
      turnTimer = null
      void refresh({ force: false, source: 'turn' })
    }, TURN_SETTLE_DELAY_MS)
    if (typeof turnTimer?.unref === 'function') turnTimer.unref()
  }

  function dispose() {
    disposed = true
    if (turnTimer) {
      clearTimeout(turnTimer)
      turnTimer = null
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
    scheduleTurnRefresh,
    notifyAll,
    dispose,
  }
}

export function apply(ctx, options = {}) {
  ctx.inject(['dshGo'], (nativeCtx) => {
    const dshGo = nativeCtx.dshGo
    const controller = createQuotaController({ dshGo, runner: options.runner })
    const disposers = [() => controller.dispose()]

    // Hydrate cached snapshot immediately, then fetch fresh once on startup
    void controller.loadCachedSnapshot().finally(() => {
      void controller.refresh({ force: true, source: 'init' })
    })

    // 1. Status strip right above the input box (`composer.strip`)
    disposers.push(
      dshGo.strip('agy-strip', (_scope, emit, caps) => {
        const sub = { emit, locale: caps?.locale || 'zh-CN' }
        controller.stripSubscribers.add(sub)
        emit(buildStripData(controller.state, sub.locale))

        // Note: composer.strip yields while generating a reply and re-subscribes right after.
        // Checking staleness here also covers older apps without `onEvent('turn.completed')`!
        void controller.refresh({ force: false, source: 'turn' })

        return () => {
          controller.stripSubscribers.delete(sub)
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
          void controller.refresh({ force: false, source: 'panel' })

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

    // 3. Lifecycle hooks: refresh automatically after each conversation turn completes
    // (Fire-and-forget so handler always returns in < 1 ms and never hits the 3s hook timeout)
    if (typeof dshGo.onEvent === 'function') {
      disposers.push(
        dshGo.onEvent('turn.completed', () => {
          controller.scheduleTurnRefresh()
        })
      )
      disposers.push(
        dshGo.onEvent('app.foreground', () => {
          void controller.refresh({ force: false, source: 'foreground' })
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
