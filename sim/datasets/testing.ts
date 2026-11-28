// Helpers of the datasets tests: a simulation with a ticking clock and calls through `handle`.
import { createSimulation, type Simulation } from '../node'

const ORIGIN = 'http://127.0.0.1:5173'
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

export function simulation(seed = 7): Simulation {
  let tick = 0
  return createSimulation({ seed, now: () => NOW + ++tick * 1000, wait: async () => undefined })
}

export function tokenOf(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

export function call(sim: Simulation, path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(`${ORIGIN}/api/v1${path}`, { ...init, headers }))
}

export async function body<T = any>(response: Promise<Response>): Promise<T> {
  return (await response).json() as Promise<T>
}

export function groupId(sim: Simulation, name: string): string {
  return sim.state.world.groups.find((group) => group.name === name)!.id
}

export async function documentNamed(sim: Simulation, token: string, name: string) {
  const list = await body(call(sim, '/metadata?include=summary&limit=100', { token }))
  return list.documents.find((entry: any) => entry.rocrate_summary['@graph'][1].name === name)
}
