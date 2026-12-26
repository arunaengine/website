import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProfilePreview } from './useProfilePreview'
import type { ProfileValidationPreviewResponse } from '@/lib/api'

const CLIENT = { baseUrl: 'https://api.test/api/v1', token: 'bearer-token' }
const CRATE = { '@context': 'https://w3id.org/ro/crate/1.3/context', '@graph': [] }

const pending: Array<(value: Response) => void> = []
let scope: EffectScope | undefined

function body(accepted: boolean): ProfileValidationPreviewResponse {
  return {
    accepted,
    state: accepted ? 'valid' : 'invalid',
    profile_id: 'profile-1',
    profile_iri: 'https://w3id.org/aruna/profile/profile-1',
    profile_revision: 'rev-1',
    evaluator: 'craqle',
    findings: accepted
      ? []
      : [{
          code: 'constraint_violation',
          severity: 'violation',
          rule: 'http://www.w3.org/ns/shacl#minCount',
          message: 'A required value is missing.',
          completeness: 'complete',
        }],
    completeness: 'complete',
    structural_violations: [],
  }
}

function setupPreview() {
  scope = effectScope()
  return scope.run(() => useProfilePreview({ client: () => CLIENT }))!
}

function answer(index: number, payload: unknown, status = 200, headers: Record<string, string> = {}) {
  pending[index]!(new Response(JSON.stringify(payload), { status, headers }))
}

// Drains the promise chain apiRequest walks (fetch, buffer, text, parse).
async function flush() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  pending.length = 0
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { pending.push(resolve) })))
})

afterEach(() => {
  scope?.stop()
  scope = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('server profile validation preview', () => {
  it('debounces form-change previews and reports an accepted draft', async () => {
    const preview = setupPreview()

    preview.preview(CRATE)
    vi.advanceTimersByTime(499)
    expect(fetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(preview.running.value).toBe(true)

    const [url, init] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit]
    expect(String(url)).toBe('https://api.test/api/v1/metadata/profile/validation/preview')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ rocrate: CRATE }))
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer bearer-token')

    answer(0, body(true))
    await flush()

    expect(preview.running.value).toBe(false)
    expect(preview.error.value).toBeNull()
    expect(preview.result.value?.accepted).toBe(true)
  })

  it('tells the node when the draft is public', async () => {
    scope = effectScope()
    const preview = scope.run(() => useProfilePreview({ client: () => CLIENT, isPublic: () => true }))!

    preview.previewNow(CRATE)
    const [, init] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ rocrate: CRATE, public: true })
  })

  it('keeps the newest verdict when an older request settles last', async () => {
    const preview = setupPreview()

    preview.previewNow(CRATE)
    preview.previewNow({ ...CRATE, name: 'edited' })
    expect(fetch).toHaveBeenCalledTimes(2)

    answer(1, body(false))
    await flush()
    answer(0, body(true))
    await flush()

    expect(preview.result.value?.state).toBe('invalid')
    expect(preview.result.value?.findings).toHaveLength(1)
    expect(preview.running.value).toBe(false)
  })

  it('never lets an overtaken check pass as a verdict', async () => {
    // The verdict on record belongs to the newest draft; an older check answers false.
    const preview = setupPreview()
    preview.previewNow(CRATE)
    answer(0, body(true))
    await flush()
    expect(preview.result.value?.accepted).toBe(true)

    const verdict = preview.verify({ ...CRATE, name: 'edited' })
    expect(preview.result.value).toBeNull()
    preview.previewNow({ ...CRATE, name: 'edited again' })
    answer(1, body(true))
    answer(2, body(false))
    await flush()

    expect(await verdict).toBe(false)
    expect(preview.result.value?.accepted).toBe(false)
  })

  it('marks the preview unavailable when the node does not serve it', async () => {
    const preview = setupPreview()

    preview.previewNow(CRATE)
    answer(0, { message: 'Not Found' }, 404)
    await flush()

    expect(preview.unavailable.value).toBe(true)
    expect(preview.result.value).toBeNull()
    expect(preview.error.value).toBeNull()

    preview.previewNow(CRATE)
    preview.preview(CRATE)
    vi.advanceTimersByTime(1_000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('treats a refused draft as rejected, not as a failed check', async () => {
    // A 400 is the verdict a write would get, so verify must answer false.
    const preview = setupPreview()

    const verdict = preview.verify(CRATE)
    answer(0, { error: 'Bad request', code: 'Bad request' }, 400)
    await flush()

    expect(await verdict).toBe(false)
    expect(preview.error.value).toBeNull()
    expect(preview.rejection.value?.status).toBe(400)
    expect(preview.rejection.value?.code).toBe('Bad request')

    preview.previewNow(CRATE)
    answer(1, body(true))
    await flush()
    expect(preview.rejection.value).toBeNull()
  })

  it('waits for the node and retries a 503 before it reports', async () => {
    const preview = setupPreview()

    preview.previewNow(CRATE)
    answer(0, { message: 'Validator unavailable.' }, 503, { 'Retry-After': '2' })
    await flush()

    expect(preview.waiting.value).toBe(true)
    expect(preview.running.value).toBe(true)
    expect(preview.error.value).toBeNull()
    expect(preview.unavailable.value).toBe(false)
    vi.advanceTimersByTime(1_999)
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(fetch).toHaveBeenCalledTimes(2)

    answer(1, body(true))
    await flush()

    expect(preview.waiting.value).toBe(false)
    expect(preview.running.value).toBe(false)
    expect(preview.error.value).toBeNull()
    expect(preview.result.value?.accepted).toBe(true)
  })

  it('fails only once the retry budget is spent', async () => {
    const preview = setupPreview()

    const verdict = preview.verify(CRATE)
    for (let index = 0; index < 8; index += 1) {
      answer(index, { message: 'Validator unavailable.' }, 503, { 'Retry-After': '1' })
      await flush()
      if (index < 7) {
        expect(preview.waiting.value).toBe(true)
        await vi.advanceTimersByTimeAsync(3_000)
      }
    }

    expect(fetch).toHaveBeenCalledTimes(8)
    expect(await verdict).toBe(true)
    expect(preview.waiting.value).toBe(false)
    expect(preview.running.value).toBe(false)
    expect(preview.error.value).toBe('Validator unavailable.')
    expect(preview.result.value).toBeNull()

    preview.previewNow(CRATE)
    expect(fetch).toHaveBeenCalledTimes(9)
    answer(8, body(true))
    await flush()

    expect(preview.error.value).toBeNull()
    expect(preview.result.value?.accepted).toBe(true)
  })

  it('refuses a profiled draft the node could not check', async () => {
    scope = effectScope()
    const preview = scope.run(() => useProfilePreview({ client: () => CLIENT, profiled: () => true }))!

    const failed = preview.verify(CRATE)
    answer(0, { message: 'Too many requests' }, 429)
    await flush()
    expect(await failed).toBe(false)
    expect(preview.error.value).toContain('Too many requests')

    const missing = preview.verify(CRATE)
    answer(1, { message: 'Not Found' }, 404)
    await flush()
    expect(await missing).toBe(false)
    expect(preview.unavailable.value).toBe(true)
    expect(await preview.verify(CRATE)).toBe(false)
  })

  it('leaves the verdict to the save when the person may not ask for it', async () => {
    scope = effectScope()
    const preview = scope.run(() => useProfilePreview({ client: () => CLIENT, profiled: () => true }))!
    const verdict = preview.verify(CRATE)
    await flush()
    answer(0, { error: 'Forbidden' }, 403)
    await flush()
    await expect(verdict).resolves.toBe(true)
    expect([preview.forbidden.value, preview.error.value !== null]).toEqual([true, true])
  })

  it('lets an unprofiled draft through when the check could not run', async () => {
    const preview = setupPreview()

    const failed = preview.verify(CRATE)
    answer(0, { message: 'Too many requests' }, 429)
    await flush()
    expect(await failed).toBe(true)

    const missing = preview.verify(CRATE)
    answer(1, { message: 'Not Found' }, 404)
    await flush()
    expect(await missing).toBe(true)
    expect(await preview.verify(CRATE)).toBe(true)
  })

  it('stops waiting when a newer draft or a reset arrives', async () => {
    const preview = setupPreview()

    preview.previewNow(CRATE)
    answer(0, { message: 'Validator unavailable.' }, 503)
    await flush()
    expect(preview.waiting.value).toBe(true)

    preview.previewNow({ ...CRATE, name: 'edited' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(preview.waiting.value).toBe(false)
    vi.advanceTimersByTime(20_000)
    expect(fetch).toHaveBeenCalledTimes(2)

    answer(1, { message: 'Validator unavailable.' }, 503)
    await flush()
    const verdict = preview.verify({ ...CRATE, name: 'edited' })
    answer(2, { message: 'Validator unavailable.' }, 503)
    await flush()
    expect(preview.waiting.value).toBe(true)

    preview.reset()
    expect(await verdict).toBe(false)
    expect(preview.waiting.value).toBe(false)
    expect(preview.running.value).toBe(false)
    vi.advanceTimersByTime(20_000)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('renders a synchronous request failure instead of hanging', async () => {
    // The desktop request throws outright while no device client is running.
    scope = effectScope()
    const preview = scope.run(() => useProfilePreview({
      client: () => CLIENT,
      request: () => { throw new Error('The local node is not running.') },
    }))!

    preview.previewNow(CRATE)
    expect(preview.running.value).toBe(true)
    await flush()

    expect(preview.running.value).toBe(false)
    expect(preview.unavailable.value).toBe(false)
    expect(preview.error.value).toBe('The local node is not running.')
  })

  it('drops a refusal on reset', async () => {
    // Findings belong to the profile that produced them; a change discards them.
    const preview = setupPreview()

    const verdict = preview.verify(CRATE)
    answer(0, { error: 'Bad request', code: 'Bad request' }, 400)
    await flush()
    expect(await verdict).toBe(false)
    expect(preview.rejection.value?.status).toBe(400)

    preview.reset()

    expect(preview.rejection.value).toBeNull()
    expect(preview.result.value).toBeNull()
    expect(preview.running.value).toBe(false)
  })

  it('drops a pending preview and the last result on reset', async () => {
    const preview = setupPreview()

    preview.previewNow(CRATE)
    answer(0, body(false))
    await flush()
    preview.preview(CRATE)
    preview.reset()
    vi.advanceTimersByTime(1_000)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(preview.result.value).toBeNull()
    expect(preview.running.value).toBe(false)
  })
})
