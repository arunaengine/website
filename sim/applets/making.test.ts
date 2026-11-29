// The builder's three calls against the simulated node: an applet whose files a Dataset of the group
// keeps, its first commit and its first private version, each sent once.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import { makeApplet, NOTHING_MADE } from '../../src/lib/applets/making'
import { appletFiles, encodedFiles } from '../../src/lib/applets/page'
import { newForm, newSpec } from '../../src/lib/applets/spec'
import { datasetStore } from '../datasets/store'
import type { Simulation } from '../node'
import { ORIGIN, clockedSimulation, groupId, tokenOf } from '../workflows/testing'

function connect(sim: Simulation) {
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
  return (name: string, node = 'n1') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(sim, name) })
}

const CALLS = { createApplet: api.createApplet, listApplets: api.listApplets, getApplet: api.getApplet, getSource: api.getSource, commitSource: api.commitSource, releaseVersion: api.releaseVersion }

afterEach(() => vi.unstubAllGlobals())

describe('making an applet on the simulated node', () => {
  it('keeps its files in a Dataset of the group and serves version 1 to its creator only', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const jonas = as('Jonas Weber', 'n2')
    const dataset = [...datasetStore(sim.state).documents.values()].find((entry) => entry.groupId === plant)!
    const spec = { ...newSpec(), kind: 'form' as const, form: { ...newForm(), bucket: 'reads' } }
    const files = encodedFiles(appletFiles(spec, 'Submit plates', null))
    const input = { create: { group_id: plant, name: 'Submit plates', slug: 'submit-plates', repository: dataset.id }, files, message: 'Made in the applet builder' }

    const result = await makeApplet(NOTHING_MADE, input, CALLS, jonas, () => undefined)
    expect(result.failed).toBeNull()
    const applet = await api.getApplet(result.made.applet!.applet_id, jonas)
    expect(applet).toMatchObject({ lifecycle: 'private', access: 'private', serving: 'preview', repository: dataset.id, host: 'submit-plates.apps.marburg.example.org' })
    expect(applet.versions).toEqual([expect.objectContaining({ version: 1, state: 'private', commit: result.made.commit })])
    const tree = await api.getSource(applet.applet_id, { contents: true }, jonas)
    expect(tree.files.find((file) => file.path === 'applet.json')?.content).toBe(files['applet.json'])
    expect(sim.state.misdirected).toEqual([])

    const again = await makeApplet(NOTHING_MADE, input, CALLS, jonas, () => undefined)
    expect(again.failed).toMatchObject({ step: 'create', taken: true })
  })
})
