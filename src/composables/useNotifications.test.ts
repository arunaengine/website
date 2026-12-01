import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useNotifications } from './useNotifications'

const apiRequest = vi.hoisted(() => vi.fn())

vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<object>()), apiRequest }))
const aruna = vi.hoisted(() => ({ state: null as null | Record<string, { value: unknown }> }))
vi.mock('@/composables/useAruna', () => {
  aruna.state = { apiBaseUrl: ref('https://api.test'), authToken: ref('T'), currentUser: ref(null), sessionEpoch: ref(1) }
  return { useAruna: () => aruna.state }
})
vi.mock('@/composables/useGlobalErrors', () => ({ reportGlobalError: vi.fn() }))

function row(id: string, read: boolean) {
  return { id, kind: 'bucket_key_pending', read }
}

beforeEach(() => {
  apiRequest.mockReset()
  const notifications = useNotifications()
  notifications.items.value = [row('A', false), row('B', true), row('C', false)] as never
  notifications.unreadCount.value = 5
})

describe('a list of another account', () => {
  it('is dropped when it lands after the switch, and the new account loads at once', async () => {
    const notifications = useNotifications()
    aruna.state!.currentUser.value = { id: 'u1' }
    let answerOld: (value: unknown) => void = () => {}
    apiRequest.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)))
    const old = notifications.loadNotifications()
    aruna.state!.sessionEpoch.value = 2
    aruna.state!.currentUser.value = { id: 'u2' }
    // No watcher runs outside a browser, so the view's reset is done by hand here.
    notifications.listLoading.value = false
    apiRequest.mockResolvedValueOnce({ notifications: [row('N', false)], next_cursor: null })
    await notifications.loadNotifications()
    answerOld({ notifications: [row('OLD', false)], next_cursor: 'c' })
    await old

    expect(notifications.items.value.map((n) => n.id)).toEqual(['N'])
    expect(notifications.nextCursor.value).toBeNull()
    expect(notifications.listLoading.value).toBe(false)
    aruna.state!.currentUser.value = null
  })
})

describe('markRead', () => {
  it('sends unloaded ids once each and skips ids known to be read', async () => {
    apiRequest.mockResolvedValue({})
    const notifications = useNotifications()

    await notifications.markRead(['U', 'A', 'A', 'B', 'U'])

    expect(apiRequest).toHaveBeenCalledTimes(1)
    expect(apiRequest.mock.calls[0]![0]).toBe('/system/notifications/read')
    expect(JSON.parse(apiRequest.mock.calls[0]![1].body)).toEqual({ ids: ['U', 'A'] })
    expect(notifications.items.value.map((n) => n.read)).toEqual([true, true, false])
    expect(notifications.unreadCount.value).toBe(3)
  })

  it('restores loaded flags and the badge when the request fails', async () => {
    apiRequest.mockRejectedValue(new Error('offline'))
    const notifications = useNotifications()
    const revision = notifications.dashboardRevision.value

    await notifications.markRead(['U', 'A'])

    expect(notifications.items.value.map((n) => n.read)).toEqual([false, true, false])
    expect(notifications.unreadCount.value).toBe(5)
    expect(notifications.dashboardRevision.value).toBe(revision)
  })
})

function page(prefix: string, count: number, cursor: string | null) {
  return { notifications: Array.from({ length: count }, (_, index) => row(`${prefix}${index + 1}`, false)), next_cursor: cursor }
}

function deferred() {
  let resolve: (value: unknown) => void = () => {}
  let reject: (cause: unknown) => void = () => {}
  const promise = new Promise((done, fail) => ((resolve = done), (reject = fail)))
  return { promise, resolve, reject }
}

describe('the next page beside a reload', () => {
  beforeEach(() => {
    const notifications = useNotifications()
    aruna.state!.currentUser.value = { id: 'u1' }
    notifications.listLoading.value = false
    notifications.loadingMore.value = false
    notifications.items.value = page('old', 20, null).notifications as never
    notifications.nextCursor.value = 'old-cursor'
  })

  it('drops a next page that lands after the reload', async () => {
    const notifications = useNotifications()
    const more = deferred()
    apiRequest.mockReturnValueOnce(more.promise)
    const loadingMore = notifications.loadMore()
    apiRequest.mockResolvedValueOnce(page('new', 20, 'new-cursor'))
    await notifications.loadNotifications()
    more.resolve(page('next', 20, 'next-cursor'))
    await loadingMore

    expect(notifications.items.value.map((n) => n.id)).toEqual(page('new', 20, null).notifications.map((n) => n.id))
    expect(notifications.nextCursor.value).toBe('new-cursor')
    expect(notifications.loadingMore.value).toBe(false)
    aruna.state!.currentUser.value = null
  })

  it('drops a next page that lands before the reload', async () => {
    const notifications = useNotifications()
    const more = deferred()
    const reload = deferred()
    apiRequest.mockReturnValueOnce(more.promise).mockReturnValueOnce(reload.promise)
    const loadingMore = notifications.loadMore()
    const reloading = notifications.loadNotifications()
    more.resolve(page('next', 20, 'next-cursor'))
    await loadingMore
    reload.resolve(page('new', 20, 'new-cursor'))
    await reloading

    expect(notifications.items.value.map((n) => n.id)).toEqual(page('new', 20, null).notifications.map((n) => n.id))
    expect(notifications.nextCursor.value).toBe('new-cursor')
    apiRequest.mockResolvedValueOnce(page('after', 5, null))
    await notifications.loadMore()
    expect(apiRequest.mock.calls.at(-1)![1].query).toEqual({ limit: 20, cursor: 'new-cursor' })
    expect(notifications.items.value).toHaveLength(25)
    aruna.state!.currentUser.value = null
  })

  it('keeps the rows read so far when the next page fails', async () => {
    const notifications = useNotifications()
    apiRequest.mockRejectedValueOnce(new Error('offline'))
    await notifications.loadMore()

    expect(notifications.items.value).toHaveLength(20)
    expect(notifications.nextCursor.value).toBe('old-cursor')
    expect(notifications.moreError.value).toBe('offline')
    expect(notifications.listError.value).toBeNull()
    apiRequest.mockResolvedValueOnce(page('next', 20, null))
    await notifications.loadMore()
    expect(notifications.moreError.value).toBeNull()
    expect(notifications.items.value).toHaveLength(40)
    aruna.state!.currentUser.value = null
  })

  it('marks a row on a later page read in place', async () => {
    const notifications = useNotifications()
    apiRequest.mockResolvedValueOnce(page('next', 20, null))
    await notifications.loadMore()
    apiRequest.mockResolvedValue({ marked: 1 })
    await notifications.markRead(['next5'])

    expect(notifications.items.value).toHaveLength(40)
    expect(notifications.items.value.filter((n) => n.read).map((n) => n.id)).toEqual(['next5'])
    aruna.state!.currentUser.value = null
  })
})
