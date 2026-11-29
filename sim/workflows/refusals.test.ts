// Checks that the simulated automation routes refuse and answer as the node at origin/main does.
import { describe, expect, it } from 'vitest'
import { answer, clockedSimulation, groupId, post, tokenOf } from './testing'

interface Automation { automation_id: string; name: string; revision: number; lifecycle: string; spec: { stages: Array<Record<string, unknown>> } }

const n3 = { node: 'n3' }

function world() {
  const { sim } = clockedSimulation()
  const lena = tokenOf(sim, 'Lena Fischer')
  const plant = groupId(sim, 'Plant genomics')
  const named = async (name: string) => (await answer<{ items: Automation[] }>(sim, `/compute/automations?group_id=${plant}`, { token: lena, ...n3 })).body.items.find((item) => item.name === name)!
  const policy = (features: unknown) => answer(sim, '/system/realm/features', { method: 'PUT', token: tokenOf(sim, 'Maria Keller'), body: JSON.stringify({ features }) })
  return { sim, lena, plant, named, policy }
}

const notice = { triggers: [{ kind: 'manual' }], stages: [{ name: 'tell', kind: 'notify', audience: 'group_admins', message: 'Hi' }], scope: { audiences: ['group_admins'] } }

describe('features the node checks', () => {
  it('refuses starts and edits while automatic starts are off for the group, and still pauses', async () => {
    const { sim, lena, plant, named, policy } = world()
    const hello = await named('Say hello on demand')
    await policy({ automations: { mode: 'scoped', default: true, groups: { [plant]: false } } })

    const refused = await answer(sim, `/compute/automations/${hello.automation_id}/start`, { token: lena, ...n3, ...post({}) })
    expect(refused).toEqual({ status: 403, body: { error: 'feature_disabled', feature: 'automations', scope: 'group', message: 'The feature `automations` is turned off for this group.' } })
    expect((await answer(sim, '/compute/automations', { token: lena, ...n3, ...post({ group_id: plant, name: 'Tell', spec: notice }) })).status).toBe(403)
    expect((await answer(sim, `/compute/automations/${hello.automation_id}/pause`, { token: lena, ...n3, ...post({}) })).body).toMatchObject({ lifecycle: 'paused' })
    expect((await answer<{ features: Record<string, unknown> }>(sim, `/system/realm/features/effective?group_id=${plant}`, { token: lena })).body.features.automations).toEqual({ state: 'off', reason: 'group' })
  })

  it('turns automatic starts off with workflows, and the save names workflows', async () => {
    const { sim, lena, plant, policy } = world()
    await policy({ automations: { mode: 'scoped', default: true, groups: {} }, workflows: { mode: 'forced_off' } })

    expect((await answer<{ features: Record<string, unknown> }>(sim, `/system/realm/features/effective?group_id=${plant}`, { token: lena })).body.features.automations)
      .toEqual({ state: 'off', reason: 'dependency', dependency: 'workflows' })
    const saved = await answer(sim, '/compute/automations/save', { token: lena, ...n3, ...post({ group_id: plant, workflow: { name: 'W', source: { uwe_yaml: 'x' } }, automation: { name: 'A', spec: notice } }) })
    expect(saved).toMatchObject({ status: 403, body: { feature: 'workflows', scope: 'realm' } })
  })
})

describe('automation records', () => {
  it('forgets a deleted automation on every route', async () => {
    const { sim, lena, plant } = world()
    const made = (await answer<Automation>(sim, '/compute/automations', { token: lena, ...n3, ...post({ group_id: plant, name: 'Tell', spec: notice }) })).body
    expect((await answer(sim, `/compute/automations/${made.automation_id}`, { token: lena, ...n3, method: 'DELETE' })).status).toBe(204)

    expect((await answer(sim, `/compute/automations/${made.automation_id}`, { token: lena, ...n3 })).status).toBe(404)
    expect((await answer(sim, `/compute/automations/${made.automation_id}/request-approval`, { token: lena, ...n3, ...post({}) })).status).toBe(404)
    expect((await answer(sim, `/compute/automations/${made.automation_id}`, { token: lena, ...n3, method: 'DELETE' })).status).toBe(404)
    const listed = (await answer<{ items: Automation[] }>(sim, `/compute/automations?group_id=${plant}&lifecycle=removed`, { token: lena, ...n3 })).body.items
    expect(listed).toEqual([])
  })

  it('takes names of up to 120 characters', async () => {
    const { sim, lena, plant } = world()
    expect((await answer(sim, '/compute/automations', { token: lena, ...n3, ...post({ group_id: plant, name: 'a'.repeat(120), spec: notice }) })).status).toBe(201)
    expect((await answer(sim, '/compute/automations', { token: lena, ...n3, ...post({ group_id: plant, name: 'a'.repeat(121), spec: notice }) })).body).toEqual({ error: 'name needs 1..=120 chars', code: 'Bad request' })
  })

  it('answers only on its host node, and records a call to another node', async () => {
    const { sim, lena, plant, named } = world()
    const hello = await named('Say hello on demand')

    expect((await answer(sim, `/compute/automations/${hello.automation_id}`, { token: lena })).status).toBe(404)
    expect(sim.state.misdirected).toEqual([{ path: `/api/v1/compute/automations/${hello.automation_id}`, node: 'n1', owner: 'n3' }])
    expect((await answer<{ items: unknown[] }>(sim, `/compute/automations?group_id=${plant}`, { token: lena })).body.items).toEqual([])
  })

  it('answers every step field, the graph labels and the ports of the node', async () => {
    const { sim, lena, named } = world()
    const review = await named('Count genes in office hours')
    expect(review.spec.stages[0]).toMatchObject({ name: 'count', kind: 'run', when: 'passed', secrets: {}, provenance_crate: false })

    const graph = (await answer<{ nodes: unknown[]; edges: Array<{ from: { port: string } }> }>(sim, `/compute/automations/${review.automation_id}/graph`, { token: lena, ...n3 })).body
    expect(graph.nodes).toEqual([
      { id: 'trigger:0', kind: 'input', label: 'Manual start', tool: 'manual', version: null },
      { id: 'stage:count', kind: 'subworkflow', label: 'count', tool: 'run', version: 'v1' },
      { id: 'stage:check', kind: 'step', label: 'check', tool: 'approval', version: null },
    ])
    expect(graph.edges.map((edge) => edge.from.port)).toEqual(['fire', 'passed'])
  })
})
