import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, getEffectiveFeatures, type EffectiveFeatures } from '@/lib/api'

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getEffectiveFeatures: vi.fn() }))

const state = await import('./state')
const { featureAnswer, featureInEffect, featureLoad, invalidateFeatures, loadFeatures, reloadFeatures } = await import('./effectiveFeatures')

const GROUP_A = '01JABCDEF0123456789ABCDEFG'
const GROUP_B = '01JABCDEF0123456789ABCDEFH'
const node2 = { node_id: 'node-2', info: { urls: { api: 'https://api.node-2.test' } } }

function answer(runs: string, group: string | null = null, node = 'node-1'): EffectiveFeatures {
  return { node_id: node, group_id: group, features: { runs: { state: runs, reason: 'default' } } } as EffectiveFeatures
}

function deferred() {
  let resolve!: (value: EffectiveFeatures) => void
  const promise = new Promise<EffectiveFeatures>((done) => (resolve = done))
  return { promise, resolve }
}

// Lets started reads reach their request without timers.
async function flush() {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve()
}

const calls = () => vi.mocked(getEffectiveFeatures).mock.calls.map(([group, client]) => [group ?? null, client?.baseUrl])

beforeEach(() => {
  vi.mocked(getEffectiveFeatures).mockReset()
  state.authToken.value = 't'
  state.apiBaseUrl.value = 'https://node-1.test/api/v1'
  state.sessionEpoch.value++
  state.realmInfo.value = { realm_id: 'r', nodes: [node2] } as never
})

describe('features in effect', () => {
  it.each([
    ['a failed request', new TypeError('Failed to fetch')],
    ['a refusal', new ApiError(403, 'Forbidden')],
    ['a node without the route', new ApiError(404, 'Not found')],
  ])('stay unknown after %s', async (_, error) => {
    vi.mocked(getEffectiveFeatures).mockRejectedValue(error)

    await loadFeatures(GROUP_A)

    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
    expect(featureAnswer(GROUP_A)).toBeNull()
  })

  it('tell a node without the route from one that did not answer', async () => {
    const pending = deferred()
    vi.mocked(getEffectiveFeatures).mockReturnValueOnce(pending.promise)
    const load = loadFeatures(GROUP_A)
    expect(featureLoad(GROUP_A)).toBe('loading')
    pending.resolve(answer('on', GROUP_A))
    await load
    expect(featureLoad(GROUP_A)).toBe('ready')

    vi.mocked(getEffectiveFeatures).mockRejectedValueOnce(new ApiError(404, 'Not found'))
    await reloadFeatures(GROUP_A)
    expect(featureLoad(GROUP_A)).toBe('absent')
    vi.mocked(getEffectiveFeatures).mockRejectedValueOnce(new ApiError(502, 'Bad gateway'))
    await reloadFeatures(GROUP_A)
    expect([featureLoad(GROUP_A), featureInEffect('runs', GROUP_A)]).toEqual(['failed', 'unknown'])
    state.sessionEpoch.value++
    expect(featureLoad(GROUP_A)).toBe('idle')
  })

  it('keep the node\'s unknown, a missing key as unknown, and keys the portal does not know', async () => {
    vi.mocked(getEffectiveFeatures).mockResolvedValue({
      node_id: 'node-1',
      group_id: GROUP_A,
      features: { runs: { state: 'unknown', reason: 'unreadable' }, compute: { state: 'on', reason: 'realm' } },
    } as unknown as EffectiveFeatures)

    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
    await loadFeatures(GROUP_A)

    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
    expect(featureInEffect('shares', GROUP_A)).toBe('unknown')
    expect(featureAnswer(GROUP_A)?.features.compute).toEqual({ state: 'on', reason: 'realm' })
  })

  it('drop an answer that arrives after the session changed', async () => {
    const pending = deferred()
    vi.mocked(getEffectiveFeatures).mockReturnValue(pending.promise)
    const load = loadFeatures(GROUP_A)
    await flush()
    expect(getEffectiveFeatures).toHaveBeenCalledTimes(1)

    state.sessionEpoch.value++
    pending.resolve(answer('on', GROUP_A))
    await load

    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
  })

  it('send one request per node and group, and a new one only on a reload', async () => {
    const pending = deferred()
    vi.mocked(getEffectiveFeatures).mockReturnValue(pending.promise)
    const first = loadFeatures(GROUP_A)
    const second = loadFeatures(GROUP_A)
    await flush()
    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
    pending.resolve(answer('off', GROUP_A))
    await Promise.all([first, second])
    await loadFeatures(GROUP_A)

    expect(featureInEffect('runs', GROUP_A)).toBe('off')
    expect(getEffectiveFeatures).toHaveBeenCalledTimes(1)

    vi.mocked(getEffectiveFeatures).mockResolvedValue(answer('on', GROUP_A))
    await reloadFeatures(GROUP_A)
    expect(featureInEffect('runs', GROUP_A)).toBe('on')
    expect(getEffectiveFeatures).toHaveBeenCalledTimes(2)
  })

  it('read every node and group of the session again after a policy change', async () => {
    vi.mocked(getEffectiveFeatures).mockImplementation(async (group) => answer('on', group ?? null))
    await loadFeatures(GROUP_A)
    await loadFeatures(GROUP_B, 'node-2')
    await loadFeatures(null)
    vi.mocked(getEffectiveFeatures).mockClear()
    vi.mocked(getEffectiveFeatures).mockImplementation(async (group) => answer('off', group ?? null))

    await invalidateFeatures()

    expect(calls().sort()).toEqual([[null, 'https://node-1.test/api/v1'], [GROUP_A, 'https://node-1.test/api/v1'], [GROUP_B, 'https://api.node-2.test/api/v1']].sort())
    expect([featureInEffect('runs', GROUP_A), featureInEffect('runs', GROUP_B, 'node-2'), featureInEffect('runs', null)]).toEqual(['off', 'off', 'off'])
    // The read after the change serves later loads; none from before it does.
    vi.mocked(getEffectiveFeatures).mockClear()
    await loadFeatures(GROUP_A)
    expect(getEffectiveFeatures).not.toHaveBeenCalled()
  })

  it('drop an older answer once a newer read for the same node and group started', async () => {
    const older = deferred()
    const newer = deferred()
    vi.mocked(getEffectiveFeatures).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const first = loadFeatures(GROUP_A)
    await flush()
    const second = reloadFeatures(GROUP_A)
    await flush()
    expect(getEffectiveFeatures).toHaveBeenCalledTimes(2)

    newer.resolve(answer('off', GROUP_A))
    await second
    older.resolve(answer('on', GROUP_A))
    await first

    expect(featureInEffect('runs', GROUP_A)).toBe('off')
  })

  it('keep groups and nodes apart', async () => {
    vi.mocked(getEffectiveFeatures).mockImplementation(async (group, client) =>
      client?.baseUrl?.includes('node-2') ? answer('off', group ?? null, 'node-2') : answer(group === GROUP_A ? 'on' : 'off', group ?? null))

    await Promise.all([loadFeatures(GROUP_A), loadFeatures(GROUP_B), loadFeatures(GROUP_A, 'node-2')])

    expect(featureInEffect('runs', GROUP_A)).toBe('on')
    expect(featureInEffect('runs', GROUP_B)).toBe('off')
    expect(featureInEffect('runs', GROUP_A, 'node-2')).toBe('off')
    expect(featureInEffect('runs')).toBe('unknown')
    expect(calls()).toEqual([
      [GROUP_A, 'https://node-1.test/api/v1'],
      [GROUP_B, 'https://node-1.test/api/v1'],
      [GROUP_A, 'https://api.node-2.test/api/v1'],
    ])
  })

  it('ask nothing while signed out', async () => {
    state.authToken.value = ''

    await loadFeatures(GROUP_A)
    await reloadFeatures()

    expect(getEffectiveFeatures).not.toHaveBeenCalled()
    expect(featureInEffect('runs', GROUP_A)).toBe('unknown')
  })
})
