import { describe, expect, it, vi } from 'vitest'

const request = vi.fn()
vi.mock('./state', () => ({ request }))

const { listStagingReferences } = await import('./staging')

const entry = (key: string) => ({ key, size: 10, referenced: true })

describe('listStagingReferences', () => {
  it('calls the whole listing a lower bound once any page may miss files', async () => {
    request
      .mockResolvedValueOnce({ entries: [entry('a')], next_cursor: 'page-2', complete: true })
      .mockResolvedValueOnce({ entries: [entry('b')], complete: false })

    const listed = await listStagingReferences('reef', undefined, undefined, 'node-2')

    expect(listed).toEqual({ entries: [entry('a'), entry('b')], complete: false })
    expect(request).toHaveBeenLastCalledWith('/data/staging/references', { signal: undefined, query: { bucket: 'reef', prefix: undefined, limit: 500, cursor: 'page-2' } }, 'node-2')
  })

  it('takes a listing as complete when every page says so or an older node says nothing', async () => {
    request.mockResolvedValueOnce({ entries: [entry('a')], next_cursor: 'page-2', complete: true }).mockResolvedValueOnce({ entries: [entry('b')] })

    expect((await listStagingReferences('reef')).complete).toBe(true)
  })
})
