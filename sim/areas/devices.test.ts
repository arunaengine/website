// Checks that a server node answers the device routes 404, as only a user node serves them.
import { describe, expect, it } from 'vitest'
import { call, simulation, tokenOf } from '../datasets/testing'

describe('device routes', () => {
  it('answer 404 on a server node', async () => {
    const sim = simulation()
    expect((await call(sim, '/device/sync/status', { token: tokenOf(sim, 'Lena Fischer') })).status).toBe(404)
    expect((await call(sim, '/device/folders')).status).toBe(404)
  })
})
