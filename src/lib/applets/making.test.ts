import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import type { Applet } from '@/lib/api/applets'
import { makeApplet, madeWords, NOTHING_MADE, type MakeCalls, type MakeInput, type Made } from './making'
import { sampleApplet } from './testing'

const INPUT: MakeInput = { create: { group_id: 'g', name: 'Yield', slug: 'yield', repository: 'r' }, files: { 'index.html': 'PGgxPg==' }, message: 'Made in the applet builder' }
const fresh = sampleApplet({ lifecycle: 'private', live_version: null, versions: [], slug: 'yield', name: 'Yield', repository: 'r' })

function calls(change: Partial<MakeCalls> = {}): MakeCalls & { order: string[] } {
  const order: string[] = []
  const log = <T>(name: string, value: T) => async () => {
    order.push(name)
    return value
  }
  return {
    order,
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
    expect(api.releaseVersion).toHaveBeenCalledWith(fresh.applet_id, { revision: 'c2' }, {})
    expect(madeWords(result.made, 'Yield')).toBe('Yield exists with its files and a private version 1.')
    expect(seen.some((made) => made.unsure === 'commit')).toBe(true)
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
    const landed = calls({ getSource: async () => ({ commit: 'c2', files: [{ path: 'index.html', content: 'PGgxPg==' }] }) })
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

  it('reads the versions after a release without an answer', async () => {
    const api = calls()
    const result = await makeApplet({ applet: fresh, commit: 'c2', version: null, unsure: 'release' }, INPUT, api, {}, () => undefined)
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
