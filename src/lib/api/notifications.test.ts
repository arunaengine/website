import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteEmailOptIn, deleteRealmEmail, deleteWebhook, getEmailOptIn, getRealmEmail, getWebhook, setEmailOptIn, setRealmEmail, setWebhook } from './notifications'

let sent: Array<{ method: string; path: string; body: unknown }>

beforeEach(() => {
  sent = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init?: RequestInit) => {
    const url = new URL(String(input))
    sent.push({ method: init?.method ?? 'GET', path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('{}', { status: 200 })
  }))
})

afterEach(() => vi.unstubAllGlobals())

const client = { baseUrl: 'https://node.test/api/v1', token: 'T' }

describe('the notification channel routes', () => {
  it('read, set and remove the email opt-in, the webhook and the realm email profile', async () => {
    await getEmailOptIn(client)
    await setEmailOptIn({ address: 'ada@example.org', categories: ['share.upload'] }, client)
    await deleteEmailOptIn(client)
    await getWebhook(client)
    await setWebhook('https://hooks.example.org/aruna', client)
    await deleteWebhook(client)
    await getRealmEmail(client)
    await setRealmEmail({ host: 'smtp.example.org', port: null, tls: 'tls', username: null, from: 'a@example.org' }, client)
    await deleteRealmEmail(client)

    expect(sent.map((entry) => `${entry.method} ${entry.path}`)).toEqual([
      'GET /api/v1/system/notifications/email',
      'PUT /api/v1/system/notifications/email',
      'DELETE /api/v1/system/notifications/email',
      'GET /api/v1/system/notifications/webhook',
      'PUT /api/v1/system/notifications/webhook',
      'DELETE /api/v1/system/notifications/webhook',
      'GET /api/v1/system/realm/email',
      'PUT /api/v1/system/realm/email',
      'DELETE /api/v1/system/realm/email',
    ])
    expect(sent[1].body).toEqual({ address: 'ada@example.org', categories: ['share.upload'] })
    expect(sent[4].body).toEqual({ url: 'https://hooks.example.org/aruna' })
    // No password field means the node keeps the stored one.
    expect(sent[7].body).toEqual({ host: 'smtp.example.org', port: null, tls: 'tls', username: null, from: 'a@example.org' })
  })
})
