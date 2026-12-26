// Statuses whose responses must not carry a body; the Response constructor
// throws when given one (even a zero-byte buffer) for these.
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

export const RATE_LIMITED_STATUS = 429

// Cap on how long a Retry-After may park a request before we give up and let
// the caller show the rate-limited notice instead of appearing to hang.
const MAX_RETRY_WAIT_MS = 10_000

/**
 * Delay a `Retry-After` header asks for, clamped to `MAX_RETRY_WAIT_MS`.
 * Accepts both header forms (delay-seconds and HTTP-date) and returns null when
 * the header is absent, malformed, or asks for longer than we will wait.
 */
export function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('Retry-After')
  if (!header) return null

  const trimmed = header.trim()
  const seconds = Number(trimmed)
  if (trimmed !== '' && Number.isFinite(seconds)) {
    if (seconds < 0) return null
    return seconds * 1000 <= MAX_RETRY_WAIT_MS ? seconds * 1000 : null
  }

  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return null
  const wait = at - Date.now()
  if (wait <= 0) return 0
  return wait <= MAX_RETRY_WAIT_MS ? wait : null
}

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    let timer: ReturnType<typeof globalThis.setTimeout>
    const onAbort = () => {
      globalThis.clearTimeout(timer)
      reject(signal?.reason)
    }
    timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * With `stream`, the timeout covers only the wait for the response head. The body is handed back
 * unread, and the caller's signal alone stops it.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number,
  stream = false,
): Promise<Response> {
  const controller = new AbortController()
  const callerSignal = init.signal
  const forwardAbort = () => controller.abort(callerSignal?.reason)

  if (callerSignal?.aborted) forwardAbort()
  else callerSignal?.addEventListener('abort', forwardAbort, { once: true })

  const timedOut = new DOMException('Request timed out.', 'TimeoutError')
  const timeout = globalThis.setTimeout(() => controller.abort(timedOut), timeoutMs)
  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    if (stream) return response
    // Buffer the body inside the timeout window. Some servers expose a body
    // stream even on empty responses (e.g. a DELETE answered with 204 plus
    // Content-Length: 0); reconstructing such a Response with a non-null body
    // throws, so empty buffers and null-body statuses degrade to null.
    const buffer = response.body ? await response.arrayBuffer() : null
    const body = buffer && buffer.byteLength > 0 && !NULL_BODY_STATUSES.has(response.status) ? buffer : null
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  } catch (err) {
    // WebKit rejects an aborted fetch with its own "Fetch is aborted" and drops the reason.
    throw controller.signal.reason === timedOut ? timedOut : err
  } finally {
    globalThis.clearTimeout(timeout)
    if (!stream) callerSignal?.removeEventListener('abort', forwardAbort)
  }
}

const BUSY_STATUS = 503
/** How often a node that is busy for a moment is asked again, and how long that may wait in all. */
const BUSY_REPEATS = 3
const BUSY_WAIT_MS = 5_000
/** With these codes the node says that it stored nothing, so a change may be sent again. */
const NOTHING_STORED = new Set(['node_busy'])

/** Whether a refused change may be sent again: nothing of it was stored. */
async function storedNothing(response: Response): Promise<boolean> {
  const body = await response.clone().json().catch(() => null) as { code?: string } | null
  return NOTHING_STORED.has(body?.code ?? '')
}

/**
 * `fetchWithTimeout` plus one bounded retry when the backend rate limiter
 * answers 429 (api/src/rate_limit.rs, which always sets Retry-After), and a
 * few when the node is busy (503) and names when to come back.
 *
 * After a 429 only idempotent requests are retried, and only once: a second
 * one means the budget is genuinely exhausted rather than momentarily full.
 * A change is sent again only when the node says that it stored nothing and the
 * person is still on the same page, never after a timeout. Everything else is
 * handed back for the caller to surface.
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number,
  stream = false,
  repeatBusy = true,
): Promise<Response> {
  const page = globalThis.location?.href
  let response = await fetchWithTimeout(input, init, timeoutMs, stream)
  const reads = ['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase())
  let waited = 0
  for (let repeats = 0; repeatBusy && response.status === BUSY_STATUS && repeats < BUSY_REPEATS; repeats++) {
    const wait = retryAfterMs(response)
    if (wait === null || waited + wait > BUSY_WAIT_MS || !(reads || await storedNothing(response))) break
    waited += wait
    await delay(wait, init.signal)
    // Whoever left the page meanwhile may have discarded the change.
    if (!reads && globalThis.location?.href !== page) break
    await response.body?.cancel()
    response = await fetchWithTimeout(input, init, timeoutMs, stream)
  }
  if (response.status !== RATE_LIMITED_STATUS || !reads) return response

  const wait = retryAfterMs(response)
  if (wait === null) return response

  await response.body?.cancel()
  await delay(wait, init.signal)
  return fetchWithTimeout(input, init, timeoutMs, stream)
}
