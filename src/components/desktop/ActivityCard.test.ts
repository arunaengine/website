import { createSSRApp, defineComponent, h, ref, type Component } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFolder, readTransfer, type DeviceTransfer, type SyncedFolder } from '@/lib/deviceApi'

const folders = ref<SyncedFolder[]>([])
const foldersState = ref('ready')
const transfers = ref<DeviceTransfer[]>([])
const transfersState = ref('ready')
const decisionItems = ref<Array<{ folderId: string; folder: string; text: string; atMs: number | null; outcome: string }>>([])
const decisionsState = ref('ready')
const decisionsError = ref<string | null>(null)
const decisionsPartial = ref(false)
const syncStatus = ref({ realmReachable: true, removedFromRealm: false, lastSyncMs: null as number | null, documents: [] as object[] })
const syncState = ref('ready')

const passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const ChipsStub = defineComponent({
  props: { options: { type: Array, default: () => [] } },
  setup: (props) => () =>
    h('div', (props.options as Array<{ label: string; count: number }>).map((option) => h('span', `${option.label} ${option.count}`))),
})

let ActivityCard: Component

beforeAll(async () => {
  vi.doMock('vue-router', () => ({ RouterLink: passthrough }))
  vi.doMock('@/components/ui/Button.vue', () => ({ default: ButtonStub }))
  vi.doMock('@/components/ui/Badge.vue', () => ({ default: passthrough }))
  vi.doMock('@/components/ui/FilterChips.vue', () => ({ default: ChipsStub }))
  vi.doMock('@/components/ui/Skeleton.vue', () => ({ default: passthrough }))
  vi.doMock('@/composables/useRealm', () => ({ useRealm: () => ({ realm: ref({ name: 'Test realm' }) }) }))
  vi.doMock('@/composables/useSyncedFolders', () => ({
    useSyncedFolders: () => ({
      folders,
      listState: foldersState,
      listError: ref(null),
      ensureLoaded: vi.fn(async () => undefined),
      setPaused: vi.fn(),
      sync: vi.fn(),
    }),
  }))
  vi.doMock('@/composables/useDeviceTransfers', () => ({
    useDeviceTransfers: () => ({ all: transfers, state: transfersState, error: ref(null), load: vi.fn(async () => undefined) }),
  }))
  vi.doMock('@/composables/useDeviceSync', () => ({
    useDeviceSync: () => ({ status: syncStatus, state: syncState, running: ref(false), runSync: vi.fn(), load: vi.fn(async () => undefined) }),
  }))
  vi.doMock('@/composables/useFolderDecisions', () => ({
    useFolderDecisions: () => ({ items: decisionItems, partial: decisionsPartial, state: decisionsState, error: decisionsError, load: vi.fn(async () => undefined) }),
  }))
  ActivityCard = (await import('./ActivityCard.vue')).default
})

const transfer = (id: string, state: string, extra: Record<string, unknown> = {}) =>
  readTransfer({ id, state, path: `run/${id}.gz`, folder_id: 'f1', bytes_total: 100, bytes_done: 40, ...extra }, 'upload')

beforeEach(() => {
  folders.value = [readFolder({ folder_id: 'f1', root: '/home/me/Lab/Sequencing runs' })]
  foldersState.value = 'ready'
  transfers.value = []
  transfersState.value = 'ready'
  decisionItems.value = []
  decisionsPartial.value = false
  decisionsState.value = 'ready'
  decisionsError.value = null
  syncStatus.value = { realmReachable: true, removedFromRealm: false, lastSyncMs: null, documents: [] }
  syncState.value = 'ready'
})

const render = () => renderToString(createSSRApp(ActivityCard))

describe('activity', () => {
  it('counts what moves, what failed and what is done from the node list', async () => {
    transfers.value = [
      transfer('a', 'transferring'),
      transfer('b', 'transferring'),
      transfer('c', 'failed', { message: 'The connection to Giessen was lost.' }),
      transfer('d', 'done'),
    ]
    const html = await render()

    expect(html).toContain('moving now')
    expect(html).toContain('Sequencing runs')
    expect(html).toContain('The connection to Giessen was lost.')
    expect(html).toContain('Retry')
    expect(html).toContain('All 4')
    expect(html).toContain('In progress 2')
  })

  it('draws an almost finished transfer as progress, not as a warning', async () => {
    transfers.value = [transfer('a', 'transferring', { bytes_done: 95 })]
    const html = await render()

    expect(html).toContain('bg-mark-royal')
    expect(html).not.toContain('bg-rose-500')
    expect(html).not.toContain('bg-status-warn')
  })

  it('offers Sync now without linked folders while the node and the realm answer', async () => {
    folders.value = []
    const syncButton = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Sync now/)?.[0] ?? ''

    expect(syncButton(await render())).not.toContain('disabled')
    syncStatus.value = { realmReachable: false, removedFromRealm: false, lastSyncMs: null, documents: [] }
    expect(syncButton(await render())).toContain('disabled')
    syncStatus.value = { realmReachable: true, removedFromRealm: false, lastSyncMs: null, documents: [] }
    syncState.value = 'offline'
    expect(syncButton(await render())).toContain('disabled')
  })

  it('shows total progress only from counted bytes', async () => {
    transfers.value = [transfer('a', 'transferring'), transfer('b', 'transferring')]
    expect(await render()).toContain('Total progress')

    transfers.value = [transfer('a', 'running', { bytes_done: null })]
    expect(await render()).not.toContain('Total progress')
  })

  it('lists the decisions with their folder', async () => {
    decisionItems.value = [{ folderId: 'f1', folder: 'Sequencing runs', text: 'Kept your version of samplesheet.csv', atMs: null, outcome: 'applied' }]
    const html = await render()

    expect(html).toContain('Decisions')
    expect(html).toContain('Kept your version of samplesheet.csv')
    expect(html).toContain('Decisions 1')
  })

  it('says when the decision list may be incomplete', async () => {
    decisionsPartial.value = true

    expect(await render()).toContain('Some folders did not report their decisions')
  })

  it('names the realm check without inventing a time', async () => {
    const html = await render()

    expect(html).toContain('Last check: never, Test realm is reachable')
  })

  it('says when this computer was removed from the realm and disables Sync now', async () => {
    syncStatus.value = { realmReachable: false, removedFromRealm: true, lastSyncMs: null, documents: [] }
    const html = await render()

    expect(html).toContain('Last check: never, removed from Test realm')
    expect(html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Sync now/)?.[0] ?? '').toContain('disabled')
  })

  it('explains an absent node instead of showing empty counts', async () => {
    foldersState.value = 'offline'
    const html = await render()

    expect(html).toContain('not running')
    expect(html).not.toContain('moving now')
  })

  it('says nothing moves while a folder is linked', async () => {
    expect(await render()).toContain('Nothing is moving right now.')

    folders.value = []
    expect(await render()).toContain('Nothing syncs with this computer yet.')

    // A dataset kept offline syncs too.
    syncStatus.value = { ...syncStatus.value, documents: [{}] }
    expect(await render()).toContain('Nothing is moving right now.')
  })

  it('folds a long list behind Show all', async () => {
    transfers.value = Array.from({ length: 8 }, (_, index) => transfer(`t${index}`, 'transferring'))
    const html = await render()

    expect(html).toContain('Show all 8')
    expect(html.match(/run\/t\d\.gz<\/span>/g)).toHaveLength(6)
  })

  it('tells loading, unavailable and failed decisions apart from none decided', async () => {
    decisionsState.value = 'loading'
    expect(await render()).toContain('Reading your decisions…')

    decisionsState.value = 'unsupported'
    expect(await render()).toContain('does not keep a history of decisions yet')

    decisionsState.value = 'error'
    decisionsError.value = 'the node is busy'
    const failed = await render()
    expect(failed).toContain('Your decisions could not be read: the node is busy')
    expect(failed).toContain('Try again')
    // No count is claimed while the decisions are unknown.
    expect(failed).not.toContain('Decisions 0')
    expect(failed).not.toContain('All 0')

    decisionsState.value = 'ready'
    expect(await render()).toContain('Decisions 0')
  })
})
