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

  it('keeps, reads and removes an opt-in once the realm sends email', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const token = tokenOf(sim, 'Lena Fischer')
    const email = sim.state.world.people.find((person) => person.name === 'Lena Fischer')!.email
    const profile = JSON.stringify({ host: 'smtp.example.org', port: 587, tls: 'starttls', from: 'Aruna <aruna@example.org>' })
    expect((await call(sim, '/system/realm/email', { method: 'PUT', token: admin, body: profile })).status).toBe(200)

    const stored = await body(call(sim, '/system/notifications/email', { method: 'PUT', token, body: JSON.stringify({ address: email, categories: ['share.upload', 'group.membership', 'share.upload'] }) }))
    expect(stored).toEqual({ categories: ['group.membership', 'share.upload'], created_at_ms: expect.any(Number) })
    expect(await body(call(sim, '/system/notifications/email', { token }))).toEqual(stored)
    expect((await call(sim, '/system/notifications/email', { token: admin })).status).toBe(404)

    // Removing the profile keeps the opt-in, as on the node.
    expect((await call(sim, '/system/realm/email', { method: 'DELETE', token: admin })).status).toBe(204)
    expect(await body(call(sim, '/system/notifications/email', { token }))).toEqual(stored)

    expect((await call(sim, '/system/notifications/email', { method: 'DELETE', token })).status).toBe(204)
    expect((await call(sim, '/system/notifications/email', { token })).status).toBe(404)
    expect((await call(sim, '/system/notifications/email', { method: 'DELETE', token })).status).toBe(204)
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
