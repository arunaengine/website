import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import type { Applet } from '@/lib/api/applets'
import { makeApplet, madeWords, NOTHING_MADE, type MakeCalls, type MakeInput, type Made } from './making'
import { sampleApplet } from './testing'

const INPUT: MakeInput = { dataset: null, create: { group_id: 'g', name: 'Yield', slug: 'yield', repository: 'r' }, files: { 'applet/index.html': 'PGgxPg==' }, message: 'Made in the applet builder', root: 'applet' }
const DATASET = { group_id: 'g', path: 'applets/yield', name: 'Yield applet files', description: 'd', date_published: '2026-11-29' }
const fresh = sampleApplet({ lifecycle: 'private', live_version: null, versions: [], slug: 'yield', name: 'Yield', repository: 'r' })

function calls(change: Partial<MakeCalls> = {}): MakeCalls & { order: string[] } {
  const order: string[] = []
  const log = <T>(name: string, value: T) => async () => {
    order.push(name)
    return value
  }
  return {
    order,
    createDataset: vi.fn(log('dataset', { document_id: 'd1' })),
    findDataset: vi.fn(log('find', 'd1')),
    wait: async () => undefined,
    createApplet: vi.fn(log('create', fresh)),
    listApplets: vi.fn(log('list', { items: [fresh], next_cursor: null, total: null })),
    getApplet: vi.fn(log('get', { ...fresh, versions: [{ version: 1, commit: 'c2', state: 'private', created_by: 'u', created_at: '', approved_by: null }] } as Applet)),
    getSource: vi.fn(log('source', { commit: 'c1', files: [] })),
    commitSource: vi.fn(log('commit', 'c2')),
    releaseVersion: vi.fn(log('release', { version: 1, commit: 'c2', state: 'private' as const })),
    ...change,
  }
}

const silent = () => Promise.reject(new TypeError('Failed to fetch'))

describe('making an applet', () => {
  it('sends each call once, in order, and keeps every step', async () => {
    const api = calls()
    const seen: Made[] = []
    const result = await makeApplet(NOTHING_MADE, INPUT, api, {}, (made) => seen.push(made))
    expect(api.order).toEqual(['create', 'source', 'commit', 'release'])
    expect(result.failed).toBeNull()
    expect(result.made).toMatchObject({ commit: 'c2', version: 1, unsure: null })
    expect(api.commitSource).toHaveBeenCalledWith(fresh.applet_id, { base: 'c1', message: INPUT.message, files: INPUT.files }, {})
    expect(api.releaseVersion).toHaveBeenCalledWith(fresh.applet_id, { revision: 'c2', root: 'applet' }, {})
    expect(api.createDataset).not.toHaveBeenCalled()
    expect(madeWords(result.made, 'Yield')).toBe('Yield exists with its files and a private version 1.')
    expect(seen.some((made) => made.unsure === 'commit')).toBe(true)
  })

  it('makes a Dataset for the files first and names it as the repository', async () => {
    const api = calls({ listApplets: vi.fn(async () => (api.order.push('list'), { items: [], next_cursor: null, total: null })) })
    const result = await makeApplet(NOTHING_MADE, { ...INPUT, dataset: DATASET, create: { ...INPUT.create, repository: null } }, api, {}, () => undefined)
    expect(api.order).toEqual(['list', 'dataset', 'create', 'source', 'commit', 'release'])
    expect(api.createApplet).toHaveBeenCalledWith({ ...INPUT.create, repository: 'd1' }, {})
    expect(result.made).toMatchObject({ dataset: 'd1', version: 1 })
  })

  it('makes no Dataset for an address already taken in the group', async () => {
    const api = calls()
    const result = await makeApplet(NOTHING_MADE, { ...INPUT, dataset: DATASET, create: { ...INPUT.create, repository: null } }, api, {}, () => undefined)
    expect(result.failed).toMatchObject({ step: 'create', taken: true })
    expect(api.createDataset).not.toHaveBeenCalled()
    expect(result.made).toEqual(NOTHING_MADE)
  })

  it('finds the Dataset whose creation had no answer instead of making a second one', async () => {
    const empty = async () => ({ items: [], next_cursor: null, total: null })
    const first = calls({ createDataset: silent, listApplets: empty })
    const input = { ...INPUT, dataset: DATASET, create: { ...INPUT.create, repository: null } }
    const stopped = await makeApplet(NOTHING_MADE, input, first, {}, () => undefined)
    expect(stopped.failed).toMatchObject({ step: 'dataset', unconfirmed: true })
    expect(madeWords(stopped.made, 'Yield')).toBe('It is not known whether the Dataset for the files of Yield was made.')
    const again = calls()
    const result = await makeApplet(stopped.made, input, again, {}, () => undefined)
    expect(again.createDataset).not.toHaveBeenCalled()
    expect(again.findDataset).toHaveBeenCalledWith('g', 'applets/yield')
    expect(again.createApplet).toHaveBeenCalledWith({ ...INPUT.create, repository: 'd1' }, {})
    expect(result.failed).toBeNull()
  })

  it('reads the source of a new Dataset again while its repository is not there yet', async () => {
    let reads = 0
    const api = calls({ getSource: async () => (++reads < 3 ? Promise.reject(new ApiError(404, 'not found')) : { commit: 'c1', files: [] }) })
    const result = await makeApplet(NOTHING_MADE, INPUT, api, {}, () => undefined)
    expect(reads).toBe(3)
    expect(api.commitSource).toHaveBeenCalledOnce()
    expect(result.failed).toBeNull()
  })

  it('stops at a taken address with nothing made', async () => {
    const api = calls({ createApplet: () => Promise.reject(new ApiError(409, 'the host yield.apps.example.org is taken')) })
    const result = await makeApplet(NOTHING_MADE, INPUT, api, {}, () => undefined)
    expect(result.failed).toMatchObject({ step: 'create', taken: true, unconfirmed: false })
    expect(result.made).toEqual(NOTHING_MADE)
  })

  it('never resends a commit without an answer; going on reads the source first', async () => {
    const first = calls({ commitSource: silent })
    const stopped = await makeApplet(NOTHING_MADE, INPUT, first, {}, () => undefined)
    expect(stopped.failed).toMatchObject({ step: 'commit', unconfirmed: true })
    expect(stopped.made).toMatchObject({ commit: null, unsure: 'commit' })
    expect(first.order).toEqual(['create', 'source'])
    expect(madeWords(stopped.made, 'Yield')).toBe('Yield exists. It is not known whether its files were saved.')

    // The commit did land: the files are on main, so it is not sent again.
    const landed = calls({ getSource: async () => ({ commit: 'c2', files: [{ path: 'applet/index.html', content: 'PGgxPg==' }] }) })
    const after = await makeApplet(stopped.made, INPUT, landed, {}, () => undefined)
    expect(landed.commitSource).not.toHaveBeenCalled()
    expect(after.made).toMatchObject({ commit: 'c2', version: 1 })
  })

  it('finds an applet whose creation had no answer instead of making a second one', async () => {
    const api = calls()
    const result = await makeApplet({ ...NOTHING_MADE, unsure: 'create' }, INPUT, api, {}, () => undefined)
    expect(api.createApplet).not.toHaveBeenCalled()
    expect(api.order[0]).toBe('list')
    expect(result.made.applet?.applet_id).toBe(fresh.applet_id)
  })

  it('never takes another applet with the same name and address as its own', async () => {
    const taken = () => Promise.reject(new ApiError(409, 'the host yield.apps.example.org is taken'))
    for (const input of [INPUT, { ...INPUT, dataset: DATASET, create: { ...INPUT.create, repository: null } }]) {
      const api = calls({ listApplets: async () => ({ items: [{ ...fresh, repository: 'other' }], next_cursor: null, total: null }), createApplet: taken })
      const result = await makeApplet({ ...NOTHING_MADE, dataset: input.dataset ? 'd1' : null, unsure: 'create' }, input, api, {}, () => undefined)
      expect(result.failed).toMatchObject({ step: 'create', taken: true })
      expect(result.made.applet).toBeNull()
      expect(api.commitSource).not.toHaveBeenCalled()
    }
    const own = calls({ listApplets: async () => ({ items: [{ ...fresh, repository: 'd1' }], next_cursor: null, total: null }) })
    const found = await makeApplet({ ...NOTHING_MADE, dataset: 'd1', unsure: 'create' }, { ...INPUT, dataset: DATASET, create: { ...INPUT.create, repository: null } }, own, {}, () => undefined)
    expect(own.createApplet).not.toHaveBeenCalled()
    expect(found.made.version).toBe(1)
  })

  it('never writes over a source that changed after a commit without an answer', async () => {
    const stopped = await makeApplet(NOTHING_MADE, INPUT, calls({ commitSource: silent }), {}, () => undefined)
    // Someone else moved main to c9 meanwhile; the node refuses a commit that does not start there.
    const commitSource = vi.fn(async (_id: string, body: { base: string }) => (body.base === 'c9' ? 'c10' : Promise.reject(new ApiError(412, 'main moved since base'))))
    const moved = calls({ getSource: async () => ({ commit: 'c9', files: [{ path: 'applet/index.html', content: 'b3RoZXI=' }] }), commitSource })
    let made = stopped.made
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await makeApplet(made, INPUT, moved, {}, () => undefined)
      expect(result.failed).toMatchObject({ step: 'commit', unconfirmed: false, text: 'The source changed since you opened it. Nothing was saved. Read it again and redo your change.' })
      expect(result.made).toMatchObject({ commit: null, version: null })
      made = result.made
    }
    expect(commitSource.mock.calls.map(([, body]) => body.base)).toEqual(['c1', 'c1'])
    expect(moved.releaseVersion).not.toHaveBeenCalled()
  })

  it('reads the versions after a release without an answer', async () => {
    const api = calls()
    const result = await makeApplet({ ...NOTHING_MADE, applet: fresh, commit: 'c2', unsure: 'release' }, INPUT, api, {}, () => undefined)
    expect(api.releaseVersion).not.toHaveBeenCalled()
    expect(result.made.version).toBe(1)
  })

  it('takes a refusal as an answer: the step did not happen', async () => {
    const api = calls({ releaseVersion: () => Promise.reject(new ApiError(409, 'applets are switched off', 'feature_disabled', { error: 'feature_disabled', feature: 'applets' })) })
    const result = await makeApplet(NOTHING_MADE, INPUT, api, {}, () => undefined)
    expect(result.failed).toMatchObject({ step: 'release', unconfirmed: false })
    expect(result.made).toMatchObject({ commit: 'c2', version: null, unsure: null })
    expect(madeWords(result.made, 'Yield')).toBe('Yield exists with its files, but it has no version yet.')
  })
})
