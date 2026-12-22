// The seed holds what the applet screens show: a workflow that Leaf image upload can start on a node
// with workflows on, and a form on Marburg storage whose node refuses any link.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import { workflowArea } from '../workflows/store'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from '../workflows/testing'

afterEach(() => vi.unstubAllGlobals())

describe('the seeded applets', () => {
  it('link a workflow where workflows are on, and are refused where they are off', async () => {
    const { sim } = clockedSimulation()
    vi.stubGlobal('window', { location: { origin: ORIGIN } })
    vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
    const as = (name: string, node = 'n1') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(sim, name) })
    const jonas = as('Jonas Weber')
    const plant = (await api.listApplets({ group_id: groupId(sim, 'Plant genomics') }, jonas)).items
    const leaf = plant.find((item) => item.name === 'Leaf image upload')!
    const sort = workflowArea(sim.state).automations.find((entry) => entry.name === 'Sort leaf images')!
    expect(sort.spec.triggers).toEqual([{ kind: 'applet_submission', applet_id: leaf.applet_id }])
    const linked = await api.linkAutomations(leaf.applet_id, [sort.id], leaf.revision, jonas)
    expect(linked.automation_ids).toEqual([sort.id])
    expect((await api.linkAutomations(leaf.applet_id, [], linked.revision, jonas)).automation_ids).toEqual([])

    const marburg = as('Jonas Weber', 'n2')
    const intake = (await api.listApplets({ group_id: groupId(sim, 'Soil microbiome') }, marburg)).items.find((item) => item.name === 'Soil sample intake')!
    expect(intake.grants.submissions?.prefix).toBe('intake/')
    const refused = await api.linkAutomations(intake.applet_id, [sort.id], intake.revision, marburg).then(() => null, (error: unknown) => api.appletRefusal(error))
    expect(refused).toMatchObject({ kind: 'feature_off', feature: 'automations' })
    expect((await api.linkAutomations(intake.applet_id, [], intake.revision, marburg)).automation_ids).toEqual([])
  })
})
