import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  request: vi.fn(),
  sessionEpoch: { value: 0 },
  userInfo: { value: null as { preferences: { favourite_metadata_ids: string[] } } | null },
}))
vi.mock('./state', () => ({
  request: state.request,
  saving: { value: false },
  userInfo: state.userInfo,
  sessionEpoch: state.sessionEpoch,
  assertCurrentSession: (epoch: number) => {
    if (epoch !== state.sessionEpoch.value) throw new DOMException('The API session changed.', 'AbortError')
  },
}))
vi.mock('./identity', () => ({ loadAuthenticated: vi.fn() }))

const { listUsers, searchAllUsers, toggleFavourite } = await import('./users')

const person = (id: string) => ({ user_id: id, display_name: id })

describe('the user directory', () => {
  beforeEach(() => state.request.mockReset())

  it('sends a search text as q next to the page cursor', async () => {
    state.request.mockResolvedValueOnce({ users: [], next_start_after: null })

    await listUsers({ limit: 25, startAfter: 'u2', query: 'bob@' })

    expect(state.request).toHaveBeenCalledWith('/access/users', { query: { limit: 25, start_after: 'u2', q: 'bob@' } })
  })
})

describe('the people search', () => {
  beforeEach(() => state.request.mockReset())

  it('follows start_after past the first page', async () => {
    state.request
      .mockResolvedValueOnce({ users: [person('u1'), person('u2')], next_start_after: 'u2' })
      .mockResolvedValueOnce({ users: [person('u3')], next_start_after: null })

    const found = await searchAllUsers('ad')

    expect(found.map((hit) => hit.user_id)).toEqual(['u1', 'u2', 'u3'])
    expect(state.request.mock.calls.map((call) => call[1].query.start_after)).toEqual([undefined, 'u2'])
  })

  it('stops once its caller moved on', async () => {
    state.request.mockResolvedValue({ users: [person('u1')], next_start_after: 'u1' })
    let open = true
    const found = searchAllUsers('ad', () => open)
    open = false
    expect((await found).length).toBe(0)
    expect(state.request).toHaveBeenCalledTimes(1)
  })
})

describe('favourite toggles', () => {
  beforeEach(() => {
    state.request.mockReset()
    state.sessionEpoch.value = 0
    state.userInfo.value = { preferences: { favourite_metadata_ids: [] } }
  })

  it('drops a toggle queued before the account changed', async () => {
    let release!: (value: unknown) => void
    state.request
      .mockResolvedValueOnce({ preferences: { favourite_metadata_ids: [] } })
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    const first = toggleFavourite('d1')
    const queued = toggleFavourite('d2')
    await vi.waitFor(() => expect(state.request).toHaveBeenCalledTimes(2))
    // Another account signs in while the first PATCH is still open.
    state.sessionEpoch.value = 1
    state.userInfo.value = { preferences: { favourite_metadata_ids: ['other'] } }
    release({ preferences: { favourite_metadata_ids: ['d1'] } })
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    expect(state.request).toHaveBeenCalledTimes(2)
    expect(state.userInfo.value?.preferences.favourite_metadata_ids).toEqual(['other'])
  })

  it('sends a queued toggle of the same session', async () => {
    let stored: string[] = []
    state.request.mockImplementation(async (_path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PATCH') {
        stored = JSON.parse(init.body!).set_attributes['ui.favourite_metadata_ids'].split(',')
      }
      return { preferences: { favourite_metadata_ids: stored } }
    })
    await Promise.all([toggleFavourite('d1'), toggleFavourite('d2')])
    expect(state.request.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(2)
    expect(state.userInfo.value?.preferences.favourite_metadata_ids).toEqual(['d1', 'd2'])
  })

  it('keeps a favourite added in another tab when toggling another dataset', async () => {
    state.request.mockImplementation(async (_path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PATCH') {
        const ids = JSON.parse(init.body!).set_attributes['ui.favourite_metadata_ids'].split(',')
        return { preferences: { favourite_metadata_ids: ids } }
      }
      return { preferences: { favourite_metadata_ids: ['X'] } }
    })
    await toggleFavourite('Y')
    const patch = state.request.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(patch?.[1]?.body)).toEqual({ set_attributes: { 'ui.favourite_metadata_ids': 'X,Y' } })
    expect(state.userInfo.value?.preferences.favourite_metadata_ids).toEqual(['X', 'Y'])
  })

  it('keeps a star that another tab has set when it is set here too', async () => {
    state.userInfo.value = { preferences: { favourite_metadata_ids: [] } }
    let stored = ['B']
    state.request.mockImplementation(async (_path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PATCH') stored = JSON.parse(init.body!).set_attributes?.['ui.favourite_metadata_ids'].split(',') ?? []
      return { preferences: { favourite_metadata_ids: stored } }
    })
    await Promise.all([toggleFavourite('A'), toggleFavourite('B')])
    expect(stored).toEqual(['B', 'A'])
  })
})
