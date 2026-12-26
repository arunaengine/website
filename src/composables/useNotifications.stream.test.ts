import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

// The wake stream only starts in a browser, so each test loads the module afresh
// under a stubbed window and document.
const aruna = vi.hoisted(() => ({ state: null as null | Record<string, { value: unknown }> }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => aruna.state }))
vi.mock('@/composables/useGlobalErrors', () => ({ reportGlobalError: vi.fn() }))

let timers: Array<{ id: number; run: () => void; ms: number }>
let listeners: Map<string, Array<() => void>>
let hidden: boolean
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()

function stateFrame(count: number, revision = 1, capped = false): string {
  return `event: state\ndata: ${JSON.stringify({ epoch: 'e1', revision, unread: { count, capped } })}\n\n`
}

function stream(...frames: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

async function settle() {
  for (let round = 0; round < 6; round++) {
    await new Promise((resolve) => setImmediate(resolve))
    await nextTick()
  }
}

// Runs the pending reconnect timer, as the browser would after its delay.
async function elapse() {
  const due = timers.splice(0)
  for (const timer of due) timer.run()
  await settle()
}

async function load() {
  vi.resetModules()
  aruna.state = {
    apiBaseUrl: ref('https://api.test'),
    authToken: ref('T'),
    currentUser: ref({ id: 'u1' }),
    sessionEpoch: ref(1),
  }
  const module = await import('./useNotifications')
  await settle()
  return module.useNotifications()
}

beforeEach(() => {
  timers = []
  listeners = new Map()
  hidden = false
  fetchMock.mockReset()
  let next = 1
  const on = (type: string, listener: () => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener])
  vi.stubGlobal('window', {
    location: { origin: 'https://portal.test' },
    setTimeout: (run: () => void, ms: number) => {
      const id = next++
      timers.push({ id, run, ms })
      return id
    },
    clearTimeout: (id: number) => {
      timers = timers.filter((timer) => timer.id !== id)
    },
    addEventListener: on,
  })
  vi.stubGlobal('document', {
    get hidden() {
      return hidden
    },
    addEventListener: on,
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the notification wake stream', () => {
  it('reads the unread count and connects again after the stream ends', async () => {
    fetchMock.mockResolvedValueOnce(stream(stateFrame(4)))
    fetchMock.mockResolvedValueOnce(stream(stateFrame(6, 2)))
    const notifications = await load()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe('https://api.test/system/notifications/stream')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer T')
    expect(notifications.unreadCount.value).toBe(4)
    expect(timers.map((timer) => timer.ms)).toEqual([3000])

    const revision = notifications.dashboardRevision.value
    await elapse()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(notifications.unreadCount.value).toBe(6)
    expect(notifications.dashboardRevision.value).toBe(revision + 1)
  })

  it.each([
    [4, false, '4'],
    [4, true, '4+'],
    [99, true, '99+'],
    [100, true, '99+'],
  ])('shows %i unread, a lower bound: %s, as %s', async (count, capped, shown) => {
    fetchMock.mockResolvedValueOnce(stream(stateFrame(count, 1, capped)))
    expect((await load()).unreadDisplay.value).toBe(shown)
  })

  it('connects again after a dropped connection', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network'))
    fetchMock.mockResolvedValueOnce(stream(stateFrame(2)))
    const notifications = await load()
    expect(notifications.available.value).toBe(true)
    expect(timers).toHaveLength(1)
    await elapse()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(notifications.unreadCount.value).toBe(2)
  })

  it.each([
    [401, 'a refused token'],
    [403, 'a forbidden token'],
    [404, 'a node without notifications'],
  ])('stops after %i, %s, and hides the bell', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response('', { status }))
    const notifications = await load()
    expect(timers).toEqual([])
    expect(notifications.available.value).toBe(false)
  })

  it('stops while the page is hidden and starts again when it shows', async () => {
    fetchMock.mockResolvedValue(stream())
    await load()
    expect(timers).toHaveLength(1)
    hidden = true
    for (const listener of listeners.get('visibilitychange') ?? []) listener()
    expect(timers).toEqual([])
    hidden = false
    for (const listener of listeners.get('visibilitychange') ?? []) listener()
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the loaded pages while the unread count only falls and reloads when it rises', async () => {
    fetchMock.mockResolvedValueOnce(stream(stateFrame(4)))
    fetchMock.mockResolvedValueOnce(stream(stateFrame(3, 2)))
    fetchMock.mockResolvedValueOnce(stream(stateFrame(0, 3)))
    fetchMock.mockResolvedValueOnce(stream(stateFrame(2, 4)))
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ notifications: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const listReads = () => fetchMock.mock.calls.filter(([url]) => !String(url).includes('/stream')).length
    const notifications = await load()
    notifications.items.value = Array.from({ length: 40 }, (_, index) => ({
      id: `n${index + 1}`, category: 'group', kind: 'added_to_group', class: 'direct' as const, created_at_ms: 40 - index, read: index % 2 === 0,
    }))
    notifications.listLoaded.value = true

    await elapse()
    expect(notifications.unreadCount.value).toBe(3)
    expect(listReads()).toBe(0)
    expect(notifications.items.value).toHaveLength(40)

    await elapse()
    expect(notifications.items.value).toHaveLength(40)
    expect(notifications.items.value.every((n) => n.read)).toBe(true)
    expect(listReads()).toBe(0)

    await elapse()
    expect(notifications.unreadCount.value).toBe(2)
    expect(listReads()).toBe(1)
  })

  it('drops the reconnect of the account before a switch', async () => {
    fetchMock.mockResolvedValueOnce(stream(stateFrame(9)))
    fetchMock.mockResolvedValue(stream())
    const notifications = await load()
    expect(notifications.unreadCount.value).toBe(9)
    const stale = timers.splice(0)
    aruna.state!.sessionEpoch.value = 2
    aruna.state!.currentUser.value = { id: 'u2' }
    await settle()
    expect(notifications.unreadCount.value).toBe(0)
    const calls = fetchMock.mock.calls.length
    for (const timer of stale) timer.run()
    await settle()
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})
