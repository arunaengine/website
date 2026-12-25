// What an approval reads of the stored thing, and that a late or failed read never says too much.
import { ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalRequest } from '@/lib/assistant/types'

const api = vi.hoisted(() => ({
  lookup: null as null | ((name: string, options?: { enough?: (hits: Array<{ node_id: string }>) => boolean }) => Promise<unknown>),
  document: null as null | (() => Promise<unknown>),
  crate: null as null | ((id: string, options?: { force?: boolean }) => Promise<unknown>),
  job: null as null | (() => Promise<unknown>),
}))
vi.mock('@/composables/aruna/crates', () => ({ loadRoCrate: (id: string, options?: { force?: boolean }) => api.crate!(id, options) }))
vi.mock('@/composables/aruna/documents', () => ({ getMetadataDocument: () => api.document!() }))
vi.mock('@/composables/aruna/groups', async () => ({ myGroups: (await import('vue')).ref([{ id: 'g-1', name: 'Plant genomics' }]), discoverableGroups: (await import('vue')).ref([]) }))
vi.mock('@/composables/aruna/search', () => ({ searchBuckets: () => {} }))
vi.mock('@/composables/aruna/state', async () => ({ apiBaseUrl: (await import('vue')).ref(''), authToken: (await import('vue')).ref(''), sessionEpoch: (await import('vue')).ref(1) }))
vi.mock('@/composables/useBucketCount', () => ({ lookupBuckets: async (_search: unknown, name: string, options?: { enough?: (hits: Array<{ node_id: string }>) => boolean }) => api.lookup!(name, options) }))
vi.mock('@/composables/useGroupSelection', async () => ({ activeGroupId: (await import('vue')).ref('g-1') }))
vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ nodeById: () => null, displayName: (id: string) => `Node ${id}`, isLocalNode: (id: string) => id === 'n-1' }) }))
vi.mock('@/lib/jobs', () => ({ getJob: () => api.job!(), jobLabel: () => 'Tool run' }))

const { sessionEpoch } = await import('@/composables/aruna/state')
const { useApproval } = await import('./useApproval')

const settle = () => new Promise((resolve) => setTimeout(resolve))
const request = (id: string, name: string, input: unknown): ApprovalRequest => ({ id, name, input })
const write = (id = 'c1', key = 'a.txt') => request(id, 'write_object', { bucket: 'soil', key, text: 'new' })
const crate = { '@graph': [{ '@id': 'ro-crate-metadata.json', about: { '@id': './' } }, { '@id': './', name: 'Soil reads' }] }
const fact = (text: ReturnType<typeof useApproval>, label: string) => text.value?.facts.find((entry) => entry.label === label)

beforeEach(() => {
  sessionEpoch.value = 1
  api.lookup = async () => ({ hits: [{ bucket: 'soil', node_id: 'n-1', group_id: 'g-1' }] })
  api.document = async () => ({ group_id: 'g-1', public: false })
  api.crate = async () => crate
  api.job = async () => ({ state: 'running', created_at: new Date().toISOString() })
})

describe('useApproval', () => {
  it('reads the place of the bucket and the file a write would replace', async () => {
    const read = vi.fn(async () => ({ size: 3, text: 'old' }))
    const text = useApproval(ref(write()), read)
    expect(fact(text, 'Replaces')?.value).toBe('Reading…')
    await settle()
    expect(read).toHaveBeenCalledExactlyOnceWith({ bucket: 'soil', key: 'a.txt', nodeId: 'n-1' })
    expect(fact(text, 'Bucket')).toMatchObject({ value: 'soil', hint: 'Node n-1' })
    expect(text.value?.content).toMatchObject({ before: 'old', text: 'new' })
  })

  it('prefers the connected node when two nodes hold a bucket of the same name', async () => {
    const foreign = { bucket: 'soil', node_id: 'n-2', group_id: 'g-1' }
    const local = { bucket: 'soil', node_id: 'n-1', group_id: 'g-1' }
    let stoppedOnForeign: boolean | undefined
    api.lookup = async (_name, options) => {
      stoppedOnForeign = options?.enough?.([foreign])
      return { hits: [foreign, local] }
    }
    const read = vi.fn(async () => ({ size: 3, text: 'local' }))
    const text = useApproval(ref(write()), read)
    await settle()
    expect(stoppedOnForeign).toBe(false)
    expect(read).toHaveBeenCalledExactlyOnceWith({ bucket: 'soil', key: 'a.txt', nodeId: 'n-1' })
    expect(fact(text, 'Bucket')).toMatchObject({ value: 'soil', hint: 'Node n-1' })
  })

  it('says a file is new only when the store said so', async () => {
    const missing = useApproval(ref(write()), async () => null)
    const failed = useApproval(ref(write()), async () => { throw new Error('away') })
    await settle()
    expect(fact(missing, 'Replaces')?.value).toBe('Nothing, the file is new')
    expect(fact(failed, 'Replaces')?.value).toBe('Not known')
  })

  it('opens no file of another group and reads nothing for a folder', async () => {
    const read = vi.fn(async () => null)
    api.lookup = async () => ({ hits: [{ bucket: 'soil', node_id: 'n-1', group_id: 'g-2' }] })
    const text = useApproval(ref(write()), read)
    useApproval(ref(write('c2', 'raw/')), read)
    await settle()
    expect(read).not.toHaveBeenCalled()
    expect(fact(text, 'Replaces')?.value).toBe('Not known')
  })

  it('names the dataset a call would delete, and leaves it unknown when it cannot be read', async () => {
    const text = useApproval(ref(request('c1', 'delete_dataset', { id: 'd' })), async () => null)
    expect(text.value?.about.name).toBeUndefined()
    await settle()
    expect(text.value?.about.name).toBe('Soil reads')
    expect(fact(text, 'Group')?.value).toBe('Plant genomics')
    api.document = async () => { throw new Error('gone') }
    const unknown = useApproval(ref(request('c1', 'delete_dataset', { id: 'd' })), async () => null)
    await settle()
    expect(fact(unknown, 'Stored now')?.value).toBe('Could not be read')
  })

  it('reads the dataset from the node and not from the copy this tab read before', async () => {
    const renamed = { '@graph': [crate['@graph'][0], { '@id': './', name: 'Soil reads of 2026' }] }
    api.crate = async (_id, options) => (options?.force ? renamed : crate)
    const text = useApproval(ref(request('c1', 'delete_dataset', { id: 'd' })), async () => null)
    await settle()
    expect(text.value?.about.name).toBe('Soil reads of 2026')
  })

  it('drops an answer that comes after the next call or another sign-in', async () => {
    let answer: (value: { text: string }) => void = () => {}
    const slow = () => new Promise<{ text: string }>((resolve) => (answer = resolve))
    const open = shallowRef<ApprovalRequest | null>(write())
    const text = useApproval(open, slow)
    await settle()
    const first = answer
    open.value = write('c2', 'b.txt')
    await settle()
    first({ text: 'of a.txt' })
    await settle()
    expect(text.value?.content?.before).toBeUndefined()
    sessionEpoch.value = 2
    answer({ text: 'of another account' })
    await settle()
    expect(text.value?.content?.before).toBeUndefined()
    open.value = null
    await settle()
    expect(text.value).toBeNull()
  })
})
