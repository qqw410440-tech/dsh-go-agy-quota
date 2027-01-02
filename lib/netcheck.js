const GOOGLE_204_URL = 'https://www.google.com/generate_204'

export function classifyAgyError(errText) {
  const msg = String(errText ?? '')
  if (/not available in your location|unsupported.*location|region|country|geo/i.test(msg)) return 'unsupported_region'
  if (/MODEL_PLACEHOLDER|unknown model key|model not found/i.test(msg)) return 'model_placeholder'
  if (/sign in|not logged in|unauthenticated|login|oauth|credential/i.test(msg)) return 'auth'
  if (/ETIMEDOUT|ECONNRESET|ENOTFOUND|ENETUNREACH|ECONNREFUSED|timeout|network|fetch failed|EOF/i.test(msg)) return 'network'
  return 'unknown'
}

export async function probeGoogleReachability({
  timeoutMs = 2_400,
  signal,
  fetcher = globalThis.fetch,
} = {}) {
  const t0 = Date.now()
  if (typeof fetcher !== 'function') {
    return { reachable: true, latencyMs: 0, checkedAt: t0, error: null }
  }
  const combinedSignal = signal
    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
    : AbortSignal.timeout(timeoutMs)

  try {
    const res = await fetcher(GOOGLE_204_URL, {
      method: 'HEAD',
      redirect: 'manual',
      signal: combinedSignal,
    })
    const ok = res.status >= 200 && res.status < 400
    return {
      reachable: ok,
      latencyMs: Math.max(1, Date.now() - t0),
      checkedAt: Date.now(),
      error: ok ? null : `HTTP ${res.status}`,
    }
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - t0,
      checkedAt: Date.now(),
      error: err?.cause?.code || err?.name || err?.message || 'unreachable',
    }
  }
}
