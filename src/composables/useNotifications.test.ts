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
