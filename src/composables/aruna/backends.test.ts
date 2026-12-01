import { beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.fn()
vi.mock('./state', async () => ({ request, saving: (await import('vue')).ref(false) }))

const { listGroupBackends } = await import('./backends')

const backend = (id: string) => ({ backend_id: id, group_id: 'g1', kind: 's3', name: id, public_config: {} })

beforeEach(() => {
  request.mockReset()
})

describe('group storage backends of a node', () => {
  it('reads every page, past an empty filtered page, from the asked node', async () => {
    request
      .mockResolvedValueOnce({ backends: [backend('b1')], next_cursor: 'c1' })
      .mockResolvedValueOnce({ backends: [], next_cursor: 'c2' })
      .mockResolvedValueOnce({ backends: [backend('b2')] })

    const answer = await listGroupBackends('g1', 'n2')

    expect(answer.backends.map((entry) => entry.backend_id)).toEqual(['b1', 'b2'])
    expect(request.mock.calls.map((call) => [call[1].query.cursor, call[2]])).toEqual([[undefined, 'n2'], ['c1', 'n2'], ['c2', 'n2']])
  })

  it('fails instead of looping when the node repeats a cursor', async () => {
    request
      .mockResolvedValueOnce({ backends: [backend('b1')], next_cursor: 'c1' })
      .mockResolvedValueOnce({ backends: [], next_cursor: 'c1' })

    await expect(listGroupBackends('g1')).rejects.toThrow('The node repeated a page of the storage list.')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('fails the whole list when a later page fails', async () => {
    request.mockResolvedValueOnce({ backends: [backend('b1')], next_cursor: 'c1' }).mockRejectedValueOnce(new Error('node down'))

    await expect(listGroupBackends('g1')).rejects.toThrow('node down')
  })
})
