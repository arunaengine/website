// Checks linked logins of other realms through `handle`: the seed, removal, access and a reset.
import { describe, expect, it } from 'vitest'
import { body, call, simulation, tokenOf } from '../datasets/testing'

describe('linked logins', () => {
  it('lists the seeded login and drops it until a reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const listed = await body(call(sim, '/federation/links', { token }))
    expect(listed.linked_logins).toHaveLength(1)
    expect(listed.linked_logins[0].endsWith(`@${sim.state.world.realmId}`)).toBe(false)
    expect((await body(call(sim, '/federation/links', { token: tokenOf(sim, 'Tom Becker') }))).linked_logins).toEqual([])
    const path = `/federation/links/${encodeURIComponent(listed.user_id)}/${encodeURIComponent(listed.linked_logins[0])}`
    expect((await call(sim, path, { token: tokenOf(sim, 'Tom Becker'), method: 'DELETE' })).status).toBe(403)
    expect((await body(call(sim, path, { token, method: 'DELETE' }))).linked_logins).toEqual([])
    expect((await call(sim, path, { token, method: 'DELETE' })).status).toBe(404)
    sim.state.reset()
    expect(await body(call(sim, '/federation/links', { token }))).toEqual(listed)
  })
})
