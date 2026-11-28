// Checks the assistant area through `handle`: providers, the central setup, chats and refusals.
import { describe, expect, it } from 'vitest'
import { body, call, simulation, tokenOf } from '../datasets/testing'

const json = (value: unknown) => JSON.stringify(value)

describe('providers', () => {
  it('starts without any', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    expect(await body(call(sim, '/system/assistant/providers', { token }))).toEqual({ providers: [] })
    expect(await body(call(sim, '/system/assistant/central', { token }))).toMatchObject({ label: 'Example assistant (scripted)' })
    expect((await call(sim, '/system/assistant/providers')).status).toBe(401)
  })

  it('keeps a provider per person and node', async () => {
    const sim = simulation()
    const lena = tokenOf(sim, 'Lena Fischer')
    const created = await call(sim, '/system/assistant/providers', { token: lena, method: 'POST', body: json({ kind: 'openai', label: 'Team key', api_key: 'example-not-a-key', models: [{ id: 'gpt-5' }], default_model: 'gpt-5' }) })
    expect(created.status).toBe(201)
    const provider = await created.json()
    expect(provider).toMatchObject({ kind: 'openai', base_url: 'https://api.openai.com', status: 'ready', models: [{ id: 'gpt-5', static: false, reasoning_efforts: ['low', 'medium', 'high'] }] })
    expect(json(provider)).not.toContain('example-not-a-key')
    const listed = await body(call(sim, '/system/assistant/providers', { token: lena }))
    expect(listed.providers).toEqual([provider])
    const other = await body(call(sim, '/system/assistant/providers', { token: tokenOf(sim, 'Tom Becker') }))
    expect(other.providers).toEqual([])
    const elsewhere = await sim.handle(new Request('http://127.0.0.1:5173/__sim/nodes/n2/api/v1/system/assistant/providers', { headers: { Authorization: `Bearer ${lena}` } }))
    expect((await elsewhere.json()).providers).toEqual([])
    sim.state.reset()
    expect((await body(call(sim, '/system/assistant/providers', { token: lena }))).providers).toEqual([])
  })

  it('answers as an unreachable upstream', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const provider = await body(call(sim, '/system/assistant/providers', { token, method: 'POST', body: json({ kind: 'anthropic', label: 'Claude' }) }))
    const path = `/system/assistant/providers/${provider.provider_id}`
    expect(await body(call(sim, `${path}/test`, { token, method: 'POST' }))).toEqual({ ok: false, message: 'Provider connection failed' })
    expect((await call(sim, `${path}/models`, { token })).status).toBe(502)
    expect((await call(sim, `${path}/proxy/v1/messages`, { token, method: 'POST', body: '{}' })).status).toBe(502)
    expect((await call(sim, '/system/assistant/providers/chatgpt/login', { token, method: 'POST', body: '{}' })).status).toBe(502)
    expect((await call(sim, `${path}/models`, { token: tokenOf(sim, 'Tom Becker') })).status).toBe(404)
  })

  it('refuses what the node refuses', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const send = (request: unknown) => call(sim, '/system/assistant/providers', { token, method: 'POST', body: json(request) })
    expect((await send({ kind: 'chatgpt', label: 'x' })).status).toBe(400)
    expect((await send({ kind: 'openai_compatible', label: 'x' })).status).toBe(400)
    expect((await send({ kind: 'openai_compatible', label: 'x', base_url: 'http://llm.example.org' })).status).toBe(400)
    expect((await send({ kind: 'openai_compatible', label: 'x', base_url: 'https://127.0.0.1' })).status).toBe(400)
    expect((await send({ kind: 'openai', label: 'x', headers: { Authorization: 'x' } })).status).toBe(400)
    expect((await send({ kind: 'openai_compatible', label: 'x', base_url: 'https://llm.example.org/' })).status).toBe(201)
  })
})

describe('central setup', () => {
  const setup = { kind: 'openai_compatible', label: 'Realm assistant', api_key: 'example-not-a-key', base_url: 'https://llm.example.org', models: [{ id: 'model-a' }], default_model: 'model-a', daily_limit: 50 }

  it('is set by a realm admin and read by members', async () => {
    const sim = simulation()
    const admin = tokenOf(sim, 'Maria Keller')
    const member = tokenOf(sim, 'Lena Fischer')
    expect((await call(sim, '/system/assistant/central', { token: member, method: 'PUT', body: json(setup) })).status).toBe(403)
    const stored = await body(call(sim, '/system/assistant/central', { token: admin, method: 'PUT', body: json(setup) }))
    expect(stored.admin).toMatchObject({ base_url: 'https://llm.example.org', user_header: 'x-user-id', session_header: 'x-session-id' })
    expect(json(stored)).not.toContain('example-not-a-key')
    const seen = await body(call(sim, '/system/assistant/central', { token: member }))
    expect(seen).toMatchObject({ label: 'Realm assistant', daily_limit: 50, used_today: 0 })
    expect(seen.admin).toBeUndefined()
    expect(await body(call(sim, '/system/assistant/providers/central/models', { token: member }))).toEqual({ models: [{ id: 'model-a', display_name: null, static: false }] })
    expect(await body(call(sim, '/system/assistant/central/test', { token: admin, method: 'POST' }))).toMatchObject({ ok: false })
    expect((await call(sim, '/system/assistant/central', { token: member, method: 'DELETE' })).status).toBe(403)
    expect((await call(sim, '/system/assistant/central', { token: admin, method: 'DELETE' })).status).toBe(204)
    expect((await call(sim, '/system/assistant/central', { token: member })).status).toBe(404)
  })

  it('needs the default among the models', async () => {
    const sim = simulation()
    const response = await call(sim, '/system/assistant/central', { token: tokenOf(sim, 'Maria Keller'), method: 'PUT', body: json({ ...setup, default_model: 'model-b' }) })
    expect(response.status).toBe(400)
  })
})

describe('chats', () => {
  it('keeps heads and turns', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const head = await body(call(sim, '/access/users/me/assistant/chats/chat-1', { token, method: 'PUT', body: json({ title: ' First chat ' }) }))
    expect(head).toMatchObject({ id: 'chat-1', title: 'First chat', first_seq: 0, next_seq: 0, revision: 1, bytes: 0 })
    const turn = (seq: number, payload: string, revision?: number) => call(sim, `/access/users/me/assistant/chats/chat-1/turns/${seq}`, { token, method: 'PUT', body: json({ payload, revision }) })
    const after = await body(turn(0, 'one', 1))
    expect(after).toMatchObject({ next_seq: 1, revision: 2, bytes: 3 })
    expect((await turn(0, 'one again', 2)).status).toBe(200)
    expect((await turn(5, 'skip')).status).toBe(409)
    expect((await turn(1, 'stale', 1)).status).toBe(409)
    await turn(1, 'two')
    expect(await body(call(sim, '/access/users/me/assistant/chats/chat-1/turns?after=0', { token }))).toMatchObject({ turns: [{ seq: 1, payload: 'two' }] })
    const listed = await body(call(sim, '/access/users/me/assistant/chats', { token }))
    expect(listed.chats.map((chat: { id: string }) => chat.id)).toEqual(['chat-1'])
    expect((await body(call(sim, '/access/users/me/assistant/chats', { token: tokenOf(sim, 'Tom Becker') }))).chats).toEqual([])
  })

  it('refuses a stale head and a deleted chat', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const path = '/access/users/me/assistant/chats/chat-2'
    await call(sim, path, { token, method: 'PUT', body: json({ title: 'Chat' }) })
    await call(sim, path, { token, method: 'PUT', body: json({ title: 'Renamed', revision: 1 }) })
    expect((await call(sim, path, { token, method: 'PUT', body: json({ title: 'Old view', revision: 1 }) })).status).toBe(409)
    expect((await call(sim, path, { token, method: 'DELETE' })).status).toBe(204)
    expect((await call(sim, `${path}/turns`, { token })).status).toBe(410)
    expect((await call(sim, path, { token, method: 'PUT', body: json({ title: 'Again' }) })).status).toBe(410)
    expect((await call(sim, '/access/users/me/assistant/chats/bad.id', { token, method: 'PUT', body: json({ title: 'x' }) })).status).toBe(400)
    expect((await call(sim, '/access/users/me/assistant/chats/none/turns', { token })).status).toBe(404)
  })

  it('keeps the newest turns', async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const path = '/access/users/me/assistant/chats/long'
    await call(sim, path, { token, method: 'PUT', body: json({ title: 'Long' }) })
    let head = { next_seq: 0, first_seq: 0 }
    for (let seq = 0; seq < 125; seq++) head = await body(call(sim, `${path}/turns/${seq}`, { token, method: 'PUT', body: json({ payload: `turn ${seq}` }) }))
    expect(head).toMatchObject({ first_seq: 5, next_seq: 125 })
    expect((await body(call(sim, `${path}/turns`, { token }))).turns[0].seq).toBe(5)
  })
})
