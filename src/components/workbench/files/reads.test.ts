import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type ObjectListResponse } from '@/lib/api'
import type { FileLink } from '../myfiles'

// Each call names the node it went to; a test answers it when it wants to.
interface Call { bucket: string; query: Record<string, unknown>; nodeId: string | null | undefined; resolve: (value: ObjectListResponse) => void; reject: (error: unknown) => void }
const calls: Call[] = []
const usage = vi.fn()
const sessionEpoch = ref(1)

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch }) }))
vi.mock('@/composables/aruna/storage', () => ({
  listBucketObjects: (bucket: string, query: Record<string, unknown>, nodeId: string | null) =>
    new Promise((resolve, reject) => calls.push({ bucket, query, nodeId, resolve, reject })),
  getBucketUsage: (...args: unknown[]) => usage(...args),
}))

const { readLink, useBranches, useFolder, useLinkStates } = await import('./reads')

const link = (key: string, nodeId = 'node-b'): FileLink => ({ nodeId, groupId: 'plant', bucket: 'raw', key, collection: null })
const page = (objects: Array<{ key: string; size?: number }>, prefixes: string[] = [], more = false): ObjectListResponse => ({
  bucket: 'raw',
  objects: objects.map((entry) => ({ version_id: 'v1', ...entry })),
  prefixes,
  next_cursor: more ? 'next' : null,
})
const flush = async () => {
  for (let round = 0; round < 10; round += 1) await Promise.resolve()
}

beforeEach(() => {
  calls.length = 0
  usage.mockReset()
  sessionEpoch.value = 1
})

describe('reading one link', () => {
  it('asks the node that holds the bucket and finds a file by its exact key', async () => {
    const read = readLink(link('runs/results.tsv'))
    await flush()
    expect(calls[0]).toMatchObject({ bucket: 'raw', nodeId: 'node-b', query: { prefix: 'runs/results.tsv', limit: 1 } })
    calls[0]!.resolve(page([{ key: 'runs/results.tsv', size: 2048 }]))
    expect(await read).toEqual({ state: 'file', size: 2048, modified: null })
  })

  it('says a file is gone when the listing holds only a longer key', async () => {
    const read = readLink(link('runs/results.tsv'))
    await flush()
    calls[0]!.resolve(page([{ key: 'runs/results.tsv.bak', size: 1 }]))
    expect(await read).toEqual({ state: 'gone', what: 'file' })
  })

  it('counts a folder from one listing and says when more follow', async () => {
    const read = readLink(link('processed/'))
    await flush()
    expect(calls[0]!.query).toMatchObject({ prefix: 'processed/', delimiter: '/' })
    calls[0]!.resolve(page([{ key: 'processed/' }, { key: 'processed/a.tsv' }], ['processed/sub/'], true))
    expect(await read).toEqual({ state: 'folder', count: 2, more: true })
    const none = readLink(link('empty/'))
    await flush()
    calls[1]!.resolve(page([]))
    expect(await none).toEqual({ state: 'empty' })
  })

  it('takes a whole bucket from its usage, never from a listing of every key', async () => {
    usage.mockResolvedValue({ bucket: 'raw', objects: 12, versions: 12, delete_markers: 0, open_multipart_uploads: 0, logical_bytes: 900, current_bytes: 800, complete: false })
    expect(await readLink(link(''))).toEqual({ state: 'bucket', bytes: 800, objects: 12, complete: false })
    // A node that counts no current bytes still names what the bucket stores.
    usage.mockResolvedValueOnce({ bucket: 'raw', objects: 12, versions: 12, delete_markers: 0, open_multipart_uploads: 0, logical_bytes: 900, referenced_bytes: 100, complete: true })
    expect(await readLink(link(''))).toEqual({ state: 'bucket', bytes: 1000, objects: 12, complete: true })
    expect(usage).toHaveBeenCalledWith('raw', 'node-b')
    expect(calls).toHaveLength(0)
  })

  it('names a refusal, a deleted bucket and a silent node apart', async () => {
    const answers = [new ApiError(403, 'Forbidden'), new ApiError(404, 'No such bucket'), new ApiError(503, 'Unavailable'), new TypeError('Failed to fetch')]
    const states = []
    for (const error of answers) {
      const read = readLink(link('a.tsv'))
      await flush()
      calls.at(-1)!.reject(error)
      states.push((await read).state)
    }
    expect(states).toEqual(['denied', 'gone', 'offline', 'offline'])
  })
})

describe('the states of all links', () => {
  it('drops an answer that comes after the group of the top bar changed', async () => {
    const links = shallowRef([link('a.tsv')])
    const group = ref<string | null>('plant')
    const scope = effectScope()
    const { states } = scope.run(() => useLinkStates(links, group))!
    await flush()
    expect(states.value.get('node-b|raw|a.tsv')).toEqual({ state: 'loading' })
    const old = calls[0]!
    group.value = 'soil'
    await nextTick()
    await flush()
    old.resolve(page([{ key: 'a.tsv', size: 1 }]))
    await flush()
    expect(states.value.get('node-b|raw|a.tsv')).toEqual({ state: 'loading' })
    calls.at(-1)!.resolve(page([{ key: 'a.tsv', size: 5 }]))
    await flush()
    expect(states.value.get('node-b|raw|a.tsv')).toEqual({ state: 'file', size: 5, modified: null })
    scope.stop()
  })

  it('reads a link added later once and forgets a removed one', async () => {
    const links = shallowRef([link('a.tsv')])
    const scope = effectScope()
    const { states } = scope.run(() => useLinkStates(links, ref('plant')))!
    await flush()
    links.value = [link('a.tsv'), link('b.tsv', 'node-c')]
    await nextTick()
    await flush()
    expect(calls.map((call) => `${call.nodeId} ${call.query.prefix}`)).toEqual(['node-b a.tsv', 'node-c b.tsv'])
    links.value = [link('b.tsv', 'node-c')]
    await nextTick()
    expect([...states.value.keys()]).toEqual(['node-c|raw|b.tsv'])
    scope.stop()
  })
})

describe('folders opened in place', () => {
  it('lists a folder on its node, reads on with Load more and forgets it all for another group', async () => {
    const group = ref<string | null>('plant')
    const scope = effectScope()
    const tree = scope.run(() => useBranches(group))!

    void tree.read('row-1', { nodeId: 'node-b', bucket: 'raw', prefix: 'runs/' })
    expect(tree.branches.value.get('row-1')).toEqual({ state: 'loading' })
    expect(calls[0]).toMatchObject({ bucket: 'raw', nodeId: 'node-b', query: { prefix: 'runs/', delimiter: '/' } })
    calls[0]!.resolve({ ...page([{ key: 'runs/a.tsv', size: 3 }], ['runs/day1/']), next_cursor: 'c2' })
    await flush()
    expect(tree.branches.value.get('row-1')).toMatchObject({ state: 'ready', folders: ['runs/day1/'], cursor: 'c2' })

    void tree.read('row-1', { nodeId: 'node-b', bucket: 'raw', prefix: 'runs/' }, true)
    expect(calls[1]!.query).toMatchObject({ cursor: 'c2' })
    calls[1]!.resolve(page([{ key: 'runs/b.tsv', size: 4 }], ['runs/day2/']))
    await flush()
    const read = tree.branches.value.get('row-1')
    expect(read).toMatchObject({ state: 'ready', folders: ['runs/day1/', 'runs/day2/'], cursor: null })
    expect(read?.state === 'ready' && read.files.map((file) => file.key)).toEqual(['runs/a.tsv', 'runs/b.tsv'])

    void tree.read('row-2', { nodeId: 'node-c', bucket: 'raw', prefix: '' })
    group.value = 'soil'
    await nextTick()
    calls[2]!.resolve(page([{ key: 'late.tsv' }]))
    await flush()
    expect(tree.branches.value.size).toBe(0)
    scope.stop()
  })

  it('says why a folder could not be read', async () => {
    const scope = effectScope()
    const tree = scope.run(() => useBranches(ref('plant')))!
    void tree.read('row-1', { nodeId: 'node-b', bucket: 'raw', prefix: 'secret/' })
    calls[0]!.reject(new ApiError(403, 'Forbidden'))
    await flush()
    expect(tree.branches.value.get('row-1')).toEqual({ state: 'failed', reason: { state: 'denied' } })
    scope.stop()
  })

  it('adds the next listing of an open folder after the entries shown', async () => {
    const scope = effectScope()
    const at = shallowRef<{ nodeId: string; bucket: string; prefix: string } | null>({ nodeId: 'node-b', bucket: 'raw', prefix: 'runs/' })
    const folder = scope.run(() => useFolder(at, ref('plant')))!
    calls[0]!.resolve({ ...page([{ key: 'runs/a.tsv' }]), next_cursor: 'c2' })
    await flush()
    expect(folder.listing.value).toMatchObject({ more: true, cursor: 'c2' })

    void folder.load(true)
    expect(calls[1]!.query).toMatchObject({ cursor: 'c2' })
    calls[1]!.resolve(page([{ key: 'runs/b.tsv' }]))
    await flush()
    expect(folder.listing.value?.files.map((file) => file.key)).toEqual(['runs/a.tsv', 'runs/b.tsv'])
    expect(folder.listing.value).toMatchObject({ more: false, cursor: null })
    scope.stop()
  })
})
