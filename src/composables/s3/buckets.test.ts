import { beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())
const client = vi.hoisted(() => vi.fn(() => ({ send })))
vi.mock('./client', () => ({ client }))

const { listBuckets, listGroupBuckets } = await import('./buckets')

const reference = { nodeId: 'node-2', groupId: 'g1', accessKeyId: 'k2' }
const tokens = () => send.mock.calls.map((call) => (call[0] as { input: { ContinuationToken?: string } }).input.ContinuationToken)

describe('group buckets of a node', () => {
  beforeEach(() => {
    send.mockReset()
    client.mockClear()
  })

  it('reads every page through the session of that node and group', async () => {
    send
      .mockResolvedValueOnce({ Buckets: [{ Name: 'raw' }, {}], ContinuationToken: 't2' })
      .mockResolvedValueOnce({ Buckets: [{ Name: 'scratch' }] })

    expect((await listGroupBuckets(reference)).map((entry) => entry.name)).toEqual(['raw', 'scratch'])
    expect(client).toHaveBeenCalledWith('node-2', reference)
    expect(tokens()).toEqual([undefined, 't2'])
  })

  it('ends with an error when the node hands back the same page token', async () => {
    send.mockResolvedValueOnce({ Buckets: [], ContinuationToken: 't1' }).mockResolvedValueOnce({ Buckets: [], ContinuationToken: 't1' })

    await expect(listGroupBuckets(reference)).rejects.toThrow('The node answered the same page of buckets twice.')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('reads every page of the active session too', async () => {
    send
      .mockResolvedValueOnce({ Buckets: [{ Name: 'raw' }], ContinuationToken: 't2' })
      .mockResolvedValueOnce({ Buckets: [{ Name: 'tables' }] })

    expect((await listBuckets()).map((entry) => entry.name)).toEqual(['raw', 'tables'])
    expect(tokens()).toEqual([undefined, 't2'])
  })
})
