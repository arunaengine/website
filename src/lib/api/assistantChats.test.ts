import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './client'
import { chatGone, chatsConflicted, chatsUnsupported, deleteChat, listChats, putChat, putTurn, readTurns } from './assistantChats'

interface Sent {
  url: URL
  method: string
  body: unknown
  bearer: string | null
}

let sent: Sent[]
let reply: () => Response

beforeEach(() => {
  sent = []
  reply = () => new Response(JSON.stringify({ chats: [] }), { status: 200 })
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    sent.push({ url: new URL(String(input)), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined, bearer: headers.get('Authorization') })
    return reply()
  }))
})

afterEach(() => vi.unstubAllGlobals())

const client = { baseUrl: 'https://node.test/api/v1', token: 'T' }

describe('the assistant chat routes', () => {
  it('lists the chats of the caller with the bearer', async () => {
    reply = () => new Response(JSON.stringify({ chats: [{ id: 'c1', title: 'One', revision: 3 }] }), { status: 200 })
    const listed = await listChats(client)
    expect(listed.chats.map((chat) => chat.id)).toEqual(['c1'])
    expect(sent[0].url.href).toBe('https://node.test/api/v1/access/users/me/assistant/chats')
    expect(sent[0].bearer).toBe('Bearer T')
  })

  it('writes a head with the revision it holds, under an encoded id', async () => {
    reply = () => new Response(JSON.stringify({ id: 'a/b', revision: 4 }), { status: 200 })
    await putChat('a/b', { title: 'Two', subject: 'dataset', revision: 3 }, client)
    expect(sent[0].method).toBe('PUT')
    expect(sent[0].url.pathname).toBe('/api/v1/access/users/me/assistant/chats/a%2Fb')
    expect(sent[0].body).toEqual({ title: 'Two', subject: 'dataset', revision: 3 })
  })

  it('reads every live turn, or the turns after a seq', async () => {
    reply = () => new Response(JSON.stringify({ turns: [] }), { status: 200 })
    await readTurns('c1', undefined, client)
    await readTurns('c1', 7, client)
    expect(sent[0].url.pathname).toBe('/api/v1/access/users/me/assistant/chats/c1/turns')
    expect(sent[0].url.searchParams.has('after')).toBe(false)
    expect(sent[1].url.searchParams.get('after')).toBe('7')
  })

  it('writes a turn at its seq and deletes a chat', async () => {
    reply = () => new Response(JSON.stringify({ id: 'c1', next_seq: 3 }), { status: 200 })
    await putTurn('c1', 2, { payload: '{"t":1}', revision: 5 }, client)
    reply = () => new Response(null, { status: 204 })
    await deleteChat('c1', client)
    expect(sent.map((entry) => `${entry.method} ${entry.url.pathname}`)).toEqual([
      'PUT /api/v1/access/users/me/assistant/chats/c1/turns/2',
      'DELETE /api/v1/access/users/me/assistant/chats/c1',
    ])
    expect(sent[0].body).toEqual({ payload: '{"t":1}', revision: 5 })
  })
})

describe('the answers that keep chats local or ask for a reread', () => {
  it.each([
    [404, true, false, false],
    [405, true, false, false],
    [409, false, true, false],
    [410, false, false, true],
    [500, false, false, false],
  ])('%i reads as unsupported %s, conflicted %s, gone %s', (status, unsupported, conflicted, gone) => {
    const error = new ApiError(status, 'refused')
    expect(chatsUnsupported(error)).toBe(unsupported)
    expect(chatsConflicted(error)).toBe(conflicted)
    expect(chatGone(error)).toBe(gone)
  })

  it('never reads a network failure as one of them', () => {
    const error = new TypeError('Failed to fetch')
    expect([chatsUnsupported(error), chatsConflicted(error), chatGone(error)]).toEqual([false, false, false])
  })
})
