// Checks the simulated email and webhook settings through `handle`.
import { describe, expect, it } from 'vitest'
import { body, call, simulation, tokenOf } from '../datasets/testing'

describe('notification channels', () => {
  it('refuses email in a realm without a mail server', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const email = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!.email
    expect((await call(sim, '/system/notifications/email', { token })).status).toBe(404)
    expect((await call(sim, '/system/notifications/email', { method: 'PUT', token, body: JSON.stringify({ address: 'other@example.org', categories: ['share.upload'] }) })).status).toBe(400)
    expect((await call(sim, '/system/notifications/email', { method: 'PUT', token, body: JSON.stringify({ address: email, categories: ['share.upload'] }) })).status).toBe(409)
  })

  it('keeps a webhook and shows its secret once', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    expect((await call(sim, '/system/notifications/webhook', { method: 'PUT', token, body: JSON.stringify({ url: 'https://user:pw@hooks.example.org' }) })).status).toBe(400)
    const stored = await body(call(sim, '/system/notifications/webhook', { method: 'PUT', token, body: JSON.stringify({ url: 'https://hooks.example.org/aruna' }) }))
    expect(stored.secret).toMatch(/^[0-9a-f]{64}$/)
    const read = await body(call(sim, '/system/notifications/webhook', { token }))
    expect(read).toEqual({ subscription_id: stored.subscription_id, url: 'https://hooks.example.org/aruna', event: 'share.upload', created_at_ms: stored.created_at_ms })
    expect((await call(sim, '/system/notifications/webhook', { method: 'DELETE', token })).status).toBe(204)
    expect((await call(sim, '/system/notifications/webhook', { token })).status).toBe(404)
  })
})
