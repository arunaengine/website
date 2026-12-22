// The simulated realm's entry point: one `handle(request)` for every node, the identity provider and /__sim.
// Portable on purpose: Fetch API types only, with the clock, the waiting and the seed passed in.
import { appletRoutes } from './applets/routes'
import { standInPage } from './applets/work'
import { standInHost } from './applets/gateway'
import addresses from './applets/addresses.js?raw'
import { accountRoutes } from './areas/account'
import { adminRoutes } from './areas/admin'
import { assistantRoutes } from './areas/assistant'
import { computeRoutes } from './areas/compute'
import { settleRuns } from './compute/store'
import { dataRoutes } from './areas/data'
import { datasetRoutes } from './areas/datasets'
import { fileRoutes } from './mounts/files'
import { federationRoutes } from './areas/federation'
import { groupRoutes } from './areas/groups'
import { handleIdentity } from './areas/identity'
import { notificationRoutes } from './areas/notifications'
import { pluginRoutes } from './plugins/routes'
import { realmRoutes } from './areas/realm'
import { handleS3 } from './areas/s3'
import { handleMcp } from './assistant/mcp'
import { searchRoutes } from './areas/search'
import { shareRoutes } from './areas/shares'
import { secretRoutes } from './secrets/routes'
import { handleCatalog, tableRoutes } from './tables/routes'
import { apiDocument } from './apiDocument'
import { handleDesktop } from './desktop/bridge'
import { computer, DEVICE_SLUG, nodeReady } from './desktop/computer'
import { deviceRoutes } from './desktop/routes'
import { vaultRoutes } from './areas/vault'
import { workflowRoutes } from './areas/workflows'
import type { Context, Handler } from './context'
import { handleControl } from './control'
import { errorResponse, json, Refusal, Router } from './router'
import { SimState } from './state'
import { everyNode } from './world'

export interface SimulationOptions {
  seed: number
  now?: () => number
  /** How slow answers wait; tests pass one that returns at once. */
  wait?: (ms: number) => Promise<void>
}

export interface Simulation {
  handle(request: Request): Promise<Response>
  state: SimState
  router: Router<Handler>
}

/** Marks an answer the adapter turns into a dropped connection, as an offline node gives. */
export const DROP_HEADER = 'x-sim-drop'

const API_PATH = /^(?:\/__sim\/nodes\/([nd]\d+))?\/api\/v1(\/.*)$/
const CATALOG_PATH = /^(?:\/__sim\/nodes\/([nd]\d+))?\/iceberg\/v1(\/.*)$/
const S3_PATH = /^\/__sim\/nodes\/([nd]\d+)\/s3(\/.*)?$/
const MCP_PATH = /^\/__sim\/nodes\/([nd]\d+)\/mcp$/

export function createSimulation(options: SimulationOptions): Simulation {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const state = new SimState(options.seed, options.now ?? Date.now, wait)
  const router = new Router<Handler>({
    ...realmRoutes,
    ...accountRoutes,
    ...groupRoutes,
    ...notificationRoutes,
    ...searchRoutes,
    ...dataRoutes,
    ...datasetRoutes,
    ...computeRoutes,
    ...workflowRoutes,
    ...shareRoutes,
    ...adminRoutes,
    ...federationRoutes,
    ...deviceRoutes,
    ...vaultRoutes,
    ...assistantRoutes,
    ...pluginRoutes,
    ...appletRoutes,
    ...fileRoutes,
    ...secretRoutes,
    ...tableRoutes,
  })

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    if (path === '/__sim' || path === '/__sim/' || path === '/__sim/state.json') return handleControl(state, router, request)
    if (path.startsWith('/__sim/desktop')) return handleDesktop(state, request, url)
    if (path.startsWith('/__sim/idp/')) return handleIdentity(state, request, path.slice('/__sim/idp'.length))
    if (path === '/__sim/applets/addresses.js') return new Response(addresses, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' } })
    if (path.startsWith('/__sim/applets/')) return standInPage(state, path, url.origin) ?? new Response('Not found', { status: 404 })
    if (path.startsWith('/__sim/hosts/')) return standInHost(state, url)
    if (path === '/api-docs/openapi.json') return json(apiDocument(router.table(), url.origin))
    if (path === '/portal-config.json') return json({ apiBaseUrl: `${url.origin}/api/v1`, features: { workflows: true } })
    const api = API_PATH.exec(path)
    const catalog = api ? null : CATALOG_PATH.exec(path)
    const s3 = api || catalog ? null : S3_PATH.exec(path)
    const mcp = api || catalog || s3 ? null : MCP_PATH.exec(path)
    const found = api ?? catalog ?? s3 ?? mcp
    if (!found) return new Response('Not found', { status: 404 })
    const slug = found[1] ?? 'n1'
    // The desktop's node answers only while the simulated computer runs it.
    if (slug === DEVICE_SLUG && !nodeReady(state)) return new Response(null, { status: 503, headers: { [DROP_HEADER]: '1' } })
    if (state.hasArea('desktop')) computer(state)
    const node = everyNode(state.world).find((entry) => entry.slug === slug)
    if (!node) return new Response('Not found', { status: 404 })
    // Runs that finished by now write their outputs before anything reads the store.
    settleRuns(state)
    if (state.scenario.offlineNode === slug) return new Response(null, { status: 503, headers: { [DROP_HEADER]: '1' } })
    if (state.scenario.slowMs) await wait(state.scenario.slowMs)
    if (s3) return handleS3(state, node, request, s3[2] ?? '/')
    if (mcp) return handleMcp(state, node, request, handle)
    if (catalog) return handleCatalog({ request, url, params: {}, node, state, apiBase: `${url.origin}${path}`, origin: url.origin }, catalog[2]!)
    if (state.scenario.rateLimitNext) {
      state.scenario.rateLimitNext = false
      return json({ error: 'Too many requests', code: 'rate_limited' }, 429, { 'Retry-After': '1' })
    }
    const apiPath = api![2]!
    const base = slug === 'n1' && !api![1] ? '/api/v1' : `/__sim/nodes/${slug}/api/v1`
    const match = router.match(request.method, apiPath)
    if (!match?.handler) {
      router.count(request.method, apiPath, match?.key ?? null, false, state.now())
      const where = match ? 'yet' : 'yet; it is not in the route table'
      return json({ error: `The simulated node does not answer ${request.method} ${apiPath} ${where}.`, code: 'Not implemented' }, 501)
    }
    router.count(request.method, apiPath, match.key, true, state.now())
    const context: Context = { request, url, params: match.params, node, state, apiBase: `${url.origin}${base}`, origin: url.origin }
    try {
      return await match.handler(context)
    } catch (error) {
      if (error instanceof Refusal) return errorResponse(error)
      return json({ error: `The simulated node failed: ${error instanceof Error ? error.message : String(error)}`, code: 'Internal error' }, 500)
    }
  }

  return { handle, state, router }
}
