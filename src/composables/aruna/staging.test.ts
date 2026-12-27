import { describe, expect, it, vi } from 'vitest'

const request = vi.fn()
vi.mock('./state', () => ({ request }))

const { listStagingJobs, listStagingReferences } = await import('./staging')

const entry = (key: string) => ({ key, size: 10, referenced: true })

describe('listStagingJobs', () => {
  it('asks the node for the jobs of one bucket', async () => {
    request.mockResolvedValueOnce({ jobs: [] })
    await listStagingJobs('page-2', 50, 'node-2', 'reef')
    expect(request).toHaveBeenLastCalledWith('/data/staging/jobs', { query: { limit: 50, cursor: 'page-2', bucket: 'reef' } }, 'node-2')
  })
})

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
