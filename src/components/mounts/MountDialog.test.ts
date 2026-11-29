import { defineComponent, h, ref, type Component } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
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
const Tunnel = defineComponent({
  props: ['system', 'api', 'nodeId', 'bucket', 'prefix', 'readOnly', 'keyOptions', 'keyId'],
  setup: (props) => () => (shownSteps.push({ ...props }), h('ol', { 'data-tunnel': '1' })),
})

const smbTunnelEnabled = vi.fn()
const api = {
  ApiError,
  createMount: vi.fn(),
  getBucketDistribution: vi.fn(async () => {
    throw new ApiError(404, 'not distributed')
  }),
  listHosts: vi.fn(async () => ({ items: [], next_cursor: null })),
  listMounts: vi.fn(async () => ({ items: [], next_cursor: null })),
  readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items,
  smbTunnelEnabled,
}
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
  '@/components/desktop/CreateKeyDialog.vue': moduleDefault(Empty),
  '@/components/mounts/CommandBox.vue': moduleDefault(Empty),
  '@/components/mounts/EnrollDialog.vue': moduleDefault(Empty),
  '@/components/mounts/JupyterSteps.vue': moduleDefault(Empty),
  '@/components/mounts/MountStep.vue': moduleDefault(Plain('li')),
  '@/components/mounts/NfsSteps.vue': moduleDefault(Empty),
  '@/components/mounts/TunnelSteps.vue': moduleDefault(Tunnel),
  '@/components/settings/nodeLists': {
    useListNodes: () => ref([{ nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }]),
  },
  '@/composables/useAllBuckets': { useAllBuckets: () => ({ hits: ref([]), loading: ref(false), error: ref(null) }) },
  '@/composables/useAruna': {
    useAruna: () => ({
      userInfo: ref({ realm: { realm_id: 'r' }, groups: [{ group_id: 'g1', roles: [] }] }),
      myGroups: ref([{ id: 'g1', name: 'Lab' }]),
      currentUser: ref({ id: 'u1' }),
    }),
  },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useGroupSelection': { activeGroupId: ref('g1') },
  '@/composables/useWorkflowCatalog': { writesInGroup: () => true },
  '@/lib/api': api,
  '@/lib/deviceApi': { createDeviceCredential: vi.fn(), listDeviceCredentials: vi.fn(async () => []) },
  '@/lib/groupAdmin': { ownRolesWrite: () => false },
  '@/lib/mounts/commands': Commands,
  '@/lib/mounts/rules': Rules,
  '@/lib/utils': Utils,
  '@/lib/keyNames': { keyNames: () => ({}) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const target = { bucket: 'plant-raw', nodeId: 'n2', groupId: 'g1', prefix: 'reads', distributed: false, locked: false }
const settle = async () => {
  for (let index = 0; index < 10; index++) await flush()
}

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' }, localStorage: undefined })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })
})
afterEach(() => vi.unstubAllGlobals())

describe('mount as folder', () => {
  it('offers aruna-cli over the HTTPS tunnel of the node that holds the bucket first, on Linux too', async () => {
    smbTunnelEnabled.mockReset().mockResolvedValue(true)
    const mounted = await mountApp(Dialog, { props: { open: true, target } })
    await settle()

    expect(smbTunnelEnabled).toHaveBeenCalledWith({ baseUrl: 'https://node-b.test/api/v1', token: 't' })
    expect(content(nodes(mounted.root).find((node) => node.props['aria-label'] === 'Way to connect')!)).toBe('aruna-cli over HTTPS|Direct NFS')
    expect(shownSteps.at(-1)).toMatchObject({ system: 'linux', api: 'https://node-b.test/api/v1', nodeId: 'n2', bucket: 'plant-raw', prefix: 'reads', readOnly: false })
    expect(content(mounted.root)).not.toContain('Enrolled computer')
    expect(content(mounted.root)).not.toContain('Create mount')
    mounted.app.unmount()
  })

  it('leaves the tunnel out where the node does not take it, and keeps the direct way', async () => {
    smbTunnelEnabled.mockReset().mockResolvedValue(false)
    const mounted = await mountApp(Dialog, { props: { open: true, target } })
    await settle()

    expect(nodes(mounted.root).some((node) => node.props['aria-label'] === 'Way to connect')).toBe(false)
    expect(nodes(mounted.root).some((node) => node.props['data-tunnel'])).toBe(false)
    expect(content(mounted.root)).toContain('Direct NFS')
    expect(content(mounted.root)).toContain('Enrolled computer')
    mounted.app.unmount()
  })
})
