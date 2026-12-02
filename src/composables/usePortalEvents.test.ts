import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const apiBaseUrl = ref('https://node-1.example/api/v1')
const userInfo = ref<{ user: { user_id: string } } | null>({ user: { user_id: 'user-1' } })
vi.mock('./aruna/state', () => ({ apiBaseUrl, userInfo }))

const { emitPortalEvent, onPortalEvent, usePortalEvents } = await import('./usePortalEvents')

const scope = () => `${apiBaseUrl.value}\u0000${userInfo.value?.user.user_id ?? ''}`
// Another tab of the browser, as the BroadcastChannel of this process stands in for one.
const peer = new BroadcastChannel('aruna.portal')
const heard: unknown[] = []
peer.onmessage = (event: MessageEvent) => heard.push(event.data)

function until(check: () => boolean): Promise<void> {
  return vi.waitFor(() => {
    if (!check()) throw new Error('not yet')
  }, { timeout: 2_000, interval: 5 })
}

beforeEach(() => {
  apiBaseUrl.value = 'https://node-1.example/api/v1'
  userInfo.value = { user: { user_id: 'user-1' } }
  heard.length = 0
})

afterEach(() => vi.useRealTimers())
afterAll(() => peer.close())

describe('portal events in this tab', () => {
  it('counts each topic and calls the listeners of the topics that changed', () => {
    const { revisions } = usePortalEvents()
    const before = { datasets: revisions.datasets, usage: revisions.usage, runs: revisions.runs }
    const calls: unknown[][] = []
    const stop = onPortalEvent(['datasets', 'runs'], (...args) => calls.push(args))

    emitPortalEvent(['datasets', 'usage'], { tool: 'create_dataset' })

    expect(revisions.datasets).toBe(before.datasets + 1)
    expect(revisions.usage).toBe(before.usage + 1)
    expect(revisions.runs).toBe(before.runs)
    expect(calls).toEqual([[['datasets'], { tool: 'create_dataset' }, false]])
    stop()
  })

  it('stops a listener with its scope and keeps others going when one throws', () => {
    const calls: string[] = []
    const scoped = effectScope()
    scoped.run(() => onPortalEvent('secrets', () => calls.push('scoped')))
    const failing = onPortalEvent('secrets', () => {
      throw new Error('broken list')
    })
    const plain = onPortalEvent('secrets', () => calls.push('plain'))

    emitPortalEvent('secrets')
    scoped.stop()
    emitPortalEvent('secrets')

    expect(calls).toEqual(['scoped', 'plain', 'plain'])
    failing()
    plain()
  })

  it('calls a delayed listener once for a busy stretch, with every topic of it', async () => {
    vi.useFakeTimers()
    const calls: unknown[][] = []
    const stop = onPortalEvent(['objects', 'buckets'], (topics) => calls.push(topics), { delay: 300 })

    emitPortalEvent('objects')
    await vi.advanceTimersByTimeAsync(200)
    emitPortalEvent('buckets')
    await vi.advanceTimersByTimeAsync(200)
    expect(calls).toEqual([])

    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toEqual([['objects', 'buckets']])
    stop()
  })

  it('ignores topics it does not know', () => {
    const { revisions } = usePortalEvents()
    const calls: unknown[] = []
    const stop = onPortalEvent('vault', () => calls.push(1))

    emitPortalEvent(['nonsense' as 'vault'])

    expect(calls).toEqual([])
    expect(Object.keys(revisions)).not.toContain('nonsense')
    stop()
  })
})

describe('portal events across tabs', () => {
  it('tells the other tabs of the same account and API base', async () => {
    emitPortalEvent(['buckets', 'usage'], { origin: 'data-manager-1' })

    await until(() => heard.length > 0)
    expect(heard[0]).toMatchObject({ scope: scope(), topics: ['buckets', 'usage'], detail: { origin: 'data-manager-1' } })
  })

  it('takes a signal of another tab of the same account as a peer signal', async () => {
    const calls: unknown[][] = []
    const stop = onPortalEvent('profiles', (...args) => calls.push(args))

    peer.postMessage({ scope: scope(), sender: 'other-tab', sequence: 1, topics: ['profiles'], detail: { tool: 'create_profile' } })

    await until(() => calls.length > 0)
    expect(calls).toEqual([[['profiles'], { tool: 'create_profile' }, true]])
    stop()
  })

  it('ignores a signal of another account, another API base or with no known topic', async () => {
    const calls: unknown[] = []
    const stop = onPortalEvent('datasets', () => calls.push(1))
    const other = { sender: 'other-tab', sequence: 2, topics: ['datasets'] }

    peer.postMessage({ ...other, scope: `${apiBaseUrl.value}\u0000user-2` })
    peer.postMessage({ ...other, scope: `https://node-9.example/api/v1\u0000user-1` })
    peer.postMessage({ ...other, scope: scope(), topics: ['nonsense'] })
    peer.postMessage('not a signal')
    // A signal of the same account after them shows the others were read and dropped.
    peer.postMessage({ ...other, scope: scope(), topics: ['datasets', 'usage'] })

    await until(() => calls.length > 0)
    expect(calls).toEqual([1])
    stop()
  })
})

describe('portal events without BroadcastChannel', () => {
  it('signals the other tabs through a storage event instead', async () => {
    const listeners: Array<(event: { key: string | null; newValue: string | null }) => void> = []
    const stored = new Map<string, string>()
    vi.stubGlobal('BroadcastChannel', undefined)
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: (event: { key: string | null; newValue: string | null }) => void) => {
        if (type === 'storage') listeners.push(listener)
      },
      localStorage: { setItem: (key: string, value: string) => stored.set(key, value) },
    })
    vi.resetModules()
    try {
      const fallback = await import('./usePortalEvents')
      const calls: unknown[][] = []
      const stop = fallback.onPortalEvent('vault', (...args) => calls.push(args))

      fallback.emitPortalEvent('secrets', { scope: 'user' })
      expect(JSON.parse(stored.get('aruna.portalEvent') ?? '{}')).toMatchObject({ scope: scope(), topics: ['secrets'] })

      const signal = (value: object) => ({ key: 'aruna.portalEvent', newValue: JSON.stringify(value) })
      for (const listener of listeners) {
        listener(signal({ scope: `${apiBaseUrl.value}\u0000user-2`, sender: 'other-tab', sequence: 1, topics: ['vault'] }))
        listener({ key: 'aruna.portalEvent', newValue: '{broken' })
        listener(signal({ scope: scope(), sender: 'other-tab', sequence: 2, topics: ['vault'] }))
      }
      expect(calls).toEqual([[['vault'], undefined, true]])
      stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
