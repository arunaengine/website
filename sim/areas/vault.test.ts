// Checks the vault area through `handle`: heads from revisions, delete, published keys and refusals.
import { describe, expect, it } from 'vitest'
import { body, call, simulation, tokenOf } from '../datasets/testing'

const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, index) => index)))

describe('vault', () => {
  it('starts empty and keeps saves as heads', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    expect(await body(call(sim, '/access/users/me/vault', { token }))).toEqual({ heads: [] })
    const first = await body(call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify({ payload: 'sealed-1', predecessors: [] }) }))
    expect(first.heads).toHaveLength(1)
    const revision = first.heads[0].revision
    // Two saves from the same state leave two heads; one naming both replaces them.
    await call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify({ payload: 'sealed-2', predecessors: [revision] }) })
    const split = await body(call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify({ payload: 'sealed-3', predecessors: [revision] }) }))
    expect(split.heads.map((head: { payload: string }) => head.payload)).toEqual(['sealed-2', 'sealed-3'])
    const merged = await body(call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify({ payload: 'sealed-4', predecessors: split.heads.map((head: { revision: string }) => head.revision) }) }))
    expect(merged.heads).toMatchObject([{ payload: 'sealed-4' }])
    expect((await body(call(sim, '/access/users/me/vault', { token: tokenOf(sim, 'Tom Becker') }))).heads).toEqual([])
    expect((await call(sim, '/access/users/me/vault', { token, method: 'DELETE' })).status).toBe(204)
    expect(await body(call(sim, '/access/users/me/vault', { token }))).toEqual({ heads: [] })
  })

  it('refuses a bad save', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const save = (request: unknown) => call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify(request) })
    expect((await save({ payload: 'x'.repeat(64 * 1024 + 1) })).status).toBe(413)
    expect((await save({ payload: 'x', predecessors: ['not-a-revision'] })).status).toBe(400)
    expect((await call(sim, '/access/users/me/vault')).status).toBe(401)
  })

  it('is undone by a reset', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    await call(sim, '/access/users/me/vault', { token, method: 'PUT', body: JSON.stringify({ payload: 'sealed', predecessors: [] }) })
    sim.state.reset()
    expect(await body(call(sim, '/access/users/me/vault', { token }))).toEqual({ heads: [] })
  })
})

describe('keys', () => {
  it('publishes and lists newest first', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const lena = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!
    const first = await call(sim, '/access/users/me/keys', { token, method: 'POST', body: JSON.stringify({ key_id: 'key-1', public_key: KEY, has_recovery: false }) })
    expect(first.status).toBe(201)
    const record = await first.json()
    expect(record.fingerprint).toBe('630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd')
    await call(sim, '/access/users/me/keys', { token, method: 'POST', body: JSON.stringify({ key_id: 'key-2', public_key: KEY, has_recovery: true }) })
    const listed = await body(call(sim, `/access/users/${encodeURIComponent(lena.id)}/keys`, { token: tokenOf(sim, 'Tom Becker') }))
    expect(listed.keys.map((key: { key_id: string }) => key.key_id)).toEqual(['key-2', 'key-1'])
  })

  it('refuses a bad key', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const publish = (request: unknown) => call(sim, '/access/users/me/keys', { token, method: 'POST', body: JSON.stringify(request) })
    expect((await publish({ key_id: '', public_key: KEY, has_recovery: false })).status).toBe(400)
    expect((await publish({ key_id: 'k', public_key: btoa('short'), has_recovery: false })).status).toBe(400)
    expect((await call(sim, '/access/users/not-a-user/keys', { token })).status).toBe(400)
  })
})
