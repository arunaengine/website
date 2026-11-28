// Helpers of the data tests: calls to one node of the simulated realm and a group's buckets.
import type { Simulation } from '../node'

const ORIGIN = 'http://127.0.0.1:5173'

export function onNode(sim: Simulation, slug: string, path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  return sim.handle(new Request(`${ORIGIN}/__sim/nodes/${slug}/api/v1${path}`, { ...init, headers }))
}

export function bucketsOf(sim: Simulation, groupName: string) {
  const group = sim.state.world.groups.find((entry) => entry.name === groupName)!
  return sim.state.world.buckets.filter((bucket) => bucket.groupId === group.id)
}
