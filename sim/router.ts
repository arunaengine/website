// Matches a request against the route table, calls its handler or answers 501, and counts both.
import { ROUTE_TABLE, type RouteArea } from './routes'

/** A refusal in the node's error shape (`ErrorResponse` in the node's error.rs). */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    readonly headers: Record<string, string> = {},
    /** A body of its own shape, such as the node's feature refusal. */
    readonly body?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export function refuse(status: number, message: string, code?: string): never {
  throw new Refusal(status, message, code ?? defaultCode(status))
}

function defaultCode(status: number): string {
  if (status === 400) return 'Bad request'
  if (status === 401) return 'Not authorized'
  if (status === 403) return 'Forbidden'
  if (status === 404) return 'Not found'
  if (status === 409) return 'Conflict'
  if (status === 501) return 'Not implemented'
  return 'Internal error'
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

export function errorResponse(refusal: Refusal): Response {
  return json(refusal.body ?? { error: refusal.message, code: refusal.code }, refusal.status, refusal.headers)
}

export interface RouteMatch<T> {
  key: string
  area: RouteArea
  params: Record<string, string>
  handler: T | undefined
}

export interface RouteCount {
  key: string
  area: RouteArea
  simulated: boolean
  calls: number
  unanswered: number
}

export interface MissedCall {
  method: string
  path: string
  key: string | null
  count: number
  lastMs: number
}

interface Compiled {
  key: string
  method: string
  area: RouteArea
  pattern: RegExp
  names: string[]
  literals: number
}

/** The route table compiled once; `handlers` are keyed `METHOD /pattern`. */
export class Router<T> {
  private readonly routes: Compiled[]
  private readonly calls = new Map<string, { calls: number; unanswered: number }>()
  private readonly missed = new Map<string, MissedCall>()

  constructor(private readonly handlers: Record<string, T>) {
    this.routes = ROUTE_TABLE.map(([method, pattern, area]) => compile(method, pattern, area))
      .sort((left, right) => right.literals - left.literals)
    const known = new Set(this.routes.map((route) => route.key))
    const stray = Object.keys(handlers).filter((key) => !known.has(key))
    if (stray.length) throw new Error(`Handlers outside the route table: ${stray.join(', ')}`)
  }

  match(method: string, path: string): RouteMatch<T> | null {
    for (const route of this.routes) {
      if (route.method !== method) continue
      const found = route.pattern.exec(path)
      if (!found) continue
      const params = Object.fromEntries(route.names.map((name, index) => [name, decodeURIComponent(found[index + 1]!)]))
      return { key: route.key, area: route.area, params, handler: this.handlers[route.key] }
    }
    return null
  }

  /** Counts a call; `answered` false records it as a 501 the portal received. */
  count(method: string, path: string, key: string | null, answered: boolean, atMs: number) {
    if (key) {
      const entry = this.calls.get(key) ?? { calls: 0, unanswered: 0 }
      entry.calls++
      if (!answered) entry.unanswered++
      this.calls.set(key, entry)
    }
    if (answered) return
    const missedKey = `${method} ${path}`
    const entry = this.missed.get(missedKey) ?? { method, path, key, count: 0, lastMs: atMs }
    entry.count++
    entry.lastMs = atMs
    this.missed.set(missedKey, entry)
  }

  table(): RouteCount[] {
    return this.routes
      .map((route) => {
        const counted = this.calls.get(route.key)
        return { key: route.key, area: route.area, simulated: route.key in this.handlers, calls: counted?.calls ?? 0, unanswered: counted?.unanswered ?? 0 }
      })
      .sort((left, right) => (left.key.split(' ')[1]! + left.key < right.key.split(' ')[1]! + right.key ? -1 : 1))
  }

  missedCalls(): MissedCall[] {
    return [...this.missed.values()].sort((left, right) => right.lastMs - left.lastMs)
  }

  clearCounts() {
    this.calls.clear()
    this.missed.clear()
  }
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compile(method: string, pattern: string, area: RouteArea): Compiled {
  const names: string[] = []
  let literals = 0
  const source = pattern
    .split('/')
    .map((segment) => {
      // A segment may follow its parameter with a literal suffix, as TES `{id}:cancel` does.
      const param = /^\{(\w+)\}(.*)$/.exec(segment)
      if (!param) {
        literals++
        return escaped(segment)
      }
      names.push(param[1]!)
      return param[2] ? `([^/]+?)${escaped(param[2])}` : '([^/]+)'
    })
    .join('/')
  return { key: `${method} ${pattern}`, method, area, pattern: new RegExp(`^${source}$`), names, literals }
}
