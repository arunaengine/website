// Shared steps of the workflow tests: a simulation on a clock the test moves, and calls as a person.
import { createSimulation, type Simulation } from '../node'

export const ORIGIN = 'http://127.0.0.1:5173'
export const START_MS = Date.UTC(2026, 10, 28, 12, 0, 0)

export interface Clocked {
  sim: Simulation
  clock: { ms: number }
}

export function clockedSimulation(seed = 7): Clocked {
  const clock = { ms: START_MS }
  return { sim: createSimulation({ seed, now: () => clock.ms, wait: async () => {} }), clock }
}

export function tokenOf(sim: Simulation, name: string): string {
  return sim.state.issueToken(sim.state.world.people.find((person) => person.name === name)!)
}

export function groupId(sim: Simulation, name: string): string {
  return sim.state.world.groups.find((group) => group.name === name)!.id
}

export async function call(sim: Simulation, path: string, init: RequestInit & { token?: string; node?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (init.body) headers.set('Content-Type', 'application/json')
  const base = init.node && init.node !== 'n1' ? `/__sim/nodes/${init.node}/api/v1` : '/api/v1'
  return sim.handle(new Request(`${ORIGIN}${base}${path}`, { ...init, headers }))
}

export async function answer<T = Record<string, unknown>>(sim: Simulation, path: string, init: RequestInit & { token?: string; node?: string } = {}): Promise<{ status: number; body: T }> {
  const response = await call(sim, path, init)
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T }
}

export const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
