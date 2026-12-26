import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  automationRefusal,
  changeAutomation,
  deleteAutomation,
  listKeptEvents,
  retrySeconds,
  startAutomation,
  startKeptEvents,
  updateAutomation,
  type AutomationLimits,
} from './automations'
import { ApiError } from './client'

const node = { baseUrl: 'https://node-3.test/api/v1', token: 'three' }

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
    await changeAutomation('a1', 'pause', 3, node)
  } catch (error) {
    return automationRefusal(error)
  }
  throw new Error('the call did not fail')
}

afterEach(() => vi.unstubAllGlobals())

describe('automation refusals', () => {
  it('tells each refusal of the node apart', async () => {
    expect((await refusalOf(json({ error: 'Not found', code: 'Not found' }, 404)))?.kind).toBe('not_found')
    expect((await refusalOf(json({ error: 'Forbidden', code: 'Forbidden' }, 403)))?.kind).toBe('forbidden')
    expect(await refusalOf(json({ error: 'feature_disabled', feature: 'automations', scope: 'group', message: 'The feature `automations` is turned off for this group.' }, 403)))
      .toMatchObject({ kind: 'feature_off', feature: 'automations', scope: 'group' })
    expect((await refusalOf(json({ error: 'automation changed meanwhile; read again', code: 'Conflict' }, 409)))?.kind).toBe('stale')
    expect((await refusalOf(json({ error: 'only active automations can be paused', code: 'Conflict' }, 409)))?.kind).toBe('conflict')
    expect((await refusalOf(json({ error: 'name needs 1..=120 chars', code: 'Bad request' }, 400)))?.kind).toBe('invalid')
    expect((await refusalOf(json({ error: 'the realm feature policy cannot be read' }, 503)))?.kind).toBe('unavailable')
    expect(automationRefusal(new Error('offline'))).toBeNull()
  })

  it('keeps a long Retry-After that the client does not wait for', async () => {
    const calls = stubFetch(() => json({ error: 'automation rate or byte cap reached', code: 'automation_limited' }, 429, { 'Retry-After': '1800' }))
    const failure = await startAutomation('a1', null, node).catch((error: unknown) => error)

    expect(automationRefusal(failure)).toMatchObject({ kind: 'limited', retryAfter: 1800, detail: 'automation rate or byte cap reached' })
    expect(calls).toHaveLength(1)
    expect(retrySeconds('Sat, 28 Nov 2026 12:01:00 GMT', Date.UTC(2026, 10, 28, 12, 0, 0))).toBe(60)
    expect(retrySeconds('soon')).toBeNull()
  })
})

describe('automation requests', () => {
  it('reads every page of the kept events, newest first, and takes the plain list of an older node', async () => {
    const pages: Record<string, unknown> = { '': { items: [{ event_id: 'E1' }, { event_id: 'E2' }], next_cursor: 'E2' }, E2: { items: [{ event_id: 'E3' }], next_cursor: null } }
    const calls = stubFetch((call) => json(pages[call.url.searchParams.get('cursor') ?? '']))
    expect((await listKeptEvents('a1', node)).map((entry) => entry.event_id)).toEqual(['E3', 'E2', 'E1'])
    expect(calls.map((call) => call.url.search)).toEqual(['?limit=500', '?limit=500&cursor=E2'])

    stubFetch(() => json([{ event_id: 'E9' }]))
    expect(await listKeptEvents('a1', node)).toEqual([{ event_id: 'E9' }])
  })

  it('answers a start the conditions stop as skipped, with the run the node kept', async () => {
    const firing = { firing_id: 'f1', state: 'skipped', reason: 'It was 22:00 UTC, outside 08:00 to 18:00 UTC.' }
    const calls = stubFetch(() => json({ error: 'conditions_not_met', code: 'conditions_not_met', message: firing.reason, firing }, 409))

    expect(await startAutomation('a1', { sample: 's1' }, node)).toEqual({ outcome: 'skipped', run: firing, message: firing.reason })
    expect(calls[0]).toMatchObject({ method: 'POST', body: { values: { sample: 's1' } } })
    expect(calls[0].url.href).toBe('https://node-3.test/api/v1/compute/automations/a1/start')
  })

  it('throws a start refused by state, never a skipped outcome', async () => {
    stubFetch(() => json({ error: 'automation must be active to start', code: 'Conflict' }, 409))
    const failure = await startAutomation('a1', null, node).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ApiError)
    expect(automationRefusal(failure)?.kind).toBe('not_active')
  })

  it('leaves the read-only effective limits out of a write', async () => {
    const calls = stubFetch(() => json({}))
    const limits: AutomationLimits = { per_hour: 5, effective: { max_active_firings: 4, max_concurrent_workflows: 4, per_hour: 5, per_day: 200, bytes_per_day: 1, max_chain_depth: 3 } }
    await updateAutomation('a1', { expected_revision: 2, spec: { triggers: [{ kind: 'manual' }], scope: { limits } } }, node)

    expect(calls[0].body).toEqual({ expected_revision: 2, spec: { triggers: [{ kind: 'manual' }], scope: { limits: { per_hour: 5 } } } })
  })

  it('always sends a JSON body to the routes that read one', async () => {
    const calls = stubFetch(() => json([]))
    await changeAutomation('a1', 'approve', null, node)
    await startKeptEvents('a1', ['e1'], node)

    expect(calls.map((call) => call.body)).toEqual([{}, { event_ids: ['e1'] }])
  })

  it('counts a delete of a gone automation as done, and passes a refusal on', async () => {
    stubFetch(() => json({ error: 'Not found' }, 404))
    await expect(deleteAutomation('a1', node)).resolves.toBeUndefined()
    stubFetch(() => json({ error: 'cannot delete automation while active firings exist', code: 'Conflict' }, 409))
    const failure = await deleteAutomation('a1', node).catch((error: unknown) => error)
    expect(automationRefusal(failure)?.kind).toBe('busy')
  })
})
