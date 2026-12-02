import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as FormatCount from '@/lib/formatCount'
import type { ApiNotification } from '@/lib/api'
import { useNotifications as realNotifications } from '@/composables/useNotifications'

const apiRequest = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<object>()), apiRequest }))
vi.mock('@/composables/useAruna', async () => {
  const { ref } = await import('vue')
  return { useAruna: () => ({ apiBaseUrl: ref('https://api.test'), authToken: ref('T'), currentUser: ref({ id: 'u1' }), sessionEpoch: ref(1) }) }
})
vi.mock('@/composables/useGlobalErrors', () => ({ reportGlobalError: vi.fn() }))

const items = ref<ApiNotification[]>([])
const nextCursor = ref<string | null>(null)
const loadingMore = ref(false)
const listLoading = ref(false)
const listError = ref<string | null>(null)
const loadNotifications = vi.fn(async () => {})
const fetchUnread = vi.fn(async () => {})
const markRead = vi.fn(async (_ids: string[]) => {})
const markAllRead = vi.fn(async () => {})
// Reads one more cursor page of 20 rows, like the composable.
const loadMore = vi.fn(async () => {
  const start = items.value.length
  items.value = [...items.value, ...rows(20, start)]
  nextCursor.value = items.value.length < 60 ? `after-${items.value.length}` : null
})
const push = vi.fn()

function rows(count: number, start = 0): ApiNotification[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `n${start + index + 1}`,
    category: 'group',
    kind: 'join_request',
    class: 'direct',
    created_at_ms: 0,
    read: true,
  }))
}

const Empty = defineComponent(() => () => null)
const Slot = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, { onClick: attrs.onClick }, slots.default?.()) })
const ItemStub = defineComponent({
  emits: ['select'],
  setup: (_, { emit, slots }) => () => h('div', { role: 'menuitem', onClick: () => emit('select', { preventDefault() {} }) }, slots.default?.()),
})
const icons = new Proxy({}, { get: () => Empty })

const Pagination = compileClientComponent(new URL('../ui/Pagination.vue', import.meta.url), { vue: VueRuntime, '@lucide/vue': icons })
const modules = {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push }) },
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(Slot('button')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slot('div')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slot('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slot('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ItemStub),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', props.message) })),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/Pagination.vue': moduleDefault(Pagination),
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([]), discoverableGroups: ref([]) }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ nodeById: () => null }) },
  '@/composables/useNotifications': {
    useNotifications: () => ({
      available: ref(true),
      unreadCount: ref(0),
      unreadDisplay: computed(() => ''),
      items,
      nextCursor,
      listLoading,
      loadingMore,
      listError,
      moreError: ref(null),
      marking: ref(false),
      fetchUnread,
      loadNotifications,
      loadMore,
      markRead,
      markAllRead,
    }),
  },
  '@/composables/useWatches': { useWatches: () => ({ available: ref(false) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/lib/notifications': {
    describeNotification: (n: ApiNotification) => ({ icon: Empty, title: `Row ${n.id}`, detail: '', link: `/app/${n.id}` }),
  },
  '@/lib/formatCount': FormatCount,
  '@/lib/utils': { relativeTime: () => 'now' },
}
const NotificationBell = compileClientComponent(new URL('./NotificationBell.vue', import.meta.url), modules)
const RealBell = compileClientComponent(new URL('./NotificationBell.vue', import.meta.url), {
  ...modules,
  '@/composables/useNotifications': { useNotifications: realNotifications },
})

function shown(root: HostNode): string[] {
  return nodes(root).filter((node) => node.props.role === 'menuitem').map((node) => content(node).trim())
}

function pageButton(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)
}

beforeEach(() => {
  vi.clearAllMocks()
  items.value = []
  nextCursor.value = null
  loadingMore.value = false
  listLoading.value = false
  listError.value = null
})

describe('the notification bell', () => {
  it('shows ten rows a page with no load-more entry', async () => {
    items.value = rows(20)
    nextCursor.value = 'after-20'
    const { root, app } = await mountApp(NotificationBell)
    expect(shown(root)).toHaveLength(10)
    expect(shown(root)[0]).toContain('Row n1')
    expect(content(root)).toContain('1-10 of an unknown number')
    expect(content(root)).not.toContain('Load more')
    await click(pageButton(root, 'Page 2'))
    expect(shown(root)[0]).toContain('Row n11')
    expect(loadMore).not.toHaveBeenCalled()
    app.unmount()
  })

  it('reads the next cursor page when Next passes the rows read so far', async () => {
    items.value = rows(20)
    nextCursor.value = 'after-20'
    const { root, app } = await mountApp(NotificationBell)
    await click(pageButton(root, 'Page 2'))
    await click(pageButton(root, 'Next page'))
    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(shown(root)[0]).toContain('Row n21')
    expect(content(root)).toContain('21-30 of an unknown number')
    app.unmount()
  })

  it('stays on its page when the next cursor page fails', async () => {
    items.value = rows(20)
    nextCursor.value = 'after-20'
    loadMore.mockImplementationOnce(async () => {
      listError.value = 'offline'
    })
    const { root, app } = await mountApp(NotificationBell)
    await click(pageButton(root, 'Page 2'))
    await click(pageButton(root, 'Next page'))
    expect(content(root)).not.toContain('21-30')
    app.unmount()
  })

  it('names the whole count once the last page is read and hides the pager for one page', async () => {
    items.value = rows(12)
    const { root, app } = await mountApp(NotificationBell)
    expect(content(root)).toContain('1-10 of 12')
    items.value = rows(4)
    await VueRuntime.nextTick()
    expect(content(root)).not.toContain(' of ')
    expect(shown(root)).toHaveLength(4)
    app.unmount()
  })

  it('moves back to the last page left after a reload holds fewer rows', async () => {
    items.value = rows(40)
    const { root, app } = await mountApp(NotificationBell)
    await click(pageButton(root, 'Page 4'))
    expect(shown(root)[0]).toContain('Row n31')
    items.value = rows(20)
    await VueRuntime.nextTick()
    await VueRuntime.nextTick()
    expect(shown(root)[0]).toContain('Row n11')
    app.unmount()
  })

  it('marks a row read and follows its link', async () => {
    items.value = rows(3)
    const { root, app } = await mountApp(NotificationBell)
    await click(element(root, (node) => node.props.role === 'menuitem' && content(node).includes('Row n2')))
    expect(markRead).toHaveBeenCalledWith(['n2'])
    expect(push).toHaveBeenCalledWith('/app/n2')
    app.unmount()
  })
})

describe('the bell on the real notification list', () => {
  it('keeps the rows read so far and retries a failed next page beside the pager', async () => {
    const notifications = realNotifications()
    apiRequest.mockReset()
    apiRequest.mockResolvedValueOnce({ notifications: rows(20), next_cursor: 'after-20' })
    await notifications.loadNotifications()
    const { root, app } = await mountApp(RealBell)
    await click(pageButton(root, 'Page 2'))
    apiRequest.mockRejectedValueOnce(new Error('offline'))
    await click(pageButton(root, 'Next page'))

    expect(shown(root)[0]).toContain('Row n11')
    expect(content(root)).toContain('11-20 of an unknown number')
    expect(content(root)).toContain('The next page could not be read.')
    apiRequest.mockResolvedValueOnce({ notifications: rows(5, 20), next_cursor: null })
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Retry'))
    expect(apiRequest.mock.calls.at(-1)![1].query).toEqual({ limit: 20, cursor: 'after-20' })
    expect(content(root)).not.toContain('The next page could not be read.')
    expect(shown(root)[0]).toContain('Row n21')
    expect(content(root)).toContain('21-25 of 25')
    app.unmount()
  })
})
