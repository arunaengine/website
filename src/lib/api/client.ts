import { portalConfig } from '../config'
import { RATE_LIMITED_STATUS, fetchWithRetry, retryAfterMs } from '../fetch'
import { apiInterceptor, passesThrough } from '../tutorial/interceptor'
import { errorMessage } from '../utils'

const DEFAULT_API_BASE_URL = '/api/v1'
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Machine-readable backend code, e.g. `rate_limited`. */
    public code?: string,
    /** Parsed structured backend error body. */
    public details?: Record<string, unknown>,
    /** What Retry-After asked for, when the refusal carried one. */
    public retryAfter?: number,
    /** The headers of the refusal, for a Retry-After longer than the client waits. */
    public headers?: Headers,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** True when the backend rate limiter rejected the request. */
export function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.status === RATE_LIMITED_STATUS
}

// A node that is not a management node relays management-only routes to one;
// these codes mean no management node answered.
const RELAY_FAILURE_CODES = ['no_management_node', 'relay_failed']

export const NO_MANAGEMENT_NODE_MESSAGE =
  'No management node is reachable right now, the node that keeps the realm settings this needs. Try again later.'

/** True when a management-only call found no management node to serve it. */
export function isNoManagementNode(error: unknown): boolean {
  return error instanceof ApiError && RELAY_FAILURE_CODES.includes(error.code ?? '')
}

/** Message to show for a failed request. */
export function apiErrorMessage(error: unknown): string {
  if (isNoManagementNode(error)) return NO_MANAGEMENT_NODE_MESSAGE
  return errorMessage(error)
}

/** A refusal keeps the node's own sentence; a network failure or a 5xx answer is said in words. */
export function failureText(cause: unknown, who = 'The node'): string {
  if (isNoManagementNode(cause) || (cause instanceof ApiError && cause.status < 500)) return apiErrorMessage(cause)
  return `${who} did not answer.`
}

function rateLimitMessage(response: Response): string {
  const seconds = Number(response.headers.get('Retry-After'))
  return Number.isFinite(seconds) && seconds > 0
    ? `Too many requests. Please try again in ${Math.ceil(seconds)}s.`
    : 'Too many requests. Please try again in a moment.'
}

export interface ApiClientOptions {
  baseUrl?: string
  token?: string
}

export interface ApiRequestOptions extends RequestInit {
  token?: string
  query?: Record<string, string | number | boolean | null | undefined>
  /** Gets the headers of a successful answer, for example to read its `ETag`. */
  onHeaders?: (headers: Headers) => void
  /** Reads a successful body instead of `JSON.parse`, for example to keep 64-bit ids exact. */
  parse?: (body: string) => unknown
  /** Waits this long for the answer instead of the default 30 seconds. */
  timeoutMs?: number
  /** False hands a 503 back at once, where it is an answer of its own or the caller waits itself. */
  repeatBusy?: boolean
}

/**
 * Lets requests that carry an empty token wait while the session still restores its stored one.
 * A request with no token key at all (the bootstrap) is never held.
 */
export interface SessionGate {
  /** A promise while a stored token is still being restored, else null. */
  pending(): Promise<void> | null
  token(): string
  baseUrl(): string
}
let sessionGate: SessionGate | null = null
export function setSessionGate(gate: SessionGate | null) {
  sessionGate = gate
}

export function defaultApiBaseUrl(): string {
  // The build-time env pin wins over runtime config so existing deployments
  // keep their behaviour; the localStorage override in useAruna wins over both.
  return import.meta.env.VITE_ARUNA_API_BASE_URL || portalConfig().apiBaseUrl || DEFAULT_API_BASE_URL
}

// Origin the API base points at. The base is absolute when the node serves the
// portal on its own listener, and relative when portal and API share an origin.
export function apiOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl, window.location.origin).origin
  } catch {
    return window.location.origin
  }
}

// Absolute URL of an API path, so callers that need the raw Response (range
// downloads, ETag reads) build the same URL apiRequest would.
export function apiUrl(
  path: string,
  query: ApiRequestOptions['query'] = {},
  client: ApiClientOptions = {},
): URL {
  const baseUrl = (client.baseUrl || defaultApiBaseUrl()).replace(/\/$/, '')
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${baseUrl}${normalizedPath}`, window.location.origin)
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
  client: ApiClientOptions = {},
): Promise<T> {
  // A tutorial session answers its own surfaces from fixtures and lets the
  // shell's reads through; a write it does not know is refused, never sent.
  const tutorial = apiInterceptor()
  if (tutorial) {
    const answered = tutorial(path, options, client)
    if (answered) return (await answered) as T
    if (!passesThrough(options)) {
      throw new ApiError(403, 'The tutorial does not write to the node.', 'tutorial_write')
    }
  }

  const url = apiUrl(path, options.query, client)

  const headers = new Headers(options.headers)
  let token = options.token ?? client.token
  if (token === '' && options.token === undefined && sessionGate) {
    // A newer restore may open while this one waits (another node chosen); wait for it too.
    let waiting = sessionGate.pending()
    const waited = waiting !== null
    // Bounded, so a gate that keeps handing out new promises cannot hold a request for ever.
    for (let turns = 0; waiting && turns < 5; turns++) {
      await waiting
      const next = sessionGate.pending()
      waiting = next === waiting ? null : next
    }
    // The token that was restored belongs to the base this request was made for.
    if (waited && (client.baseUrl || defaultApiBaseUrl()) === sessionGate.baseUrl()) token = sessionGate.token()
  }
  if (token) headers.set('Authorization', `Bearer ${token}`)
  // A form body sets its own multipart type with the boundary.
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetchWithRetry(url, { ...options, headers }, options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, false, options.repeatBusy)
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    let code: string | undefined
    let details: Record<string, unknown> | undefined
    try {
      const body = await response.json() as Record<string, unknown>
      details = body
      // `msg` is the GA4GH TES error shape (api/src/routes/tes.rs).
      const bodyMessage = body.message || body.error || body.msg
      if (typeof bodyMessage === 'string') message = bodyMessage
      // A bare "Bad request" carries its reason in `details`; the reason is what the reader needs.
      if (typeof body.details === 'string' && body.details.trim() && body.details !== message) {
        message = `${message}: ${body.details.trim()}`
      }
      code = typeof body.code === 'string' ? body.code : undefined
    } catch {
      // Keep the HTTP status message if the body is not JSON.
    }
    // A 429 has already survived the one retry fetchWithRetry allows, so tell
    // the user to wait rather than repeating the limiter's terse wording.
    let retryAfter: number | undefined
    if (response.status === RATE_LIMITED_STATUS) {
      message = rateLimitMessage(response)
      code = code ?? 'rate_limited'
      retryAfter = retryAfterMs(response) ?? undefined
    } else if (response.status === 503) {
      // A 503 also names when the node expects to be ready, so callers may wait.
      retryAfter = retryAfterMs(response) ?? undefined
    }
    throw new ApiError(response.status, message, code, details, retryAfter, response.headers)
  }

  options.onHeaders?.(response.headers)
  if (response.status === 204 || response.status === 205) return undefined as T
  const body = await response.text()
  if (!body) return undefined as T
  return (options.parse ? options.parse(body) : JSON.parse(body)) as T
}
