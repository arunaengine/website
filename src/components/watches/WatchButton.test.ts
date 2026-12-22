import * as VueRuntime from 'vue'
import { defineComponent, h, onMounted, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  click,
  compileClientComponent,
  content,
  flush,
  input,
  moduleDefault,
  mountApp,
  nodes,
  type HostNode,
} from '@/test/clientRender'
import * as Api from '@/lib/api'
import * as Watches from '@/lib/watches'
import * as Sync from '@/lib/sync'
import * as Utils from '@/lib/utils'

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const TooltipStub = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('div', [slots.default?.(), h('span', props.label)]),
})
const NodeLabelStub = defineComponent({
  props: { nodeId: { type: String, default: '' } },
  setup: (props) => () => h('span', `node ${props.nodeId}`),
})
// The dialog under test is asserted open: mounting reports the open state the
// component reacts to, and the content renders unconditionally.
const DialogStub = defineComponent({
  props: { open: Boolean },
  emits: ['update:open'],
  setup: (_, { emit, slots }) => {
    onMounted(() => emit('update:open', true))
    return () => h('div', slots.default?.())
  },
})

const PopoverStub = defineComponent({
  props: { open: { type: Boolean, default: undefined } },
  emits: ['update:open'],
  setup: (_, { emit, slots }) => {
    onMounted(() => emit('update:open', true))
    return () => h('div', [slots.default?.(), slots.content?.()])
  },
})

const outgoing = ref<unknown[]>([])
const listSyncRelationships = vi.fn(async () => ({ outgoing: outgoing.value, incoming: [] }))
const createWatch = vi.fn(async (_pathPrefix: string, _events: string[]) => ({
  id: 'w1',
  path_prefix: '',
  events: [] as string[],
  created_at_ms: 0,
}))
const deleteWatch = vi.fn(async (_id: string) => undefined)
const watchList = ref<Api.ApiWatch[]>([])
// Stands in for the session storage of useWatches: it outlives a remount.
const pending = new Map<string, string[]>()
const epoch = ref(0)

interface FakeAction {
  pathPrefix: string
  client: object
  check(): void
}

// Mirrors useWatches: an action stops after any await once its session or scope moved on.
function startAction(pathPrefix: string, scopeHolds: () => boolean = () => true): FakeAction {
  const started = epoch.value
  return {
    pathPrefix,
    client: {},
    check() {
      if (started !== epoch.value) throw new DOMException('The API session changed.', 'AbortError')
      if (!scopeHolds()) throw new DOMException('The folder changed. Nothing was saved.', 'AbortError')
    },
  }
}

function notePending(action: FakeAction, ids: string[]) {
  pending.set(action.pathPrefix, [...new Set([...(pending.get(action.pathPrefix) ?? []), ...ids])])
}

async function removePending(action: FakeAction, add: string[] = []) {
  const ids = [...new Set([...(pending.get(action.pathPrefix) ?? []), ...add])]
  const left: string[] = []
  let failure: unknown = null
  let next = 0
  try {
    for (; next < ids.length; next++) {
      action.check()
      try {
        await deleteWatch(ids[next])
        watchList.value = watchList.value.filter((watch) => watch.id !== ids[next])
      } catch (err) {
        left.push(ids[next])
        failure ??= err
      }
    }
    action.check()
  } finally {
    pending.set(action.pathPrefix, [...left, ...ids.slice(next)])
  }
  if (failure) throw failure
}

const watches = {
  available: ref(true),
  creating: ref(false),
  deletingIds: ref<string[]>([]),
  ensureLoaded: vi.fn(async () => undefined),
  createWatch,
  deleteWatch,
  findWatch: (pathPrefix: string) => watchList.value.find((w) => w.path_prefix === pathPrefix),
  removePending,
  notePending,
  startAction,
}

const WatchButton = compileClientComponent(new URL('./WatchButton.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogClose.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/NodeLabel.vue': moduleDefault(NodeLabelStub),
  '@/components/ui/Popover.vue': moduleDefault(PopoverStub),
  '@/components/ui/Tooltip.vue': moduleDefault(TooltipStub),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useAruna': {
    useAruna: () => ({
      myGroups: ref([{ id: 'g1', name: 'Reef survey' }]),
      discoverableGroups: ref([]),
      listSyncRelationships,
    }),
  },
  '@/composables/useWatches': { useWatches: () => watches },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      isLocalNode: (id: string) => id === 'n1',
      nodeById: (id: string) => (id === 'n2' ? { apiBase: 'https://n2/api/v1' } : id === 'n3' ? { apiBase: null } : null),
    }),
  },
  '@/lib/api': Api,
  '@/lib/watches': Watches,
  '@/lib/sync': Sync,
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/utils': Utils,
})

function bucketProps(over: Record<string, unknown> = {}) {
  return {
    surface: 'bucket',
    pathPrefix: 's3/g1/n1/reef/raw/',
    resourceLabel: 'reef/raw/',
    groupId: 'g1',
    ...over,
  }
}

function datasetProps(over: Record<string, unknown> = {}) {
  return {
    surface: 'dataset',
    pathPrefix: 'meta/g1/surveys/reef',
    resourceLabel: 'surveys/reef',
    groupId: 'g1',
    ...over,
  }
}

function submit(root: HostNode, label: string): HostNode {
  const matches = nodes(root).filter(
    (node) => node.kind === 'element' && node.tag === 'button' && content(node).trim().startsWith(label),
  )
  const last = matches[matches.length - 1]
  if (!last) throw new Error(`No button labelled ${label}`)
  return last
}

beforeEach(() => {
  pending.clear()
  epoch.value = 0
  outgoing.value = []
  watchList.value = []
  watches.available.value = true
  createWatch.mockClear()
  deleteWatch.mockReset()
  createWatch.mockResolvedValue({ id: 'w1', path_prefix: '', events: [], created_at_ms: 0 })
  listSyncRelationships.mockClear()
})

describe('watch dialog on a bucket folder', () => {
  it('names the folder, its node and the applicable events', async () => {
    const { root } = await mountApp(WatchButton, { props: bucketProps() })
    const text = content(root)

    expect(text).toContain('Watch this folder')
    expect(text).toContain('New uploads to reef/raw/ on')
    expect(text).toContain('node n1')
    expect(text).toContain('Data uploaded')
    expect(text).toContain('Sync completed')
    expect(text).toContain('Sync failed')
    expect(text).not.toContain('Dataset created')
  })

  it('disables the sync kinds with a reason outside a sync source', async () => {
    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    expect(content(root)).toContain('This folder is not the source of a sync')
    expect(input(root, 'value', 'sync_completed').props.disabled).toBe(true)
    expect(input(root, 'value', 'sync_failed').props.disabled).toBe(true)
    expect(input(root, 'value', 'data_uploaded').props.disabled).toBe(false)
  })

  it('offers the sync kinds once the folder is a sync source', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]

    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    expect(listSyncRelationships).toHaveBeenCalledWith({ bucket: 'reef', direction: 'out' }, {})
    expect(content(root)).not.toContain('This folder is not the source of a sync')
    expect(input(root, 'value', 'sync_completed').props.disabled).toBe(false)
  })

  it('ignores a sync of the whole bucket or of another folder', async () => {
    outgoing.value = [
      { id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef' },
      { id: 'rel-2', source: 'arn:aruna:r1:n1:s3/reef/processed/' },
    ]

    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    expect(content(root)).toContain('This folder is not the source of a sync')
    expect(input(root, 'value', 'sync_completed').props.disabled).toBe(true)
  })

  it('keeps a failed relationship lookup apart from no sync', async () => {
    listSyncRelationships.mockRejectedValueOnce(new Error('unreachable'))

    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    expect(content(root)).toContain('Could not check for a sync')
    expect(content(root)).not.toContain('This folder is not the source of a sync')
    expect(input(root, 'value', 'sync_completed').props.disabled).toBe(true)
  })

  it('asks the node that holds the bucket, and cannot check one without an API URL', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    const remote = await mountApp(WatchButton, { props: bucketProps({ pathPrefix: 's3/g1/n2/reef/raw/' }) })
    expect(listSyncRelationships).toHaveBeenCalledWith({ bucket: 'reef', direction: 'out' }, { baseUrl: 'https://n2/api/v1' })
    expect(input(remote.root, 'value', 'sync_completed').props.disabled).toBe(false)

    listSyncRelationships.mockClear()
    const silent = await mountApp(WatchButton, { props: bucketProps({ pathPrefix: 's3/g1/n3/reef/raw/' }) })
    expect(listSyncRelationships).not.toHaveBeenCalled()
    expect(content(silent.root)).toContain('Could not check for a sync')
  })
})

describe('watch dialog on a dataset path', () => {
  it('promises new datasets under the path, not edits', async () => {
    const { root } = await mountApp(WatchButton, { props: datasetProps() })
    const text = content(root)

    expect(text).toContain('Watch this path for new datasets')
    expect(text).toContain('New datasets under Reef survey / surveys/reef')
    expect(text).toContain('It does not notify you about edits to this dataset.')
    expect(text).toContain('Dataset created')
    expect(text).not.toContain('Data uploaded')
    expect(text).not.toContain('Sync completed')
    expect(listSyncRelationships).not.toHaveBeenCalled()
  })
})

describe('watch dialog copy and refusals', () => {
  it('states delivery, retention and how to stop on both surfaces', async () => {
    const folder = await mountApp(WatchButton, { props: bucketProps() })
    const dataset = await mountApp(WatchButton, { props: datasetProps() })

    expect(content(folder.root)).toContain(Watches.WATCH_DELIVERY_NOTE)
    expect(content(dataset.root)).toContain(Watches.WATCH_DELIVERY_NOTE)
    expect(Watches.WATCH_DELIVERY_NOTE).toContain('In-app only. Kept for 30 days. Delivery stops if read access ends')
    expect(Watches.WATCH_DELIVERY_NOTE).toContain('Kept for 30 days')
  })

  it('reports a refused create inside the dialog', async () => {
    createWatch.mockRejectedValueOnce(new Api.ApiError(403, 'Forbidden'))
    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    await click(submit(root, 'Watch'))

    expect(content(root)).toContain('You need read access to watch this')
    expect(watches.available.value).toBe(true)
  })

  it('shows the message of any other failure', async () => {
    createWatch.mockRejectedValueOnce(new Api.ApiError(409, 'You already hold 50 watches'))
    const { root } = await mountApp(WatchButton, { props: bucketProps() })

    await click(submit(root, 'Watch'))

    expect(content(root)).toContain('You already hold 50 watches')
  })
})

describe('watch button without a usable prefix', () => {
  it('stays visible and asks for a group', async () => {
    const { root } = await mountApp(WatchButton, {
      props: bucketProps({ pathPrefix: '', groupId: null }),
    })

    const trigger = submit(root, 'Watch')

    expect(content(root)).toContain('Pick a group to watch this folder')
    expect(trigger.props).toHaveProperty('disabled')
    expect(trigger.props.title).toBe('Pick a group to watch this folder')
  })

  it('names the unresolved node when the group is known', async () => {
    const { root } = await mountApp(WatchButton, { props: bucketProps({ pathPrefix: '' }) })

    expect(content(root)).toContain('Uploads to this node cannot be watched from here')
  })

  it('says why a dataset without a path cannot be watched', async () => {
    const { root } = await mountApp(WatchButton, { props: datasetProps({ pathPrefix: '' }) })

    expect(content(root)).toContain('This dataset has no catalog path to watch yet')
  })
})

describe('watch bell on a bucket folder', () => {
  it('offers the events in a popover with Cancel and Watch', async () => {
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    const text = content(root)

    expect(text).toContain('Watch this folder')
    expect(text).toContain('Notify me about')
    expect(text).toContain('Data uploaded')
    expect(text).toContain('Cancel')
    expect(text).not.toContain('Stop watching')

    await click(submit(root, 'Watch'))
    expect(createWatch).toHaveBeenCalledWith('s3/g1/n1/reef/raw/', ['data_uploaded'], expect.anything())
  })

  it('edits the events of a watch by creating the new one before removing the old', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [{ id: 'old', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 0 }]
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })

    expect(content(root)).toContain('Watching this folder')
    // The box carries v-model, which listens for change on the element itself.
    const sync = Object.assign(input(root, 'value', 'sync_failed'), { checked: true, _value: 'sync_failed' })
    for (const listener of sync.listeners.get('change') ?? []) listener({ target: sync })
    await click(submit(root, 'Save'))

    expect(createWatch).toHaveBeenCalledWith('s3/g1/n1/reef/raw/', ['data_uploaded', 'sync_failed'], expect.anything())
    expect(deleteWatch).toHaveBeenCalledWith('old')
    expect(createWatch.mock.invocationCallOrder[0]).toBeLessThan(deleteWatch.mock.invocationCallOrder[0])
  })

  it('finishes the old watch before a second edit creates another one', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [{ id: 'a', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 0 }]
    let made = 0
    createWatch.mockImplementation(async (pathPrefix: string, events: string[]) => {
      const created = { id: made++ ? 'c' : 'b', path_prefix: pathPrefix, events, created_at_ms: made }
      watchList.value = [created, ...watchList.value]
      return created
    })
    deleteWatch.mockRejectedValueOnce(new Error('inbox holder unavailable'))
    const toggle = async (root: HostNode, kind: string, checked: boolean) => {
      const box = Object.assign(input(root, 'value', kind), { checked, _value: kind })
      for (const listener of box.listeners.get('change') ?? []) listener({ target: box })
    }

    // A to B: B is created, deleting A fails and A stays pending.
    const first = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    await toggle(first.root, 'sync_failed', true)
    await click(submit(first.root, 'Save'))
    expect(content(first.root)).toContain('inbox holder unavailable')
    first.app.unmount()

    // Mounted again, B to C: A goes first, then C replaces B.
    const second = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    await toggle(second.root, 'sync_completed', true)
    await click(submit(second.root, 'Save'))

    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['a', 'a', 'b'])
    expect(createWatch).toHaveBeenCalledTimes(2)
    expect(watchList.value.map((watch) => watch.id)).toEqual(['c'])
  })

  it('ignores a second Save while the first one still cleans up', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [
      { id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 },
      { id: 'a', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 0 },
    ]
    pending.set('s3/g1/n1/reef/raw/', ['a'])
    let finishA: () => void = () => undefined
    deleteWatch.mockImplementation((id: string) =>
      id === 'a' ? new Promise<undefined>((resolve) => (finishA = () => resolve(undefined))) : Promise.resolve(undefined),
    )
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    const box = Object.assign(input(root, 'value', 'sync_failed'), { checked: true, _value: 'sync_failed' })
    for (const listener of box.listeners.get('change') ?? []) listener({ target: box })

    const first = click(submit(root, 'Save'))
    const second = click(submit(root, 'Save'))
    await flush()
    expect(submit(root, 'Save').props.disabled).toBe(true)
    finishA()
    await Promise.all([first, second])

    expect(createWatch).toHaveBeenCalledTimes(1)
    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
  })

  it('creates nothing when the session changes during the last pending delete', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [{ id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 }]
    pending.set('s3/g1/n1/reef/raw/', ['a'])
    let finishA: () => void = () => undefined
    deleteWatch.mockImplementation((id: string) =>
      id === 'a' ? new Promise<undefined>((resolve) => (finishA = () => resolve(undefined))) : Promise.resolve(undefined),
    )
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    const box = Object.assign(input(root, 'value', 'sync_failed'), { checked: true, _value: 'sync_failed' })
    for (const listener of box.listeners.get('change') ?? []) listener({ target: box })

    const saving = click(submit(root, 'Save'))
    await flush()
    epoch.value += 1
    finishA()
    await saving

    expect(createWatch).not.toHaveBeenCalled()
    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['a'])
    expect(content(root)).toContain('The API session changed.')
  })

  it('keeps the replaced watch pending when the session changes during the create', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [{ id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 }]
    createWatch.mockImplementationOnce(async (pathPrefix: string, events: string[]) => {
      epoch.value += 1
      return { id: 'c', path_prefix: pathPrefix, events, created_at_ms: 2 }
    })
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })
    const box = Object.assign(input(root, 'value', 'sync_failed'), { checked: true, _value: 'sync_failed' })
    for (const listener of box.listeners.get('change') ?? []) listener({ target: box })

    await click(submit(root, 'Save'))

    expect(deleteWatch).not.toHaveBeenCalled()
    expect(pending.get('s3/g1/n1/reef/raw/')).toEqual(['b'])
    expect(content(root)).toContain('The API session changed.')
  })

  it('saves nothing in a folder opened during the cleanup', async () => {
    outgoing.value = [{ id: 'rel-1', source: 'arn:aruna:r1:n1:s3/reef/raw/' }]
    watchList.value = [
      { id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 },
      { id: 'n', path_prefix: 's3/g1/n1/reef/next/', events: ['data_uploaded'], created_at_ms: 2 },
    ]
    pending.set('s3/g1/n1/reef/raw/', ['a'])
    let finishA: () => void = () => undefined
    deleteWatch.mockImplementation((id: string) =>
      id === 'a' ? new Promise<undefined>((resolve) => (finishA = () => resolve(undefined))) : Promise.resolve(undefined),
    )
    const pathPrefix = ref('s3/g1/n1/reef/raw/')
    const host = defineComponent({ setup: () => () => h(WatchButton, bucketProps({ bell: true, pathPrefix: pathPrefix.value })) })
    const { root } = await mountApp(host)
    const box = Object.assign(input(root, 'value', 'sync_failed'), { checked: true, _value: 'sync_failed' })
    for (const listener of box.listeners.get('change') ?? []) listener({ target: box })

    const saving = click(submit(root, 'Save'))
    await flush()
    pathPrefix.value = 's3/g1/n1/reef/next/'
    await flush()
    finishA()
    await saving

    expect(createWatch).not.toHaveBeenCalled()
    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['a'])
    expect(content(root)).toContain('The folder changed. Nothing was saved.')
  })

  it('stops a Stop when the session changes during its delete', async () => {
    watchList.value = [{ id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 }]
    pending.set('s3/g1/n1/reef/raw/', ['a'])
    let finishB: () => void = () => undefined
    deleteWatch.mockImplementation((id: string) =>
      id === 'b' ? new Promise<undefined>((resolve) => (finishB = () => resolve(undefined))) : Promise.resolve(undefined),
    )
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })

    const stopping = click(submit(root, 'Stop watching'))
    await flush()
    epoch.value += 1
    finishB()
    await stopping

    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['b'])
    expect(pending.get('s3/g1/n1/reef/raw/')).toEqual(['a'])
    expect(content(root)).toContain('The API session changed.')
  })

  it('stops the current watch and every pending old one, keeping a failed one', async () => {
    watchList.value = [
      { id: 'b', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 1 },
      { id: 'a', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 0 },
    ]
    pending.set('s3/g1/n1/reef/raw/', ['a'])
    deleteWatch.mockImplementation(async (id: string) => {
      if (id === 'a') throw new Error('inbox holder unavailable')
    })
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })

    await click(submit(root, 'Stop watching'))

    expect(deleteWatch.mock.calls.map(([id]) => id)).toEqual(['b', 'a'])
    expect(pending.get('s3/g1/n1/reef/raw/')).toEqual(['a'])
    expect(content(root)).toContain('inbox holder unavailable')
  })

  it('stops watching from the popover', async () => {
    watchList.value = [{ id: 'old', path_prefix: 's3/g1/n1/reef/raw/', events: ['data_uploaded'], created_at_ms: 0 }]
    const { root } = await mountApp(WatchButton, { props: bucketProps({ bell: true }) })

    await click(submit(root, 'Stop watching'))

    expect(deleteWatch).toHaveBeenCalledWith('old', expect.anything())
    expect(createWatch).not.toHaveBeenCalled()
  })
})
