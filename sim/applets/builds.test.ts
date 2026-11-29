// The source and build routes where the simulated node follows the real one closely: the builder
// job of a build on the job routes, the request body limit of a commit, and the drafts list order.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import { ApiError } from '../../src/lib/api/client'
import { getJob } from '../../src/lib/jobs'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from '../workflows/testing'

afterEach(() => vi.unstubAllGlobals())

function connected() {
  const clocked = clockedSimulation()
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => clocked.sim.handle(new Request(String(input), init)))
  const as = (name: string, node = 'n1') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(clocked.sim, name) })
  return { ...clocked, as }
}

const statusOf = (work: Promise<unknown>) => work.then(() => 200, (error: unknown) => (error instanceof ApiError ? error.status : 0))

describe('builds and commits on the simulated node', () => {
  it('shows the builder job of a build to the person who started it, until it ended', async () => {
    const { sim, clock, as } = connected()
    const lena = as('Lena Fischer')
    const table = (await api.listApplets({ group_id: groupId(sim, 'Plant genomics') }, lena)).items.find((item) => item.name === 'Isolate assembly table')!
    const started = await api.startBuild(table.applet_id, {}, lena)
    expect((await getJob(started.job_id, lena)).state).not.toBe('succeeded')
    expect(await statusOf(getJob(started.job_id, as('Jonas Weber')))).toBe(404)
    clock.ms += 60_000
    expect((await getJob(started.job_id, lena)).state).toBe('succeeded')
    const seeded = (await api.listDrafts(table.applet_id, lena)).drafts.find((draft) => draft.state === 'building' && draft.build_id !== started.build_id)!
    expect((await getJob(seeded.job_id, lena)).state).toBe('running')
  })

  it('answers 413 to a commit over the node limit and keeps main as it was', async () => {
    const { sim, as } = connected()
    const lena = as('Lena Fischer')
    const table = (await api.listApplets({ group_id: groupId(sim, 'Plant genomics') }, lena)).items.find((item) => item.name === 'Isolate assembly table')!
    const tree = await api.getSource(table.applet_id, {}, lena)
    const big = btoa('x'.repeat(800 * 1024))
    expect(await statusOf(api.commitSource(table.applet_id, { base: tree.commit, message: 'Too large', files: { 'data.json': big } }, lena))).toBe(413)
    expect((await api.getSource(table.applet_id, {}, lena)).commit).toBe(tree.commit)
  })

  it('says a node builds nothing before it checks who asks for the drafts', async () => {
    const { sim, as } = connected()
    const tom = as('Tom Becker', 'n2')
    const soil = (await api.listApplets({ group_id: groupId(sim, 'Soil microbiome') }, tom)).items[0]!
    const refused = await api.listDrafts(soil.applet_id, tom).then(() => null, (error: unknown) => api.appletRefusal(error))
    expect(refused).toMatchObject({ kind: 'unavailable', detail: 'this node builds no applets' })
  })
})
