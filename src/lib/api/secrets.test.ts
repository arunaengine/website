import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createGroupSecret,
  createUserSecret,
  deleteNodeSecret,
  deleteUserSecret,
  getRealmSecret,
  listGroupSecrets,
  listNodeSecrets,
  listRealmSecrets,
  listUserSecrets,
  readUserSecretValue,
  replaceGroupSecret,
  rotateRealmSecret,
  rotateUserSecret,
  type SecretView,
} from './secrets'
import { listGroupSecrets as pluginGroupSecrets } from './plugins'

const CLIENT = { baseUrl: 'https://api.test/api/v1', token: 'bearer-1' }

interface Call {
  url: string
  method: string
  body: unknown
  ifMatch: string | null
}

function secret(name: string): SecretView {
  return {
    name, kind: 'bearer', description: '', settings: {}, fields: ['token'], uses: [], readable: false, revision: `rev-${name}`,
    created_by: 'u1', created_at_ms: 1, updated_by: 'u1', updated_at_ms: 2,
  }
}

function stubFetch(answers: unknown[], status = 200) {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    const headers = new Headers(init.headers)
    calls.push({
      url: String(input),
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      ifMatch: headers.get('If-Match'),
    })
    if (status === 204) return new Response(null, { status })
    return new Response(JSON.stringify(answers[calls.length - 1] ?? {}), { status })
  }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('secret store client', () => {
  it('reads every page of a scope by cursor', async () => {
    const calls = stubFetch([{ secrets: [secret('a')], next_cursor: 'a' }, { secrets: [secret('b')] }])

    const found = await listUserSecrets(CLIENT)

    expect(found.map((entry) => entry.name)).toEqual(['a', 'b'])
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.test/api/v1/access/users/me/secrets?limit=200',
      'https://api.test/api/v1/access/users/me/secrets?cursor=a&limit=200',
    ])
  })

  it('uses the route of each scope', async () => {
    const calls = stubFetch([{ secrets: [] }, { secrets: [] }, { secrets: [] }, secret('x')])

    await listGroupSecrets('g 1', CLIENT)
    await listRealmSecrets(CLIENT)
    await listNodeSecrets(CLIENT)
    await getRealmSecret('x', CLIENT)

    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/api/v1/data/groups/g%201/secrets',
      '/api/v1/system/realm/secrets',
      '/api/v1/system/node/secrets',
      '/api/v1/system/realm/secrets/x',
    ])
  })

  it('creates with the fields and the readable flag, and never asks for If-Match on create', async () => {
    const calls = stubFetch([secret('orcid-token'), secret('db')])

    await createUserSecret({ name: 'orcid-token', kind: 'bearer', fields: { token: 'T' }, readable: true }, CLIENT)
    await createGroupSecret('g1', { name: 'db', kind: 'basic', fields: { username: 'u', password: 'p' } }, CLIENT)

    expect(calls[0]).toEqual({
      url: 'https://api.test/api/v1/access/users/me/secrets',
      method: 'POST',
      body: { name: 'orcid-token', kind: 'bearer', fields: { token: 'T' }, readable: true },
      ifMatch: null,
    })
    expect(calls[1].url).toBe('https://api.test/api/v1/data/groups/g1/secrets')
    expect(calls[1].body).toEqual({ name: 'db', kind: 'basic', fields: { username: 'u', password: 'p' } })
  })

  it('passes the revision as If-Match on replace, rotate and delete', async () => {
    const calls = stubFetch([secret('db'), secret('t'), secret('r')])

    await replaceGroupSecret('g1', 'db', { description: 'Lab DB', settings: {}, uses: [{ delivery: 'value' }] }, 'R1', CLIENT)
    await rotateUserSecret('t', { fields: { token: 'new' } }, 'R2', CLIENT)
    await rotateRealmSecret('r', { fields: { key: 'k' } }, 'R3', CLIENT)

    expect(calls.map((call) => [call.method, new URL(call.url).pathname, call.ifMatch])).toEqual([
      ['PUT', '/api/v1/data/groups/g1/secrets/db', '"R1"'],
      ['POST', '/api/v1/access/users/me/secrets/t/rotate', '"R2"'],
      ['POST', '/api/v1/system/realm/secrets/r/rotate', '"R3"'],
    ])
    expect(calls[0].body).toEqual({ description: 'Lab DB', settings: {}, uses: [{ delivery: 'value' }] })
  })

  it('deletes with the revision and takes the empty answer', async () => {
    const calls = stubFetch([], 204)

    await expect(deleteUserSecret('t', 'R9', CLIENT)).resolves.toBeUndefined()
    await deleteNodeSecret('n', undefined, CLIENT)

    expect(calls[0]).toMatchObject({ method: 'DELETE', ifMatch: '"R9"' })
    expect(new URL(calls[1].url).pathname).toBe('/api/v1/system/node/secrets/n')
    expect(calls[1].ifMatch).toBeNull()
  })

  it('reads back the value of a readable user secret', async () => {
    const calls = stubFetch([{ fields: { token: 'T' }, revision: 'R1' }])

    expect(await readUserSecretValue('orcid-token', CLIENT)).toEqual({ fields: { token: 'T' }, revision: 'R1' })
    expect(calls[0].url).toBe('https://api.test/api/v1/access/users/me/secrets/orcid-token/value')
  })

  it('keeps the plugin import of the group secret list', () => {
    expect(pluginGroupSecrets).toBe(listGroupSecrets)
  })
})
