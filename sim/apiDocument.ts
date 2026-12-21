// The OpenAPI document of the simulated node, made from its route table: paths, methods and areas.
// The real node describes parameters and bodies too; these entries name the route alone.
import { API_VERSION } from './areas/realm'
import type { RouteCount } from './router'

export function apiDocument(routes: RouteCount[], origin: string) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const { key, area, simulated } of routes) {
    const [method = '', path = ''] = key.split(' ')
    paths[path] = {
      ...paths[path],
      [method.toLowerCase()]: {
        tags: [area],
        summary: `${method} ${path}`,
        description: simulated ? 'Answered by the simulated node with example data.' : 'Not simulated yet; answers 501.',
        parameters: [...path.matchAll(/\{(\w+)\}/g)].map((found) => ({ name: found[1], in: 'path', required: true, schema: { type: 'string' } })),
        responses: { 200: { description: 'The answer of the node.' } },
        security: [{ bearer_auth: [] }],
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Aruna REST API (simulated node)', version: API_VERSION, description: 'The routes the portal calls, listed from the simulated node.' },
    servers: [{ url: `${origin}/api/v1` }],
    tags: [...new Set(routes.map((route) => route.area))].sort().map((name) => ({ name })),
    paths,
    components: { securitySchemes: { bearer_auth: { type: 'http', scheme: 'bearer' } } },
  }
}
