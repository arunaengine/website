// What a route handler gets: the request, the answering node, the route's parameters and the state.
import { refuse } from './router'
import type { SimState } from './state'
import type { Person, WorldNode } from './world'

export interface Context {
  request: Request
  url: URL
  params: Record<string, string>
  node: WorldNode
  state: SimState
  /** The API base of the answering node, as the portal addresses it. */
  apiBase: string
  origin: string
}

export type Handler = (context: Context) => Response | Promise<Response>

/** The signed-in person; 401 when the request carries no session. */
export function signedIn(context: Context): Person {
  return context.state.actor(context.request) ?? refuse(401, 'Not authorized')
}

export async function readJson<T>(context: Context): Promise<T> {
  try {
    return (await context.request.json()) as T
  } catch {
    return refuse(400, 'Bad request')
  }
}

/** `limit` and a numeric `offset` or cursor from the query, the node's paging defaults. */
export function paging(url: URL, fallback = 100, ceiling = 1000): { limit: number; offset: number } {
  const limit = Math.min(ceiling, Math.max(1, Number(url.searchParams.get('limit')) || fallback))
  const offset = Math.max(0, Number(url.searchParams.get('offset') ?? url.searchParams.get('cursor')) || 0)
  return { limit, offset }
}

// The management node also answers at the portal's default `/api/v1`, so it publishes that one.
export function nodeAddress(origin: string, slug: string) {
  const api = slug === 'n1' ? `${origin}/api/v1` : `${origin}/__sim/nodes/${slug}/api/v1`
  return { api, s3: `${origin}/__sim/nodes/${slug}/s3`, mcp: `${origin}/__sim/nodes/${slug}/mcp` }
}

export function isoTime(ms: number): string {
  return new Date(ms).toISOString()
}
