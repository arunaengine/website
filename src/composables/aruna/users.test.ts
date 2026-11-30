import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('./state', () => ({ request: state.request, saving: { value: false }, userInfo: { value: null } }))
vi.mock('./identity', () => ({ loadAuthenticated: vi.fn() }))

const { searchAllUsers } = await import('./users')

const person = (id: string) => ({ user_id: id, display_name: id })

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
