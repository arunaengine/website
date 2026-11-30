import type { InfoResponse, RealmNodeInfo, UsageResponse } from '@/lib/api'
import { errorMessage } from '@/lib/utils'

export interface NodeProbe {
  state: 'ok' | 'unreachable'
  info: InfoResponse | null
  usage: UsageResponse | null
  /** Browser-measured duration of the /system/info request, in milliseconds. */
  latencyMs?: number
  error?: string
}

const PROBE_TIMEOUT_MS = 3000

export function nodeApiBase(node: Pick<RealmNodeInfo, 'info' | 'rest_url'>): string | null {
  const url = (node.info?.urls?.api ?? node.rest_url ?? '').replace(/\/+$/, '')
  if (!url) return null
  return url.endsWith('/api/v1') ? url : `${url}/api/v1`
}

async function fetchJson<T>(url: string, token?: string | null): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined
    const response = await fetch(url, { signal: controller.signal, headers })
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
    return (await response.json()) as T
  } finally {
    window.clearTimeout(timer)
  }
}

// `token`: the signed-in session, which a node asks for before it reports its usage. With `peerId`
// an answer of another node at that address counts as unreachable.
export async function probeNode(apiBase: string, token?: string | null, peerId?: string): Promise<NodeProbe> {
  try {
    // Only the /info request is timed: it always runs, so latency numbers stay
    // comparable across nodes with and without the usage endpoint. Two
    // sequential samples are taken: the first pays DNS/TCP/TLS setup, the
    // second reuses the warm connection; the reported latency is the minimum.
    const coldStart = performance.now()
    const info = await fetchJson<InfoResponse>(`${apiBase}/system/info`)
    if (peerId && info.node?.peer_id && info.node.peer_id !== peerId) {
      return { state: 'unreachable', info: null, usage: null, error: 'another node answers at this address' }
    }
    let latencyMs = performance.now() - coldStart
    try {
      const warmStart = performance.now()
      await fetchJson<InfoResponse>(`${apiBase}/system/info`)
      latencyMs = Math.min(latencyMs, performance.now() - warmStart)
    } catch {
      // The warm sample is best-effort; keep the cold measurement.
    }
    // A node without /system/usage, or one refusing it, keeps the node reachable and hides the figure.
    // Without a sign-in the node refuses usage and start times, so they are only asked with a token.
    const [usage, authorized] = token
      ? await Promise.all([
          fetchJson<UsageResponse>(`${apiBase}/system/usage`, token).catch(() => null),
          fetchJson<InfoResponse>(`${apiBase}/system/info`, token).catch(() => null),
        ])
      : [null, null]
    return { state: 'ok', info: authorized ?? info, usage, latencyMs }
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'AbortError'
    return {
      state: 'unreachable',
      info: null,
      usage: null,
      error: timedOut ? `timed out after ${PROBE_TIMEOUT_MS / 1000}s` : errorMessage(err),
    }
  }
}
