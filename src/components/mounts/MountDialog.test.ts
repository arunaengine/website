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
type Made = { access_key_id: string; access_secret: string }
const handles: { askKey?: () => void; created?: (made: { accessKeyId: string; secret: string }) => void; create?: (groupId: string, seconds: number) => Promise<Made> } = {}
const Tunnel = defineComponent({
  props: ['system', 'api', 'nodeId', 'bucket', 'prefix', 'readOnly', 'smbReadOnly', 'smbReadOnlyReason', 'keyOptions', 'keyId', 'blocked', 'readable', 'smb', 'smbPending', 'offerKey'],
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
    // The dialog makes the key through the function it is given, as CreateKeyDialog does.
    handles.create = (groupId, seconds) => (props.create as (groupId: string, seconds: number) => Promise<Made>)(groupId, seconds)
    return () => h('dialog', { 'data-create-key': props.open ? 'open' : 'closed' })
  },
})

const smbTunnelEnabled = vi.fn()
const listHosts = vi.fn()
const listDeviceCredentials = vi.fn()
const createDeviceCredential = vi.fn()
const reloadFeatures = vi.fn(async () => {})
const getBucketDistribution = vi.fn()
const getBucketEncryption = vi.fn()
const api = {
  ApiError,
  createMount: vi.fn(),
  getBucketDistribution,
  getBucketEncryption,
  listHosts,
  listMounts: vi.fn(async () => ({ items: [] as unknown[], next_cursor: null })),
  readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items,
  smbTunnelEnabled,
}
const sessionEpoch = ref(1)
const nodeB = { nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }
const nodeList = ref([nodeB])
const roles = ref<Array<{ permissions: Record<string, string> }>>([])
const features = reactive<Record<string, 'on' | 'off' | 'unknown'>>({})
const featureRead = ref<'idle' | 'loading' | 'ready' | 'failed' | 'absent'>('ready')
const ui = (name: string, component: Component = Plain('div')) => [`@/components/ui/${name}.vue`, moduleDefault(component)] as const

const bucketHits = ref<Array<{ bucket: string; node_id: string; group_id: string; set_id?: string }>>([])
const bucketsMore = ref(false)
const loadMoreBuckets = vi.fn(async () => {
  bucketHits.value = [...bucketHits.value, { bucket: 'later', node_id: 'n3', group_id: 'g1' }]
  bucketsMore.value = false
})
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
    ui('SearchableSelect', Plain('select')),
    ui('Spinner', Empty),
  ]),
  '@/components/desktop/CreateKeyDialog.vue': moduleDefault(CreateKey),
  '@/components/mounts/CommandBox.vue': moduleDefault(Empty),
  '@/components/mounts/EnrollDialog.vue': moduleDefault(Empty),
  '@/components/mounts/JupyterSteps.vue': moduleDefault(Empty),
  '@/components/mounts/MountStep.vue': moduleDefault(Plain('li')),
  '@/components/mounts/NfsSteps.vue': moduleDefault(defineComponent({ props: ['mount'], setup: (props) => () => h('section', { 'data-mount': (props.mount as { mount_id: string }).mount_id }) })),
  '@/components/mounts/TunnelSteps.vue': moduleDefault(Tunnel),
  '@/components/settings/nodeLists': { useListNodes: () => nodeList },
  '@/composables/aruna/effectiveFeatures': { loadFeatures: vi.fn(async () => {}), featureInEffect: (key: string) => features[key] ?? 'unknown', featureLoad: () => featureRead.value, reloadFeatures },
  '@/composables/useBucketCount': await import('@/composables/useBucketCount'),
  '@/composables/useAllBuckets': { useAllBuckets: () => ({ hits: bucketHits, loading: ref(false), error: ref(null), more: bucketsMore, loadMore: loadMoreBuckets }) },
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
  '@/lib/deviceApi': { createDeviceCredential, listDeviceCredentials },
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
const key = (id: string, groupId = 'g1') => ({ access_key_id: id, group_id: groupId, status: 'active', path_restrictions: [], expires_at: null, issued_by: 'n2' })
const settle = async () => {
  for (let index = 0; index < 10; index++) await flush()
}
const labelled = (root: HostNode, label: string) => nodes(root).find((node) => node.props['aria-label'] === label)
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
// Every dialog of a test ends with it, so a failed test never answers for the next one.
const opened: Array<{ app: { unmount: () => void } }> = []
async function open() {
  const mounted = await mountApp(Host)
  opened.push(mounted)
  await settle()
  return mounted
}
const tryAgain = (root: HostNode, text: string) => {
  const notice = nodes(root).find((node) => node.tag === 'aside' && content(node).includes(text))!
  return nodes(notice).find((node) => node.tag === 'button')!.props.onClick as () => void
}

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' }, localStorage: undefined })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })
  state.open = true
  state.target = { ...state.target, nodeId: 'n2', groupId: 'g1', prefix: 'reads' }
  nodeList.value = [nodeB]
  sessionEpoch.value = 1
  roles.value = [{ permissions: { '/r/g/g1/**': 'WRITE' } }]
  for (const name of Object.keys(features)) delete features[name]
  features['s3-keys'] = 'on'
  featureRead.value = 'ready'
  reloadFeatures.mockClear()
  getBucketDistribution.mockReset().mockRejectedValue(new ApiError(404, 'not distributed'))
  getBucketEncryption.mockReset().mockResolvedValue({ mode: 'off' })
  shownSteps.length = 0
  smbTunnelEnabled.mockReset().mockResolvedValue(true)
  listHosts.mockReset().mockResolvedValue({ items: [], next_cursor: null })
  listDeviceCredentials.mockReset().mockResolvedValue([])
  createDeviceCredential.mockReset()
})
afterEach(() => {
  for (const mounted of opened.splice(0)) mounted.app.unmount()
  vi.unstubAllGlobals()
})

describe('mount as folder', () => {
  it('offers aruna-cli over the HTTPS tunnel of the node that holds the bucket first, on Linux too', async () => {
    const mounted = await open()
    expect(smbTunnelEnabled).toHaveBeenCalledWith({ baseUrl: 'https://node-b.test/api/v1', token: 't' }, expect.any(AbortSignal))
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    expect(shownSteps.at(-1)).toMatchObject({ system: 'linux', api: 'https://node-b.test/api/v1', nodeId: 'n2', bucket: 'plant-raw', prefix: 'reads', readOnly: false, blocked: null, smb: true })
    expect(content(mounted.root)).not.toContain('Enrolled computer')
    expect(content(mounted.root)).not.toContain('Create mount')
  })

  it('leaves the tunnel out where the node does not take it, and keeps the direct way', async () => {
    smbTunnelEnabled.mockResolvedValue(false)
    const mounted = await open()
    expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()
    expect(nodes(mounted.root).some((node) => node.props['data-tunnel'])).toBe(false)
    expect(content(mounted.root)).toContain('Direct NFS')
    expect(content(mounted.root)).toContain('Enrolled computer')
  })

  it('offers Cloud Files on Windows when the node does not take the SMB tunnel', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    smbTunnelEnabled.mockResolvedValue(false)
    featureRead.value = 'loading'
    const mounted = await open()
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct SMB')
    expect(content(mounted.root)).toContain('Cloud Files reads through the HTTPS address of Node B.')
    expect(shownSteps.at(-1)).toMatchObject({ system: 'windows', smb: false })
  })

  it('keeps Cloud Files for a spread bucket on Windows and blocks only SMB and NFS', async () => {
    getBucketDistribution.mockResolvedValue({ set_id: 's1' })
    state.target = { ...state.target, distributed: true }
    try {
      const mounted = await open()
      expect(content(mounted.root)).toContain('Only aruna-cli with Cloud Files on Windows mounts it.')
      expect(content(mounted.root)).not.toContain('Nothing here would work for it.')
      expect(getBucketDistribution).toHaveBeenCalled()
      const choose = labelled(mounted.root, 'Where you work')!.props['onUpdate:modelValue'] as (value: string) => void
      choose('windows')
      await settle()
      expect(content(mounted.root)).not.toContain('spread over several nodes')
      expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()
      expect(content(mounted.root)).toContain('Cloud Files reads through the HTTPS address of Node B.')
      expect(shownSteps.at(-1)).toMatchObject({ system: 'windows', bucket: 'plant-raw', smb: false, smbPending: false })
      expect(listDeviceCredentials).not.toHaveBeenCalled()
      choose('mac')
      await settle()
      expect(content(mounted.root)).toContain('Only aruna-cli with Cloud Files on Windows mounts it.')
    } finally {
      state.target = { ...state.target, distributed: false }
    }
  })

  it('says an unanswered probe is not confirmed and asks again on request', async () => {
    smbTunnelEnabled.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true)
    const mounted = await open()
    expect(content(mounted.root)).toContain('Whether Node B takes aruna-cli over HTTPS is not confirmed.')
    expect(labelled(mounted.root, 'Way to connect')).toBeUndefined()

    const again = nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Try again'))!
    ;(again.props.onClick as () => void)()
    await settle()
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
  })

  it('shows the tunnel steps with the keys while the computers wait, and keeps the keys when they fail', async () => {
    listDeviceCredentials.mockResolvedValue([key('AK1')])
    listHosts.mockReturnValueOnce(new Promise(() => {}))
    const waiting = await open()
    expect(shownSteps.at(-1)).toMatchObject({ keyOptions: [expect.objectContaining({ value: 'AK1' })], blocked: null })
    waiting.app.unmount()
    opened.length = 0

    listHosts.mockRejectedValue(new ApiError(503, 'down'))
    shownSteps.length = 0
    const failed = await open()
    expect(shownSteps.at(-1)).toMatchObject({ keyOptions: [expect.objectContaining({ value: 'AK1' })] })
    expect(content(failed.root)).not.toContain('Your keys of Node B are unknown.')
  })

  it('drops the answers of an older account and aborts its reads', async () => {
    const first = deferred<boolean>()
    smbTunnelEnabled.mockReturnValueOnce(first.promise).mockResolvedValueOnce(false)
    listDeviceCredentials.mockResolvedValueOnce([key('AK-OLD')]).mockResolvedValueOnce([])
    const mounted = await open()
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
  })

  it('leaves the automatic key out when S3 keys are off, and reads folder rights for read only', async () => {
    features['s3-keys'] = 'off'
    roles.value = [{ permissions: { '/r/g/g1/data/n2/plant-raw/**': 'READ' } }]
    const mounted = await open()
    expect(shownSteps.at(-1)).toMatchObject({ readOnly: true, blocked: 'S3 keys are off for Lab on Node B, so aruna-cli cannot make its temporary key.' })
    expect(content(mounted.root)).toContain('You may only read this folder of Lab.')
  })

  it('mounts read only while folder rights cannot be read here, whatever else the group allows', async () => {
    roles.value = [{ permissions: { '/r/g/g1/**': 'WRITE', '/r/g/g1/data/n2/{plant-raw,other}/**': 'DENY' } }]
    const mounted = await open()
    expect(shownSteps.at(-1)).toMatchObject({ readOnly: true })
    expect(content(mounted.root)).toContain('Your rights on this folder of Lab are not known here, so it mounts read only.')
    expect(labelled(mounted.root, 'Access')).toBeUndefined()
  })

  it('says a key policy it could not read, keeps the automatic key out and reads it again on request', async () => {
    featureRead.value = 'failed'
    delete features['s3-keys']
    const mounted = await open()
    expect(content(mounted.root)).toContain('The S3 key policy of Node B could not be read.')
    expect(shownSteps.at(-1)?.blocked).toBe('Whether Lab has S3 keys on Node B is not confirmed, so aruna-cli may not get its temporary key.')
    tryAgain(mounted.root, 'could not be read')()
    expect(reloadFeatures).toHaveBeenCalledWith('g1', 'n2')

    featureRead.value = 'absent'
    await settle()
    expect(shownSteps.at(-1)?.blocked).toBeNull()
  })

  it('waits for the bucket and the key policy before it shows the automatic steps', async () => {
    getBucketDistribution.mockReturnValueOnce(new Promise(() => {}))
    featureRead.value = 'loading'
    const mounted = await open()
    expect(content(labelled(mounted.root, 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    expect(content(mounted.root)).toContain('Reading what Node B allows for this folder…')
    expect(shownSteps).toEqual([])
  })

  it('shows the secret of a key made from the tunnel fallback, and offers a key only where S3 keys are on', async () => {
    state.target = { ...state.target, prefix: 'QC [reviewed]' }
    createDeviceCredential.mockResolvedValue({ access_key_id: 'AK9', access_secret: 'S3CRET-ONCE' })
    const mounted = await open()
    expect(shownSteps.at(-1)).toMatchObject({ offerKey: true, readable: true })

    handles.askKey!()
    await settle()
    expect(nodes(mounted.root).find((node) => node.props['data-create-key'])!.props['data-create-key']).toBe('open')
    listDeviceCredentials.mockResolvedValue([key('AK9')])
    const made = await handles.create!('g1', 60)
    handles.created!({ accessKeyId: made.access_key_id, secret: made.access_secret })
    await settle()
    expect(content(mounted.root)).toContain('Your new key is ready. Copy the secret now.')
    expect(content(mounted.root)).toContain('S3CRET-ONCE')
    expect(shownSteps.at(-1)).toMatchObject({ keyId: 'AK9' })

    state.target = { ...state.target, groupId: 'g2' }
    await settle()
    expect(content(mounted.root)).not.toContain('S3CRET-ONCE')
    state.target = { ...state.target, groupId: 'g1' }
    await settle()

    features['s3-keys'] = 'unknown'
    await settle()
    expect(shownSteps.at(-1)?.offerKey).toBe(false)
    featureRead.value = 'absent'
    await settle()
    expect(shownSteps.at(-1)?.offerKey).toBe(true)
  })

  it('drops a key that comes back after the account changed', async () => {
    state.target = { ...state.target, prefix: 'QC [reviewed]' }
    const answer = deferred<{ access_key_id: string; access_secret: string }>()
    createDeviceCredential.mockReturnValue(answer.promise)
    const mounted = await open()
    const making = handles.create!('g1', 60)
    sessionEpoch.value = 2
    await settle()
    answer.resolve({ access_key_id: 'AK-LATE', access_secret: 'LATE-SECRET' })
    const made = await making
    handles.created!({ accessKeyId: made.access_key_id, secret: made.access_secret })
    await settle()
    expect(content(mounted.root)).not.toContain('LATE-SECRET')
    expect(content(mounted.root)).not.toContain('Your new key is ready')
  })

  it('keeps each key creation to its own context, and drops the secret when the node ID changes', async () => {
    state.target = { ...state.target, nodeId: null as unknown as string, prefix: 'QC [reviewed]' }
    nodeList.value = [{ ...nodeB, local: true }]
    const first = deferred<Made>()
    createDeviceCredential.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ access_key_id: 'AK-B', access_secret: 'SECRET-B' })
    const mounted = await open()
    const making = handles.create!('g1', 60)
    await handles.create!('g1', 60)
    first.resolve({ access_key_id: 'AK-A', access_secret: 'SECRET-A' })
    const made = await making
    handles.created!({ accessKeyId: made.access_key_id, secret: made.access_secret })
    await settle()
    expect(content(mounted.root)).toContain('SECRET-A')

    nodeList.value = [{ ...nodeB, local: true, nodeId: 'n3' }]
    await settle()
    expect(content(mounted.root)).not.toContain('SECRET-A')
  })

  it('shows Cloud Files on Windows while the SMB key policy is still being read', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    featureRead.value = 'loading'
    const mounted = await open()
    expect(content(mounted.root)).not.toContain('Reading what Node B allows for this folder…')
    expect(shownSteps.at(-1)).toMatchObject({ system: 'windows', smb: false, smbPending: true })

    featureRead.value = 'ready'
    await settle()
    expect(shownSteps.at(-1)).toMatchObject({ smb: true, smbPending: false })
  })

  it('offers a bucket the vault locks read only over the file server, also while it is unlocked', async () => {
    getBucketEncryption.mockResolvedValue({ mode: 'vault_locked', unlock: { state: 'unlocked' } })
    smbTunnelEnabled.mockResolvedValue(false)
    listDeviceCredentials.mockResolvedValue([key('AK1')])
    listHosts.mockResolvedValue({ items: [{ host_id: 'H1', allowed_networks: [], created_at_ms: 0, worker_pool: false, revoked_at_ms: null }], next_cursor: null })
    api.createMount.mockReset().mockResolvedValue({ mount_id: 'M1', read_only: true })
    const mounted = await open()
    expect(getBucketEncryption).toHaveBeenCalledWith('plant-raw', nodeB.client, expect.anything())
    expect(labelled(mounted.root, 'Access')).toBeUndefined()
    expect(content(mounted.root)).toContain('The vault locks plant-raw, so the file server only reads it.')
    await (nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Create mount'))!.props.onClick as () => Promise<void>)()
    expect(api.createMount.mock.calls[0]![0]).toMatchObject({ read_only: true, mode: 0o555 })
  })

  it('mounts a bucket the vault locks read only through the tunnel of Linux', async () => {
    getBucketEncryption.mockResolvedValue({ mode: 'vault_locked' })
    const mounted = await open()
    expect(shownSteps.at(-1)).toMatchObject({ system: 'linux', readOnly: true })
    expect(content(mounted.root)).toContain('The vault locks plant-raw')
  })

  it('marks SMB through the tunnel read only on Windows for a vault-locked bucket while keeping Cloud Files writable', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    getBucketEncryption.mockResolvedValue({ mode: 'vault_locked' })
    await open()
    expect(shownSteps.at(-1)).toMatchObject({
      system: 'windows',
      readOnly: false,
      smbReadOnly: true,
      smbReadOnlyReason: 'The vault locks plant-raw, so the file server only reads it.',
    })
  })

  it('offers read only over NFS and explains why when the lock state could not be read', async () => {
    getBucketEncryption.mockRejectedValue(new ApiError(503, 'down'))
    smbTunnelEnabled.mockResolvedValue(false)
    listDeviceCredentials.mockResolvedValue([key('AK1')])
    listHosts.mockResolvedValue({ items: [{ host_id: 'H1', allowed_networks: [], created_at_ms: 0, worker_pool: false, revoked_at_ms: null }], next_cursor: null })
    api.createMount.mockReset().mockResolvedValue({ mount_id: 'M1', read_only: true })
    const mounted = await open()
    expect(labelled(mounted.root, 'Access')).toBeUndefined()
    expect(content(mounted.root)).toContain('Whether the vault locks plant-raw could not be read, so it mounts read only.')
    await (nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('Create mount'))!.props.onClick as () => Promise<void>)()
    expect(api.createMount.mock.calls[0]![0]).toMatchObject({ read_only: true, mode: 0o555 })
  })

  it('creates a mount only with a key and a computer listed by the current node', async () => {
    smbTunnelEnabled.mockResolvedValue(false)
    state.target = { ...state.target, nodeId: null as unknown as string }
    nodeList.value = [{ ...nodeB, local: true }]
    const host = { host_id: 'H1', allowed_networks: [], created_at_ms: 0, worker_pool: false, revoked_at_ms: null }
    listDeviceCredentials.mockResolvedValue([key('AK1')])
    listHosts.mockResolvedValueOnce({ items: [host], next_cursor: null }).mockReturnValueOnce(new Promise(() => {}))
    const mounted = await open()
    const createButton = () => nodes(mounted.root).some((node) => node.tag === 'button' && content(node).includes('Create mount'))
    expect(createButton()).toBe(true)

    nodeList.value = [{ ...nodeB, local: true, nodeId: 'n3', client: { baseUrl: 'https://node-c.test/api/v1', token: 't' } }]
    await settle()
    expect(createButton()).toBe(false)
  })

  describe('after a create without an answer', () => {
    const host = { host_id: 'H1', allowed_networks: [], created_at_ms: 0, worker_pool: false, revoked_at_ms: null }
    const mount = (id: string, at: number, extra: Record<string, unknown> = {}) => ({ mount_id: id, host_id: 'H1', access_key: 'AK1', group_id: 'g1', kind: 'folder', bucket: 'plant-raw', prefix: 'reads/', job_id: null, read_only: false, allowed_networks: [], display_uid: 1000, display_gid: 1000, mode: 0o755, created_at_ms: at, ...extra })
    const button = (root: HostNode, text: string) => nodes(root).find((node) => node.tag === 'button' && content(node).includes(text))!
    async function lost() {
      smbTunnelEnabled.mockResolvedValue(false)
      state.target = { ...state.target, nodeId: null as unknown as string }
      nodeList.value = [{ ...nodeB, local: true }]
      listDeviceCredentials.mockResolvedValue([key('AK1')])
      listHosts.mockResolvedValue({ items: [host], next_cursor: null })
      api.createMount.mockReset().mockRejectedValue(new Error('connection reset'))
      const mounted = await open()
      await (button(mounted.root, 'Create mount').props.onClick as () => Promise<void>)()
      await settle()
      expect(content(mounted.root)).toContain('No answer came, so the mount is not confirmed.')
      return mounted
    }

    it('takes the newest matching mount, whatever the clock of the node says', async () => {
      const { root } = await lost()
      // The node's clock is far behind this one; other hosts, keys and folders are not the sent mount.
      api.listMounts.mockResolvedValueOnce({ items: [mount('M1', 1_000), mount('M3', 3_000, { prefix: 'other/' }), mount('M2', 2_000, { prefix: '/reads' }), mount('M4', 4_000, { access_key: 'AK2' })], next_cursor: null })
      await (button(root, 'Read again').props.onClick as () => Promise<void>)()
      await settle()
      expect(nodes(root).find((node) => node.props['data-mount'])?.props['data-mount']).toBe('M2')
      expect(content(root)).toContain('Mount created on Node B')
      expect(api.createMount).toHaveBeenCalledTimes(1)
    })

    it('takes no older mount with other settings for the new one', async () => {
      const { root } = await lost()
      const others = [{ read_only: true }, { allowed_networks: ['0.0.0.0/0'] }, { display_uid: 0 }, { display_gid: 0 }, { mode: 0o777 }]
      api.listMounts.mockResolvedValueOnce({ items: others.map((extra, index) => mount(`M${index}`, index, extra)), next_cursor: null })
      await (button(root, 'Read again').props.onClick as () => Promise<void>)()
      await settle()
      expect(nodes(root).some((node) => node.props['data-mount'])).toBe(false)
      expect(content(root)).toContain('No answer came, so the mount is not confirmed.')
      expect(content(root)).toContain('The node lists this folder only with other settings')
      expect(content(root)).not.toContain('Nothing was created')

      api.listMounts.mockResolvedValueOnce({ items: [mount('old', 1, { mode: 0o777 }), mount('new', 2)], next_cursor: null })
      await (button(root, 'Read again').props.onClick as () => Promise<void>)()
      await settle()
      expect(nodes(root).find((node) => node.props['data-mount'])?.props['data-mount']).toBe('new')
    })

    it('keeps an answer for the folder chosen before off the folder chosen now', async () => {
      const { root } = await lost()
      const list = deferred<{ items: unknown[]; next_cursor: null }>()
      api.listMounts.mockReturnValueOnce(list.promise)
      void (button(root, 'Read again').props.onClick as () => Promise<void>)()
      state.target = { ...state.target, prefix: 'plates' }
      await settle()
      list.resolve({ items: [mount('M1', 1_000)], next_cursor: null })
      await settle()
      expect(nodes(root).some((node) => node.props['data-mount'])).toBe(false)
      expect(content(root)).not.toContain('Mount created')
      expect(content(root)).not.toContain('The node lists no such mount')
      expect(button(root, 'Create mount').props.disabled).toBe(false)
    })
  })

  it('offers a bucket name that repeats on another node once per node, named by its node', async () => {
    const saved = state.target
    ;(state as { target: unknown }).target = null
    bucketHits.value = [
      { bucket: 'raw', node_id: 'n2', group_id: 'g1' },
      { bucket: 'raw', node_id: 'n3', group_id: 'g1' },
      { bucket: 'solo', node_id: 'n3', group_id: 'g1' },
      // A spread bucket is one choice for all its members.
      { bucket: 'bakrep', node_id: 'n2', group_id: 'g1', set_id: 's1' },
      { bucket: 'bakrep', node_id: 'n3', group_id: 'g1', set_id: 's1' },
    ]
    try {
      const { root } = await open()
      const options = labelled(root, 'Bucket')!.props.options as Array<{ value: string; label: string }>
      expect(options.map((option) => option.label)).toEqual([`raw on ${nodeB.label}`, 'raw on n3', 'solo', 'bakrep'])
      expect(new Set(options.map((option) => option.value)).size).toBe(4)
      // Buckets past the first page join the choices.
      bucketsMore.value = true
      await settle()
      expect(loadMoreBuckets).toHaveBeenCalledOnce()
      expect((labelled(root, 'Bucket')!.props.options as Array<{ label: string }>).map((option) => option.label)).toContain('later')
    } finally {
      state.target = saved
      bucketHits.value = []
    }
  })

  it('lets Windows choose a spread bucket from the picker for Cloud Files and blocks SMB and NFS after', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    const saved = state.target
    ;(state as { target: unknown }).target = null
    bucketHits.value = [
      { bucket: 'bakrep', node_id: 'n2', group_id: 'g1', set_id: 's1' },
      { bucket: 'bakrep', node_id: 'n3', group_id: 'g1', set_id: 's1' },
    ]
    try {
      const { root } = await open()
      const picker = labelled(root, 'Bucket')!
      expect((picker.props.options as Array<{ label: string }>).map((option) => option.label)).toEqual(['bakrep'])
      ;(picker.props['onUpdate:modelValue'] as (value: string) => void)('set|s1')
      await settle()
      expect(content(root)).not.toContain('Only aruna-cli with Cloud Files on Windows mounts it.')
      expect(content(root)).toContain('Cloud Files reads through the HTTPS address of Node B.')
      expect(shownSteps.at(-1)).toMatchObject({ system: 'windows', bucket: 'bakrep' })

      ;(labelled(root, 'Where you work')!.props['onUpdate:modelValue'] as (value: string) => void)('mac')
      await settle()
      expect(content(root)).toContain('Only aruna-cli with Cloud Files on Windows mounts it.')
    } finally {
      state.target = saved
      bucketHits.value = []
    }
  })

  it('says that direct SMB is not checked on the node', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)' })
    smbTunnelEnabled.mockResolvedValue(false)
    const mounted = await open()
    expect(content(mounted.root)).toContain('Whether Node B serves SMB directly is not checked here.')
  })

  it('explains that a folder name outside the key scope needs a long-lived key', async () => {
    state.target = { ...state.target, prefix: 'QC [reviewed]' }
    await open()
    expect(shownSteps.at(-1)?.blocked).toBe('aruna-cli cannot make a temporary key for a folder name with ?, *, [, ], { or }.')
  })
})
