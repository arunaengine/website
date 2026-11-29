// The version steps the Versions tab and the review use, against the simulated node: a release that
// lacks an index.html, a rollback, a version taken down and a rejection while applets are off.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import { refusalText } from '../../src/lib/applets/refusals'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from '../workflows/testing'
import type { Simulation } from '../node'

function connect(sim: Simulation) {
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
  return (name: string) => ({ baseUrl: `${ORIGIN}/api/v1`, token: tokenOf(sim, name) })
}

const refusal = async (work: Promise<unknown>) => api.appletRefusal(await work.then(() => null, (error: unknown) => error))

afterEach(() => vi.unstubAllGlobals())

describe('the version steps on the simulated node', () => {
  it('refuses a folder without an index.html in the words of the node', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const lena = as('Lena Fischer')
    const items = (await api.listApplets({ group_id: groupId(sim, 'Plant genomics') }, lena)).items
    const submit = items.find((item) => item.name === 'Submit reads')!
    const found = await refusal(api.releaseVersion(submit.applet_id, { root: 'src' }, lena))
    expect(found).toMatchObject({ kind: 'invalid', detail: 'a version holds no index.html at its root' })
    expect(refusalText(found!)).toBe('The folder needs an index.html at its top.')
  })

  it('rolls back, takes the live version down and rejects while applets are off', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const jonas = as('Jonas Weber')
    const plant = groupId(sim, 'Plant genomics')
    const submit = (await api.listApplets({ group_id: plant }, jonas)).items.find((item) => item.name === 'Submit reads')!
    const back = await api.rollbackVersion(submit.applet_id, 2, submit.revision, jonas)
    expect(back.live_version).toBe(2)
    const down = await api.takeDown(submit.applet_id, 2, back.revision, jonas)
    expect(down).toMatchObject({ live_version: null, lifecycle: 'paused' })
    expect(down.versions.find((entry) => entry.version === 2)?.state).toBe('taken_down')
    expect(await refusal(api.rollbackVersion(submit.applet_id, 2, null, jonas))).toMatchObject({ kind: 'conflict' })
    expect(down.pending?.version).toBe(4)

    const maria = as('Maria Keller')
    const call = (method: string, body?: unknown) => fetch(`${ORIGIN}/api/v1/system/realm/features`, { method, headers: { Authorization: `Bearer ${maria.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const current = (await (await call('GET')).json()).features
    const off = { ...current, applets: { ...(current.applets ?? { mode: 'scoped', default: true }), groups: { ...(current.applets?.groups ?? {}), [plant]: false } } }
    expect((await call('PUT', { features: off })).status).toBe(200)
    expect(await refusal(api.approveVersion(submit.applet_id, 4, null, jonas))).toMatchObject({ kind: 'feature_off' })
    const rejected = await api.changeApplet(submit.applet_id, 'reject', down.revision, jonas)
    expect(rejected.pending).toBeNull()
  })
})
