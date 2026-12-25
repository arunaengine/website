import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import * as PagedList from '@/composables/usePagedList'
import * as Rules from '@/lib/mounts/rules'
import * as Utils from '@/lib/utils'
import type { NfsHost, NfsMount } from '@/lib/api'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const SelectStub = defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h('select', { ...attrs, value: props.modelValue }) })
const IconButtonStub = defineComponent({ inheritAttrs: false, props: { label: String }, setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})
const RetainedStub = defineComponent({ props: { open: Boolean, target: Object }, setup: (props) => () => (props.open ? h('div', { 'data-retained': JSON.stringify(props.target) }) : null) })
const PagerStub = defineComponent({
  props: { page: Number, total: Number },
  emits: ['update:page', 'update:pageSize'],
  setup: (props, { emit }) => () => h('nav', [h('button', { 'aria-label': 'Next page', onClick: () => emit('update:page', (props.page ?? 1) + 1) }, 'Next')]),
})

const NODE_A = { nodeId: 'n1', label: 'Node A', local: true, client: { baseUrl: 'https://node-a.test/api/v1', token: 't' } }
const NODE_B = { nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }
const listNodes = ref([NODE_A, NODE_B])
const listMounts = vi.fn()
const listHosts = vi.fn()
const listDeviceCredentials = vi.fn()
const deleteMount = vi.fn()
const revokeHost = vi.fn()
const admin = ref(false)

const Panel = compileClientComponent(new URL('./FileServerPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/settings/SectionRow.vue': { __esModule: true, default: defineComponent({ props: { title: String, note: { type: String, default: 'None' } }, setup: (props, { slots }) => () => h('section', [`${props.title} ${props.note}`, slots.actions?.()]) }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(Empty),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Plain('div')),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/ListSkeleton.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/ListPager.vue': moduleDefault(PagerStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/StatusMark.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/mounts/EnrollDialog.vue': moduleDefault(Empty),
  '@/components/mounts/MountDialog.vue': moduleDefault(Empty),
  '@/components/mounts/NfsSteps.vue': moduleDefault(Empty),
  '@/components/mounts/RetainedDialog.vue': moduleDefault(RetainedStub),
  '@/components/settings/nodeLists': { useListNodes: () => listNodes },
  '@/composables/useAruna': { useAruna: () => ({ currentUser: ref({ id: 'u-1' }), userInfo: ref({ realm: { realm_id: 'r' }, groups: [{ group_id: 'g1', roles: [] }] }) }) },
  '@/composables/usePagedList': PagedList,
  '@/lib/api': { deleteMount, listHosts, listMounts, readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items, revokeHost },
  '@/lib/deviceApi': { listDeviceCredentials },
  '@/lib/groupAdmin': { ownRolesWrite: () => admin.value },
  '@/lib/mounts/rules': Rules,
  '@/lib/utils': Utils,
  '@/lib/keyNames': { keyNames: () => ({}) },
})

const mount = (id: string, host: string, key: string, change: Partial<NfsMount> = {}): NfsMount => ({
  mount_id: id, host_id: host, access_key: key, group_id: 'g1', kind: 'bucket', bucket: `bucket-${id}`, prefix: null, job_id: null, read_only: false,
  allowed_networks: [], display_uid: 0, display_gid: 0, mode: 0o755, created_at_ms: 0, ...change,
})
const host = (id: string, revoked: number | null = null): NfsHost => ({ host_id: id, fingerprints: ['ab'.repeat(32)], allowed_networks: ['10.0.0.0/8'], created_at_ms: 0, worker_pool: false, revoked_at_ms: revoked }) as unknown as NfsHost
const key = (id: string, status = 'active', expires: string | null = null) => ({ access_key_id: id, group_id: 'g1', status, path_restrictions: [], expires_at: expires, issued_by: 'n1' })
const stateOf = (root: HostNode, target: string) => {
  const row = element(root, (node) => node.tag === 'tr' && content(node).includes(target))
  return content(element(row, (node) => node.props['data-label'] === 'State'))
}
const has = (root: HostNode, text: string) => nodes(root).some((node) => node.tag === 'button' && content(node).trim() === text)

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  listNodes.value = [NODE_A, NODE_B]
  admin.value = false
  listMounts.mockReset().mockResolvedValue({ items: [
    mount('m1', 'H1', 'AK1'),
    mount('m2', 'H1', 'AK-gone'),
    mount('m3', 'H1', 'AK-revoked'),
    mount('m4', 'H1', 'AK-old'),
    mount('m5', 'H9', 'AK1'),
    mount('m6', 'H2', 'AK1'),
  ], next_cursor: null })
  listHosts.mockReset().mockResolvedValue({ items: [host('H1'), host('H2', Date.parse('2026-11-01T00:00:00Z'))], next_cursor: null })
  listDeviceCredentials.mockReset().mockResolvedValue([key('AK1'), key('AK-revoked', 'revoked'), key('AK-old', 'active', '2020-01-01T00:00:00Z')])
  deleteMount.mockReset().mockResolvedValue(undefined)
  revokeHost.mockReset().mockResolvedValue(undefined)
})
afterEach(() => vi.unstubAllGlobals())

describe('file server mounts and computers', () => {
  it('says why the node refuses a mount: key gone, revoked, expired, or its computer', async () => {
    const { root } = await mountApp(Panel)

    expect(listMounts).toHaveBeenCalledWith(NODE_A.client, undefined)
    expect(stateOf(root, 'bucket-m1')).toContain('Ready')
    expect(stateOf(root, 'bucket-m2')).toBe('Key deleted')
    expect(stateOf(root, 'bucket-m3')).toBe('Key revoked')
    expect(stateOf(root, 'bucket-m4')).toBe('Key expired')
    expect(stateOf(root, 'bucket-m5')).toBe('Unknown')
    expect(stateOf(root, 'bucket-m6')).toBe('Computer revoked')
  })

  it('reads the mounts of the node the person picks', async () => {
    const { root } = await mountApp(Panel)
    ;(element(root, (node) => node.props['aria-label'] === 'Node').props['onUpdate:modelValue'] as (value: string) => void)('n2')
    await flush()

    expect(listMounts).toHaveBeenLastCalledWith(NODE_B.client, undefined)
  })

  it('says a node that did not answer and claims no computers', async () => {
    listHosts.mockRejectedValueOnce(new Error('offline'))
    const { root } = await mountApp(Panel)

    expect(content(root)).toContain('Node A did not answer:')
    expect(content(root)).toContain('Its mounts and computers are unknown.')
    expect(content(root)).not.toContain('Enroll computer')
  })

  it('hides revoked computers until asked', async () => {
    const { root } = await mountApp(Panel)
    expect(content(root)).not.toContain('Revoked')
    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Show revoked (1)')))
    expect(content(root)).toContain('Revoked')
  })

  it('deletes a mount once and reads the list again, and says a change that ran at the same time', async () => {
    const { root } = await mountApp(Panel)
    const row = element(root, (node) => node.tag === 'tr' && content(node).includes('bucket-m1'))
    await click(element(row, (node) => node.tag === 'button' && content(node).includes('Delete')))
    deleteMount.mockRejectedValueOnce(new ApiError(409, 'busy'))
    await click(element(root, (node) => node.props['data-confirm-go'] !== undefined))
    expect(content(element(root, (node) => node.props['data-confirm'] !== undefined))).toContain('Another change ran at the same time.')

    await click(element(root, (node) => node.props['data-confirm-go'] !== undefined))
    expect(deleteMount).toHaveBeenCalledTimes(2)
    expect(deleteMount).toHaveBeenLastCalledWith('m1', NODE_A.client)
    expect(nodes(root).some((node) => node.props['data-confirm'] !== undefined)).toBe(false)
    expect(listMounts).toHaveBeenCalledTimes(2)
  })

  it('offers retained writes only to a bucket admin, on the node of the mount', async () => {
    const reader = await mountApp(Panel)
    expect(has(reader.root, 'Retained writes of bucket-m1')).toBe(false)

    admin.value = true
    const { root } = await mountApp(Panel)
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Retained writes of bucket-m1'))
    expect(JSON.parse(String(element(root, (node) => node.props['data-retained'] !== undefined).props['data-retained']))).toMatchObject({ bucket: 'bucket-m1', nodeId: null, groupId: 'g1' })
  })

  it('shows the remaining ten mounts after deleting the only entry on page two', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => mount(`m${String(i).padStart(2, '0')}`, 'H1', 'AK1'))
    listMounts
      .mockResolvedValueOnce({ items: eleven, next_cursor: null })
      .mockResolvedValueOnce({ items: eleven.slice(0, 10), next_cursor: null })
    const { root } = await mountApp(Panel)

    await click(element(root, (node) => node.props['aria-label'] === 'Next page'))
    const row = element(root, (node) => node.tag === 'tr' && content(node).includes('bucket-m10'))
    await click(element(row, (node) => node.tag === 'button' && content(node).includes('Delete')))
    await click(element(root, (node) => node.props['data-confirm-go'] !== undefined))
    await flush()

    expect(nodes(root).filter((node) => node.tag === 'tr' && content(node).includes('bucket-m'))).toHaveLength(10)
    expect(content(root)).toContain('bucket-m00')
  })
})
