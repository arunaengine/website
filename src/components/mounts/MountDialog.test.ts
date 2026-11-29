import { defineComponent, h, reactive, ref, type Component } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import * as Commands from '@/lib/mounts/commands'
import * as Rules from '@/lib/mounts/rules'
import * as Utils from '@/lib/utils'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Toggle = defineComponent({ props: ['modelValue', 'options'], setup: (props, { attrs }) => () => h('nav', attrs, (props.options as Array<{ label: string }>).map((option) => option.label).join('|')) })
const shownSteps: Array<Record<string, unknown>> = []
const handles: { askKey?: () => void; created?: (made: { accessKeyId: string; secret: string }) => void } = {}
const Tunnel = defineComponent({
  props: ['system', 'api', 'nodeId', 'bucket', 'prefix', 'readOnly', 'keyOptions', 'keyId', 'blocked', 'readable', 'offerKey'],
  emits: ['create-key'],
  setup: (props, { emit }) => {
    handles.askKey = () => emit('create-key')
    return () => (shownSteps.push({ ...props }), h('ol', { 'data-tunnel': '1' }))
  },
})
const CreateKey = defineComponent({
  props: ['open', 'create'],
  emits: ['created'],
  setup: (props, { emit }) => {
    handles.created = (made) => emit('created', made)
    return () => h('dialog', { 'data-create-key': props.open ? 'open' : 'closed' })
  },
})

const smbTunnelEnabled = vi.fn()
const listHosts = vi.fn()
const listDeviceCredentials = vi.fn()
const getBucketDistribution = vi.fn()
const api = {
  ApiError,
  createMount: vi.fn(),
  getBucketDistribution,
  listHosts,
  listMounts: vi.fn(async () => ({ items: [], next_cursor: null })),
  readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items,
  smbTunnelEnabled,
}
const sessionEpoch = ref(1)
const roles = ref<Array<{ permissions: Record<string, string> }>>([])
const features = reactive<Record<string, 'on' | 'off' | 'unknown'>>({})
const featureRead = ref<'idle' | 'loading' | 'ready' | 'failed' | 'absent'>('ready')
const ui = (name: string, component: Component = Plain('div')) => [`@/components/ui/${name}.vue`, moduleDefault(component)] as const

const Dialog = compileClientComponent(new URL('./MountDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries([
    ui('Button', Plain('button')),
    ui('CopyButton', Empty),
    ui('Dialog'),
    ui('DialogContent'),
    ui('DialogFooter'),
    ui('DialogHeader'),
    ui('DialogTitle'),
    ui('Input', Plain('input')),
    ui('Notice', Plain('aside')),
    ui('OptionToggle', Toggle),
    ui('Select', Plain('select')),
    ui('Spinner', Empty),
  ]),
  '@/components/desktop/CreateKeyDialog.vue': moduleDefault(CreateKey),
  '@/components/mounts/CommandBox.vue': moduleDefault(Empty),
  '@/components/mounts/EnrollDialog.vue': moduleDefault(Empty),
  '@/components/mounts/JupyterSteps.vue': moduleDefault(Empty),
  '@/components/mounts/MountStep.vue': moduleDefault(Plain('li')),
  '@/components/mounts/NfsSteps.vue': moduleDefault(Empty),
  '@/components/mounts/TunnelSteps.vue': moduleDefault(Tunnel),
  '@/components/settings/nodeLists': {
    useListNodes: () => ref([{ nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }]),
  },
  '@/composables/aruna/effectiveFeatures': { loadFeatures: vi.fn(async () => {}), featureInEffect: (key: string) => features[key] ?? 'unknown', featureLoad: () => featureRead.value },
  '@/composables/useAllBuckets': { useAllBuckets: () => ({ hits: ref([]), loading: ref(false), error: ref(null) }) },
  '@/composables/useAruna': {
    useAruna: () => ({
      userInfo: ref({ realm: { realm_id: 'r' }, groups: [{ group_id: 'g1', get roles() { return roles.value } }] }),
      myGroups: ref([{ id: 'g1', name: 'Lab' }]),
      currentUser: ref({ id: 'u1' }),
      sessionEpoch,
    }),
  },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useWorkflowCatalog': { writesInGroup: () => true },
  '@/lib/api': api,
  '@/lib/deviceApi': { createDeviceCredential: vi.fn(), listDeviceCredentials },
  '@/lib/groupAdmin': { ownRolesWrite: () => false },
  '@/lib/mounts/commands': Commands,
  '@/lib/mounts/rules': Rules,
  '@/lib/utils': Utils,
  '@/lib/keyNames': { keyNames: () => ({}) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

// The dialog under a host whose state the test changes, as the bucket page would.
const state = reactive({ open: true, target: { bucket: 'plant-raw', nodeId: 'n2', groupId: 'g1', prefix: 'reads', distributed: false, locked: false } })
const Host = defineComponent(() => () => h(Dialog, { ...state }))
const key = (id: string) => ({ access_key_id: id, group_id: 'g1', status: 'active', path_restrictions: [], expires_at: null, issued_by: 'n2' })
const settle = async () => {
  for (let index = 0; index < 10; index++) await flush()
}
const labelled = (root: HostNode, label: string) => nodes(root).find((node) => node.props['aria-label'] === label)
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' }, localStorage: undefined })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })
  state.open = true
  state.target = { ...state.target, prefix: 'reads' }
  sessionEpoch.value = 1
  roles.value = [{ permissions: { '/r/g/g1/**': 'WRITE' } }]
  for (const name of Object.keys(features)) delete features[name]
  featureRead.value = 'ready'
  getBucketDistribution.mockReset().mockRejectedValue(new ApiError(404, 'not distributed'))
  shownSteps.length = 0
  smbTunnelEnabled.mockReset().mockResolvedValue(true)
  listHosts.mockReset().mockResolvedValue({ items: [], next_cursor: null })
  listDeviceCredentials.mockReset().mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

describe('mount as folder', () => {
  it('offers aruna-cli over the HTTPS tunnel of the node that holds the bucket first, on Linux too', async () => {
    const mounted = await mountApp(Host)
    await settle()

    expect(smbTunnelEnabled).toHaveBeenCalledWith({ baseUrl: 'https://node-b.test/api/v1', token: 't' }, expect.any(AbortSignal))
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    expect(shownSteps.at(-1)).toMatchObject({ system: 'linux', api: 'https://node-b.test/api/v1', nodeId: 'n2', bucket: 'plant-raw', prefix: 'reads', readOnly: false, blocked: null })
    expect(content(mounted.root)).not.toContain('Enrolled computer')
    expect(content(mounted.root)).not.toContain('Create mount')
    mounted.app.unmount()
  })

  it('leaves the tunnel out where the node does not take it, and keeps the direct way', async () => {
    smbTunnelEnabled.mockResolvedValue(false)
    const mounted = await mountApp(Host)
    await settle()

    expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()
    expect(nodes(mounted.root).some((node) => node.props['data-tunnel'])).toBe(false)
    expect(content(mounted.root)).toContain('Direct NFS')
    expect(content(mounted.root)).toContain('Enrolled computer')
    mounted.app.unmount()
  })

  it('says an unanswered probe is not confirmed and asks again on request', async () => {
    smbTunnelEnabled.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true)
    const mounted = await mountApp(Host)
    await settle()
    expect(content(mounted.root)).toContain('Whether Node B takes aruna-cli over HTTPS is not confirmed.')
    expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()

    const again = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Try again'))!
    ;(again.props.onClick as () => void)()
    await settle()
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    mounted.app.unmount()
  })

  it('keeps a confirmed tunnel when the computers of the node cannot be read', async () => {
    listHosts.mockRejectedValue(new ApiError(503, 'down'))
    const mounted = await mountApp(Host)
    await settle()
    expect(content(mounted.root)).toContain('The keys and computers of Node B are unknown.')
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    mounted.app.unmount()
  })

  it('drops the answers of an older account and aborts its reads', async () => {
    const first = deferred<boolean>()
    smbTunnelEnabled.mockReturnValueOnce(first.promise).mockResolvedValueOnce(false)
    listDeviceCredentials.mockResolvedValueOnce([key('AK-OLD')]).mockResolvedValueOnce([])
    const mounted = await mountApp(Host)
    await settle()
    expect((labelled(mounted.root, 'S3 key')!.props.options as Array<{ value: string }>).map((option) => option.value)).toEqual(['AK-OLD'])

    sessionEpoch.value = 2
    await settle()
    expect((smbTunnelEnabled.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)
    first.resolve(true)
    await settle()
    expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()
    expect(labelled(mounted.root, 'S3 key')).toBeUndefined()
    expect(content(mounted.root)).toContain('and you have none')

    state.open = false
    await settle()
    expect((smbTunnelEnabled.mock.calls[1]![1] as AbortSignal).aborted).toBe(true)
    mounted.app.unmount()
  })

  it('leaves the automatic key out when S3 keys are off, and reads folder rights for read only', async () => {
    features['s3-keys'] = 'off'
    roles.value = [{ permissions: { '/r/g/g1/data/n2/plant-raw/**': 'READ' } }]
    const mounted = await mountApp(Host)
    await settle()
    expect(shownSteps.at(-1)).toMatchObject({ readOnly: true, blocked: 'S3 keys are off for Lab on Node B, so aruna-cli cannot make its temporary key.' })
    expect(content(mounted.root)).toContain('You may only read this folder of Lab.')
    mounted.app.unmount()
  })

  it('waits for the bucket and the key policy before it shows the automatic steps', async () => {
    const answer = deferred<never>()
    getBucketDistribution.mockReturnValueOnce(answer.promise)
    featureRead.value = 'loading'
    const mounted = await mountApp(Host)
    await settle()
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    expect(content(mounted.root)).toContain('Reading what Node B allows for this folder…')
    expect(shownSteps).toEqual([])

    answer.promise.catch(() => {})
    getBucketDistribution.mockClear()
    mounted.app.unmount()
  })

  it('shows the secret of a key made from the tunnel fallback, and offers a key only where S3 keys are on', async () => {
    features['s3-keys'] = 'on'
    state.target = { ...state.target, prefix: 'QC [reviewed]' }
    const mounted = await mountApp(Host)
    await settle()
    expect(shownSteps.at(-1)).toMatchObject({ offerKey: true, readable: true })

    handles.askKey!()
    await settle()
    expect(nodes(mounted.root).find((node) => node.props['data-create-key'])!.props['data-create-key']).toBe('open')
    listDeviceCredentials.mockResolvedValue([key('AK9')])
    handles.created!({ accessKeyId: 'AK9', secret: 'S3CRET-ONCE' })
    await settle()
    expect(content(mounted.root)).toContain('Your new key is ready. Copy the secret now.')
    expect(content(mounted.root)).toContain('S3CRET-ONCE')
    expect(shownSteps.at(-1)).toMatchObject({ keyId: 'AK9' })
    mounted.app.unmount()

    features['s3-keys'] = 'unknown'
    const unknown = await mountApp(Host)
    await settle()
    expect(shownSteps.at(-1)?.offerKey).toBe(false)
    unknown.app.unmount()
    featureRead.value = 'absent'
    const older = await mountApp(Host)
    await settle()
    expect(shownSteps.at(-1)?.offerKey).toBe(true)
    older.app.unmount()
  })

  it('says that direct SMB is not checked on the node', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)' })
    smbTunnelEnabled.mockResolvedValue(false)
    const mounted = await mountApp(Host)
    await settle()
    expect(content(mounted.root)).toContain('Whether Node B serves SMB directly is not checked here.')
    mounted.app.unmount()
  })

  it('explains that a folder name outside the key scope needs a long-lived key', async () => {
    state.target = { ...state.target, prefix: 'QC [reviewed]' }
    const mounted = await mountApp(Host)
    await settle()
    expect(shownSteps.at(-1)?.blocked).toBe('aruna-cli cannot make a temporary key for a folder name with ?, *, [, ], { or }.')
    mounted.app.unmount()
  })
})
