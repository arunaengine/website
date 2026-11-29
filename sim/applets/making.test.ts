// The builder's calls against the simulated node: a Dataset made for the applet's files (or one chosen
// on purpose), the applet, its first commit and its first private version, each sent once.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api/applets'
import { makeApplet, NOTHING_MADE, type MakeCalls, type MakeInput } from '../../src/lib/applets/making'
import { APPLET_ROOT, appletFiles, encodedFiles } from '../../src/lib/applets/page'
import { newForm, newSpec } from '../../src/lib/applets/spec'
import type { Simulation } from '../node'
import { ORIGIN, answer, clockedSimulation, groupId, post, tokenOf } from '../workflows/testing'

function connect(sim: Simulation) {
  vi.stubGlobal('window', { location: { origin: ORIGIN } })
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit) => sim.handle(new Request(String(input), init)))
  return (name: string, node = 'n1') => ({ baseUrl: node === 'n1' ? `${ORIGIN}/api/v1` : `${ORIGIN}/__sim/nodes/${node}/api/v1`, token: tokenOf(sim, name) })
}

function calls(sim: Simulation, token: string): MakeCalls {
  return {
    createDataset: async (body) => (await answer<{ document_id: string }>(sim, '/metadata', { ...post(body), token })).body,
    findDataset: async (group, path) => (await answer<{ documents: Array<{ document_id: string; document_path: string }> }>(sim, `/metadata?group_id=${group}&path_prefix=${path}`, { token })).body.documents.find((entry) => entry.document_path === path)?.document_id ?? null,
    createApplet: api.createApplet, listApplets: api.listApplets, getApplet: api.getApplet, getSource: api.getSource, commitSource: api.commitSource, releaseVersion: api.releaseVersion,
  }
}

/** Every Dataset of the group with the number of commits on its main branch. */
async function histories(sim: Simulation, token: string, group: string): Promise<Record<string, string[]>> {
  const listed = (await answer<{ documents: Array<{ document_id: string }> }>(sim, `/metadata?group_id=${group}&limit=1000`, { token })).body.documents
  const out: Record<string, string[]> = {}
  for (const entry of listed) out[entry.document_id] = (await answer<{ versions: Array<{ message: string }> }>(sim, `/metadata/${entry.document_id}/versions?limit=200`, { token })).body.versions.map((version) => version.message)
  return out
}

function input(group: string, slug: string, repository: string | null): MakeInput {
  const spec = { ...newSpec(), kind: 'form' as const, form: { ...newForm(), bucket: 'reads' } }
  const files = Object.fromEntries(Object.entries(encodedFiles(appletFiles(spec, 'Submit plates', null))).map(([path, content]) => [`${APPLET_ROOT}/${path}`, content]))
  const dataset = repository ? null : { group_id: group, path: `applets/${slug}`, name: 'Submit plates applet files', description: 'The files of the applet Submit plates.', date_published: '2026-11-28', public: false }
  return { dataset, create: { group_id: group, name: 'Submit plates', slug, repository }, files, message: 'Made in the applet builder', root: APPLET_ROOT }
}

afterEach(() => vi.unstubAllGlobals())

describe('making an applet on the simulated node', () => {
  it('makes a Dataset for its files first and leaves every other Dataset of the group as it was', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const jonas = as('Jonas Weber', 'n2')
    const before = await histories(sim, jonas.token, plant)

    const result = await makeApplet(NOTHING_MADE, input(plant, 'submit-plates', null), calls(sim, jonas.token), jonas, () => undefined)
    expect(result.failed).toBeNull()
    const after = await histories(sim, jonas.token, plant)
    const made = result.made.dataset!
    expect(Object.keys(after).filter((id) => !(id in before))).toEqual([made])
    for (const [id, messages] of Object.entries(before)) expect(after[id], id).toEqual(messages)
    expect(after[made]![0]).toBe('Made in the applet builder')

    const applet = await api.getApplet(result.made.applet!.applet_id, jonas)
    expect(applet).toMatchObject({ lifecycle: 'private', repository: made, host: 'submit-plates.apps.marburg.example.org' })
    expect(applet.versions).toEqual([expect.objectContaining({ version: 1, state: 'private', commit: result.made.commit })])
    // The version serves the applet's folder only, never the Dataset's metadata file.
    const served = (path: string) => sim.handle(new Request(`${ORIGIN}/__sim/applets/${applet.applet_id}/versions/1/${path}`))
    expect((await served('')).status).toBe(200)
    expect(await (await served('index.html')).text()).toContain('<h1>Submit plates</h1>')
    expect((await served('ro-crate-metadata.json')).status).toBe(404)
    // As the node does, a release of the top copies the Dataset's metadata file and serves it.
    const head = (await api.getSource(applet.applet_id, {}, jonas)).commit
    await api.commitSource(applet.applet_id, { base: head, message: 'A page at the top', files: { 'index.html': btoa('<h1>Top</h1>') } }, jonas)
    const top = await api.releaseVersion(applet.applet_id, { revision: 'main' }, jonas)
    expect(await (await sim.handle(new Request(`${ORIGIN}/__sim/applets/${applet.applet_id}/versions/${top.version}/ro-crate-metadata.json`))).text()).toContain('"@graph"')
    expect(sim.state.misdirected).toEqual([])

    const again = await makeApplet(NOTHING_MADE, input(plant, 'submit-plates', null), calls(sim, jonas.token), jonas, () => undefined)
    expect(again.failed).toMatchObject({ step: 'create', taken: true })
  })

  it('commits to a Dataset chosen on purpose, and only to it', async () => {
    const { sim } = clockedSimulation()
    const as = connect(sim)
    const plant = groupId(sim, 'Plant genomics')
    const jonas = as('Jonas Weber', 'n2')
    const before = await histories(sim, jonas.token, plant)
    const chosen = Object.keys(before)[0]!

    const result = await makeApplet(NOTHING_MADE, input(plant, 'plate-check', chosen), calls(sim, jonas.token), jonas, () => undefined)
    expect(result.failed).toBeNull()
    expect(result.made.dataset).toBeNull()
    const after = await histories(sim, jonas.token, plant)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    expect(after[chosen]).toEqual(['Made in the applet builder', ...before[chosen]!])
    for (const id of Object.keys(before).filter((entry) => entry !== chosen)) expect(after[id], id).toEqual(before[id])
  })
})
