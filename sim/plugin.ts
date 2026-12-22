// Dev-server adapter: hands /api, /api-docs, /iceberg, /__sim and /portal-config.json requests to the simulated realm.
// Only this file touches Node; the core is loaded through Vite so it keeps the portal's aliases.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, ViteDevServer } from 'vite'

interface Simulation {
  handle(request: Request): Promise<Response>
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const DROP_HEADER = 'x-sim-drop'

export function simulatedNode(): Plugin {
  return {
    name: 'aruna-simulated-node',
    apply: 'serve',
    // The desktop shell's stand-in runs before the portal, on the web host as an empty script; the
    // second one leads the addresses of applets to the simulated node.
    transformIndexHtml: () => ['/__sim/desktop.js', '/__sim/applets/addresses.js'].map((src) => ({ tag: 'script', attrs: { src }, injectTo: 'head-prepend' as const })),
    configureServer(server) {
      const printUrls = server.printUrls.bind(server)
      server.printUrls = () => {
        printUrls()
        const port = server.resolvedUrls?.local[0]?.match(/:(\d+)/)?.[1] ?? server.config.server.port
        server.config.logger.info(`  ➜  Aruna Desktop: http://desktop.localhost:${port}/\n  ➜  Tool page: http://127.0.0.1:${port}/__sim`)
      }
      let simulation: Promise<Simulation> | null = null
      const load = () => (simulation ??= startSimulation(server))
      // A change to the simulation's code starts it again with fresh example data.
      server.watcher.on('change', (file) => {
        if (file.includes('/sim/')) simulation = null
      })
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0] ?? ''
        if (!path.startsWith('/api/') && !path.startsWith('/iceberg/') && !path.startsWith('/api-docs/') && !path.startsWith('/__sim') && path !== '/portal-config.json') return next()
        if (!LOOPBACK.has(request.socket.remoteAddress ?? '')) {
          response.statusCode = 403
          return response.end('The simulated node answers loopback requests only.')
        }
        void load()
          .then((loaded) => answer(loaded, request, response))
          .catch((error: unknown) => {
            server.config.logger.error(`Simulated node failed: ${error instanceof Error ? error.stack : String(error)}`)
            if (!response.headersSent) response.statusCode = 500
            response.end()
          })
      })
    },
  }
}

async function startSimulation(server: ViteDevServer): Promise<Simulation> {
  const module = (await server.ssrLoadModule('/sim/node.ts')) as { createSimulation(options: { seed: number }): Simulation }
  const seed = Number(process.env.ARUNA_SIM_SEED) || 1
  server.config.logger.info(`Simulated realm ready with seed ${seed}`)
  return module.createSimulation({ seed })
}

async function answer(simulation: Simulation, request: IncomingMessage, response: ServerResponse) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(name, value)
    else if (Array.isArray(value)) headers.set(name, value.join(', '))
  }
  const method = request.method ?? 'GET'
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(request)
  const url = `http://${request.headers.host ?? '127.0.0.1'}${request.url ?? '/'}`
  const result = await simulation.handle(new Request(url, { method, headers, body }))
  if (result.headers.get(DROP_HEADER)) {
    request.socket.destroy()
    return
  }
  response.statusCode = result.status
  result.headers.forEach((value, name) => response.setHeader(name, value))
  if (!result.body) return response.end()
  response.flushHeaders()
  const reader = result.body.getReader()
  // A closed tab or an aborted fetch ends an open stream, such as the notification stream.
  response.on('close', () => void reader.cancel().catch(() => undefined))
  while (true) {
    const { done, value } = await reader.read()
    if (done || response.destroyed) break
    response.write(value)
  }
  response.end()
}

function readBody(request: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Uint8Array.from(Buffer.concat(chunks))))
    request.on('error', reject)
  })
}
