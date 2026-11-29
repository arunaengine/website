import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sessionEpoch: { value: 1 } }))
const s3 = vi.hoisted(() => ({ referenceForNode: vi.fn(), listGroupBuckets: vi.fn() }))
const kinds = vi.hoisted(() => ({
  table: new Set<string>(),
  known: true,
  failure: null as string | null,
  reload: vi.fn(async () => {}),
}))
vi.mock('@/composables/aruna/state', async () => {
  const { ref: vueRef } = await import('vue')
  const epoch = vueRef(1)
  state.sessionEpoch = epoch
  return { sessionEpoch: epoch, nodeInfo: vueRef(null), nodeClientReady: vi.fn() }
})
vi.mock('@/composables/s3/session', () => ({ referenceForNode: s3.referenceForNode }))
vi.mock('@/composables/s3/buckets', () => ({ listGroupBuckets: s3.listGroupBuckets }))
vi.mock('@/composables/useTableBuckets', () => ({
  useTableBuckets: () => ({
    ensure: () => {},
    reload: kinds.reload,
    known: () => kinds.known,
    failure: () => kinds.failure,
    kindOf: (name: string) => (!kinds.known ? null : kinds.table.has(name) ? 'table' : 'ordinary'),
  }),
}))

const { useNodeBuckets } = await import('./useNodeBuckets')

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const listed = (...names: string[]) => names.map((name) => ({ name }))

function start(enabled = ref(true)) {
  const scope = effectScope()
  return { buckets: scope.run(() => useNodeBuckets(ref('g1'), ref('node-2'), enabled))!, scope }
}

describe('ordinary buckets of a node', () => {
  beforeEach(() => {
    s3.referenceForNode.mockReset().mockResolvedValue({ nodeId: 'node-2', groupId: 'g1', accessKeyId: 'k2' })
    s3.listGroupBuckets.mockReset()
    kinds.table = new Set()
    kinds.known = true
    kinds.failure = null
    kinds.reload.mockClear()
  })

  it('lists the group buckets of the node that holds the table, never a table bucket', async () => {
    s3.listGroupBuckets.mockResolvedValueOnce(listed('scratch', 'lake', 'raw'))
    kinds.table = new Set(['lake'])
    const { buckets, scope } = start()

    await vi.waitFor(() => expect(buckets.names.value).toEqual(['raw', 'scratch']))
    expect(s3.referenceForNode).toHaveBeenCalledWith('node-2', 'g1')
    expect(s3.listGroupBuckets).toHaveBeenCalledWith({ nodeId: 'node-2', groupId: 'g1', accessKeyId: 'k2' })
    scope.stop()
  })

  it('offers nothing while the node has not named its table buckets, and says why it failed', async () => {
    s3.listGroupBuckets.mockResolvedValue(listed('raw'))
    kinds.known = false
    const { buckets, scope } = start()
    await settle()

    expect(buckets.names.value).toBeNull()
    kinds.failure = 'node-2 did not answer'
    expect(buckets.error.value).toBe('The node did not name its table buckets: node-2 did not answer')
    scope.stop()
  })

  it('names a bucket again right before a request uses it', async () => {
    s3.listGroupBuckets.mockResolvedValueOnce(listed('raw', 'scratch'))
    const { buckets, scope } = start()
    await vi.waitFor(() => expect(buckets.names.value).toEqual(['raw', 'scratch']))

    s3.listGroupBuckets.mockResolvedValueOnce(listed('raw'))
    expect(await buckets.confirm('scratch')).toBe('scratch is no longer a bucket of the group on this node.')
    s3.listGroupBuckets.mockResolvedValueOnce(listed('raw'))
    kinds.table = new Set(['raw'])
    expect(await buckets.confirm('raw')).toBe('raw is not known as an ordinary bucket on this node.')
    kinds.table = new Set()
    s3.listGroupBuckets.mockResolvedValueOnce(listed('raw'))
    expect(await buckets.confirm('raw')).toBeNull()
    expect(kinds.reload).toHaveBeenCalledTimes(3)
    scope.stop()
  })

  it('lets a confirmation of another account neither pass nor change the list', async () => {
    s3.listGroupBuckets.mockResolvedValueOnce(listed('raw', 'scratch'))
    const { buckets, scope } = start()
    await vi.waitFor(() => expect(buckets.names.value).toEqual(['raw', 'scratch']))

    let answer: (value: unknown) => void = () => {}
    s3.listGroupBuckets.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const confirming = buckets.confirm('raw')
    state.sessionEpoch.value += 1
    s3.listGroupBuckets.mockResolvedValueOnce(listed('theirs'))
    await vi.waitFor(() => expect(buckets.names.value).toEqual(['theirs']))
    answer(listed('raw'))

    expect(await confirming).toBe('The session or the bucket changed meanwhile.')
    expect(buckets.names.value).toEqual(['theirs'])
    scope.stop()
  })

  it('lets no confirmation pass once its owner is disposed', async () => {
    s3.listGroupBuckets.mockResolvedValue(listed('raw'))
    const { buckets, scope } = start()
    await vi.waitFor(() => expect(buckets.names.value).toEqual(['raw']))

    const confirming = buckets.confirm('raw')
    scope.stop()

    expect(await confirming).toBe('The session or the bucket changed meanwhile.')
  })

  it('reads nothing while the dialog that needs it is closed', async () => {
    const { buckets, scope } = start(ref(false))
    await settle()

    expect(s3.listGroupBuckets).not.toHaveBeenCalled()
    expect(buckets.names.value).toBeNull()
    scope.stop()
  })
})
