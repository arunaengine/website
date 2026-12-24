import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as ActivityGroups from '@/lib/activityGroups'
import * as DeviceApi from '@/lib/deviceApi'
import * as StateBadge from '@/lib/stateBadge'
import * as SyncStates from '@/lib/syncStates'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'

type Client = { baseUrl: string; token: string }
const clientA: Client = { baseUrl: 'http://127.0.0.1:9000/api/v1', token: 'a' }
const clientB: Client = { baseUrl: 'http://127.0.0.1:9001/api/v1', token: 'b' }

const { deviceClient, folders } = await vi.hoisted(async () => {
  const { ref: make } = await import('vue')
  return {
    deviceClient: make<{ baseUrl: string; token: string } | null>(null),
    folders: make<unknown[]>([]),
  }
})
const actionLog = vi.fn()
const setPaused = vi.fn()
const runSync = vi.fn(async () => undefined)
const syncError = ref<string | null>(null)
const sync = vi.fn(async () => undefined)
const transfers = ref<DeviceApi.DeviceTransfer[]>([])

vi.mock('@/composables/useDeviceStatus', () => ({ useDeviceStatus: () => ({ deviceClient }) }))
vi.mock('@/composables/useSyncedFolders', () => ({ useSyncedFolders: () => ({ folders, actionLog }) }))

const RealDecisions = await import('@/composables/useFolderDecisions')

const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})

const ActivityCard = compileClientComponent(new URL('./ActivityCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('div', [slots.actions?.(), slots.default?.()]))),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/FilterChips.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/desktop/DeviceSurfaceState.vue': moduleDefault(Empty),
  '@/composables/useDeviceSync': {
    useDeviceSync: () => ({
      status: ref({ realmReachable: true, lastSyncMs: null }),
      state: ref('ready'),
      running: ref(false),
      runSync,
      runError: syncError,
      load: vi.fn(async () => undefined),
    }),
  },
  '@/composables/useDeviceTransfers': {
    useDeviceTransfers: () => ({ all: transfers, state: ref('ready'), error: ref(null), load: vi.fn(async () => undefined) }),
  },
  '@/composables/useFolderDecisions': RealDecisions,
  '@/composables/useRealm': { useRealm: () => ({ realm: ref({ name: 'Test realm' }) }) },
  '@/composables/useSyncedFolders': {
    useSyncedFolders: () => ({
      folders,
      listState: ref('ready'),
      listError: ref(null),
      ensureLoaded: vi.fn(async () => undefined),
      setPaused,
      sync,
    }),
  },
  '@/lib/activityGroups': ActivityGroups,
  '@/lib/deviceApi': DeviceApi,
  '@/lib/stateBadge': StateBadge,
  '@/lib/syncStates': SyncStates,
  '@/lib/utils': Utils,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  actionLog.mockReset()
  setPaused.mockReset()
  folders.value = [DeviceApi.readFolder({ folder_id: 'f1', root: '/home/me/Runs' })]
  deviceClient.value = clientA
})

describe('the mounted Activity card', () => {
  it('retries a failed file with the uploads that used up their tries, which a sweep leaves alone', async () => {
    transfers.value = [DeviceApi.readTransfer({ folder_id: 'f1', path: 'runs/a.csv', state: 'failed' }, 'upload')]
    actionLog.mockResolvedValue([])
    const mounted = await mountApp(ActivityCard)
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Retry'))
    await click(button(mounted.root, 'Retry'))
    expect(sync).toHaveBeenCalledWith('f1')
    expect(runSync).toHaveBeenCalledTimes(1)

    // The device keeps a refused sync to itself, so the card has to show it.
    syncError.value = 'The device refused the sync.'
    await click(button(mounted.root, 'Retry'))
    await vi.waitFor(() => expect(content(mounted.root)).toContain('The device refused the sync.'))
    syncError.value = null

    // A download needs no sync of the device, which would also send other files.
    runSync.mockClear()
    transfers.value = [DeviceApi.readTransfer({ folder_id: 'f1', path: 'runs/b.csv', state: 'failed' }, 'download')]
    await vi.waitFor(() => expect(content(mounted.root)).toContain('b.csv'))
    await click(button(mounted.root, 'Retry'))
    expect(sync).toHaveBeenCalledTimes(3)
    expect(runSync).not.toHaveBeenCalled()
    transfers.value = []
    mounted.app.unmount()
  })
})

describe('the mounted Activity card when the device changes', () => {
  it('reads the decisions again for the new client instead of waiting for ever', async () => {
    const slow = deferred<DeviceApi.ActionRecord[]>()
    actionLog
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue([DeviceApi.readAction({ action: 'keep_local', path: 'new.csv', at_ms: 20 })])
    const mounted = await mountApp(ActivityCard)
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Reading your decisions…'))

    deviceClient.value = clientB
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Kept your version of new.csv'))
    slow.resolve([DeviceApi.readAction({ action: 'keep_local', path: 'old.csv', at_ms: 10 })])
    await Promise.resolve()

    expect(content(mounted.root)).not.toContain('Reading your decisions…')
    expect(content(mounted.root)).not.toContain('old.csv')
    mounted.app.unmount()
  })

  it('says unavailable while the device is gone and recovers when it returns', async () => {
    actionLog.mockResolvedValue([DeviceApi.readAction({ action: 'keep_local', path: 'a.csv', at_ms: 10 })])
    const mounted = await mountApp(ActivityCard)
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Kept your version of a.csv'))

    deviceClient.value = null
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Your decisions could not be read'))
    expect(content(mounted.root)).not.toContain('Kept your version of a.csv')

    deviceClient.value = clientB
    await vi.waitFor(() => expect(content(mounted.root)).toContain('Kept your version of a.csv'))
    mounted.app.unmount()
  })
})

describe('pausing every folder', () => {
  it('resumes the paused folders while another one is still being linked', async () => {
    actionLog.mockResolvedValue([])
    folders.value = [
      DeviceApi.readFolder({ folder_id: 'f1', root: '/home/me/Runs', state: 'paused' }),
      DeviceApi.readFolder({ folder_id: 'f2', root: '/home/me/New', state: 'binding' }),
    ]
    const mounted = await mountApp(ActivityCard)

    const resume = button(mounted.root, 'Resume all')
    expect(resume.props.disabled).toBe(false)
    await click(resume)
    expect(setPaused).toHaveBeenCalledTimes(1)
    expect(setPaused).toHaveBeenCalledWith('f1', false)
    mounted.app.unmount()
  })
})
