import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appletRefusal,
  approveVersion,
  changeApplet,
  commitSource,
  deleteDraft,
  listApplets,
  listDomains,
  removeDomain,
  requestApproval,
  setGuests,
  takeDown,
} from './applets'

const node = { baseUrl: 'https://node-1.test/api/v1', token: 'one' }

interface Call {
  url: URL
  method: string
  body: unknown
}

function stubFetch(answer: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init?: RequestInit) => {
    const call = { url: new URL(String(input)), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    return answer(call)
  }))
  return calls
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

async function refusalOf(answer: Response) {
  stubFetch(() => answer)
  try {
    await changeApplet('a1', 'pause', 3, node)
  } catch (error) {
    return appletRefusal(error)
  }
  throw new Error('the call did not fail')
}

afterEach(() => vi.unstubAllGlobals())

describe('applet refusals', () => {
  it('tells apart each refusal a screen words differently', async () => {
    const conflict = (text: string) => refusalOf(json({ error: text, code: 'Conflict' }, 409))
    expect((await refusalOf(json({ error: 'Not found' }, 404)))?.kind).toBe('not_found')
    expect((await refusalOf(json({ error: 'Forbidden' }, 403)))?.kind).toBe('forbidden')
    expect((await conflict('the applet changed meanwhile; read it again'))?.kind).toBe('stale')
    expect((await conflict('the applet is taken down'))?.kind).toBe('taken_down')
    expect((await conflict('the host reads.apps.example.org is taken'))?.kind).toBe('taken')
    expect((await conflict('reads.lab.example.org is already added'))?.kind).toBe('taken')
    expect((await conflict('the applet keeps at most 6 drafts; keep or delete one first'))?.kind).toBe('no_room')
    expect((await conflict('the build still runs'))?.kind).toBe('busy')
    expect((await conflict('this node does not allow guest submissions'))?.kind).toBe('node_refuses')
    expect((await conflict('automation `01K` is not approved for outside input; approve scope.allow_outside_input first'))?.kind).toBe('outside_input')
    expect((await conflict('the applet is not live'))?.kind).toBe('conflict')
    expect((await refusalOf(json({ error: 'Main moved' }, 412)))?.kind).toBe('source_moved')
    expect((await refusalOf(json({ error: 'this applet was taken down', code: 'applet_gone' }, 410)))?.kind).toBe('gone')
    expect((await refusalOf(json({ error: 'this applet is paused', code: 'applet_paused' }, 503)))?.kind).toBe('paused')
    expect((await refusalOf(json({ error: 'this node hosts no applets' }, 503)))?.kind).toBe('unavailable')
    expect((await refusalOf(json({ error: 'not a valid host name' }, 400)))?.kind).toBe('invalid')
    expect(appletRefusal(new Error('offline'))).toBeNull()
  })

  it('names the feature that is off, also from the sign-in refusal that carries only a code', async () => {
    expect(await refusalOf(json({ error: 'feature_disabled', feature: 'automations', scope: 'dependency', message: 'off' }, 403)))
      .toMatchObject({ kind: 'feature_off', feature: 'automations', scope: 'dependency' })
    expect(await refusalOf(json({ error: 'applets are disabled for this group or node', code: 'feature_disabled' }, 403)))
      .toMatchObject({ kind: 'feature_off', feature: 'applets', scope: null })
  })

  it('names the host node of a change sent elsewhere', async () => {
    expect(await refusalOf(json({ error: 'the applet is hosted on node 12D3KooWabc; send changes there', code: 'Conflict' }, 409)))
      .toMatchObject({ kind: 'elsewhere', node: '12D3KooWabc' })
  })

  it('keeps the wait a limit asked for', async () => {
    expect(await refusalOf(json({ error: 'the visitor used up the hourly cap', code: 'applet_limited' }, 429, { 'Retry-After': '120' })))
      .toMatchObject({ kind: 'limited', retryAfter: 120 })
  })
})

describe('applet requests', () => {
  it('sends each change once, with the revision only when the caller read one', async () => {
    const calls = stubFetch(() => json({ applet_id: 'a1' }))
    await requestApproval('a1', { version: 2, access: 'public', grants: { read: ['/r/g/g1/data/n1/b/**'] } }, 5, node)
    await approveVersion('a1', 2, null, node)
    await changeApplet('a1', 'reject', 6, node)
    await takeDown('a1', null, 7, node)
    await takeDown('a1', 3, null, node)
    await setGuests('a1', null, 8, node)
    expect(calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      'POST /api/v1/applets/a1/request-approval',
      'POST /api/v1/applets/a1/approve',
      'POST /api/v1/applets/a1/reject',
      'POST /api/v1/applets/a1/takedown',
      'POST /api/v1/applets/a1/takedown',
      'PUT /api/v1/applets/a1/guests',
    ])
    expect(calls.map((call) => call.body)).toEqual([
      { version: 2, access: 'public', grants: { read: ['/r/g/g1/data/n1/b/**'] }, expected_revision: 5 },
      { version: 2 },
      { expected_revision: 6 },
      { expected_revision: 7 },
      { version: 3 },
      { guests: null, expected_revision: 8 },
    ])
  })

  it('never sends a refused change again', async () => {
    const calls = stubFetch(() => json({ error: 'Too many requests' }, 429, { 'Retry-After': '1' }))
    await expect(commitSource('a1', { base: 'abc', message: 'Edit', files: {} }, node)).rejects.toMatchObject({ status: 429 })
    expect(calls).toHaveLength(1)
  })

  it('pages with the node cursor and counts no total of its own', async () => {
    const calls = stubFetch(() => json({ items: [{ applet_id: 'a1' }], next_cursor: '01KNEXT' }))
    const page = await listApplets({ group_id: 'g1', cursor: '01KPREV', limit: 25 }, node)
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ group_id: 'g1', cursor: '01KPREV', limit: '25' })
    expect(page).toEqual({ items: [{ applet_id: 'a1' }], next_cursor: '01KNEXT', total: null })
  })

  it('takes a 404 on a delete as gone already, and nothing else', async () => {
    stubFetch(() => json({ error: 'Not found' }, 404))
    await expect(deleteDraft('a1', 'b1', node)).resolves.toBeUndefined()
    await expect(removeDomain('a1', 'reads.lab.example.org', node)).resolves.toBeUndefined()
    stubFetch(() => json({ error: 'the applet is hosted on node n2; send changes there' }, 409))
    await expect(removeDomain('a1', 'reads.lab.example.org', node)).rejects.toMatchObject({ status: 409 })
  })

  it('reads an empty domain answer as no domains', async () => {
    stubFetch(() => new Response(null, { status: 200 }))
    expect(await listDomains('a1', node)).toEqual([])
  })
})
