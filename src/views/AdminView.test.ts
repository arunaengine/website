import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError, apiErrorMessage, type RealmQuotaConfig } from '@/lib/api'
import * as AdminQuota from '@/views/adminQuota'
import { adminTabs } from '@/views/adminTabs'
import * as Utils from '@/lib/utils'

const QUOTA: RealmQuotaConfig = { ...AdminQuota.DEFAULT_QUOTA, default_group_quota_bytes: 100 * 1024 ** 3, max_groups_per_user: 3 }
const realmInfo = ref<{ quota?: RealmQuotaConfig; nodes: unknown[] } | null>({ quota: QUOTA, nodes: [] })
const isRealmAdmin = ref(true)
const canManageQuarantine = ref(false)
const isAuthenticated = ref(true)
const authPending = ref(false)
const tab = ref('realm')
const readGrant = ref(false)
const usageInfo = ref<{ realm: Record<string, number> } | null>(null)
const setRealmQuota = vi.fn(async () => {})
const push = vi.fn()
let leaveGuard: (to: { fullPath: string }) => boolean = () => true

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const named = (name: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('p', `${name}${attrs['read-only'] !== undefined ? ' read-only' : ''}`) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number], invalid: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, invalid: props.invalid, value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('select', { ...attrs, value: props.modelValue, onChange: (value: string) => emit('update:modelValue', value) }),
})
const EmptyStateStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const TabsStub = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const PanelStub = defineComponent({ props: { value: String }, setup: (props, { slots }) => () => (props.value === tab.value ? h('section', slots.default?.()) : null) })

const AdminView = compileClientComponent(new URL('./AdminView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Passthrough, useRouter: () => ({ push }), onBeforeRouteLeave: (guard: typeof leaveGuard) => (leaveGuard = guard) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(defineComponent((_, { slots }) => () => h('header', slots.actions?.()))),
  '@/components/dashboard/ShareNames.vue': moduleDefault(defineComponent({ props: { parts: Array }, setup: (props) => () => h('i', (props.parts as Array<{ label: string }>).map((part) => part.label).join(' ')) })),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, ' ', slots.value?.(), ' ', slots.default?.()]) })),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String, description: String }, setup: (props, { slots }) => () => h('div', [props.title, props.description, slots.default?.()]) })),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('h2', slots.actions?.()))),
  '@/components/dashboard/shareSteps': { steppedShares: (parts: object[]) => parts },
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(defineComponent({
    props: { open: Boolean, title: String, confirmLabel: String },
    emits: ['confirm', 'update:open'],
    setup: (props, { emit }) => () => (props.open ? h('div', [props.title, h('button', { onClick: () => emit('update:open', false) }, 'Stay'), h('button', { onClick: () => emit('confirm') }, props.confirmLabel)]) : null),
  })),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/RefreshButton.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('button', attrs, 'Refresh page') })),
  '@/components/ui/IconButton.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('button', { 'aria-label': props.label }) })),
  '@/components/ui/PersonAvatar.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Switch.vue': moduleDefault(Empty),
  '@/components/ui/OptionToggle.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(defineComponent(() => () => h('i', 'skeleton'))),
  '@/components/compute-admin/ComputeAdminPanel.vue': moduleDefault(named('compute panel')),
  '@/components/groups/AdminGroupsPanel.vue': moduleDefault(named('groups panel')),
  '@/components/jobs/JobsPanel.vue': moduleDefault(named('jobs panel')),
  '@/components/placement/PlacementAdminPanel.vue': moduleDefault(Empty),
  '@/components/storage/DataPlacementPanel.vue': moduleDefault(Empty),
  '@/components/policies/PoliciesSection.vue': moduleDefault(Empty),
  '@/components/federation/FederationSettings.vue': moduleDefault(Empty),
  '@/components/settings/FeatureDefaults.vue': moduleDefault(named('feature defaults')),
  '@/components/settings/RealmAssistant.vue': moduleDefault(Empty),
  '@/components/policies/EffectivePolicies.vue': moduleDefault(Empty),
  '@/components/plugins/PluginRegistry.vue': moduleDefault(Empty),
  '@/components/secrets/SecretsPanel.vue': moduleDefault(defineComponent({
    props: { scope: String, canWrite: Boolean, revision: Number, title: String },
    setup: (props) => () => h('p', { 'data-secrets': props.scope }, `${props.title} ${props.canWrite ? 'writable' : 'read-only'} r${props.revision}`),
  })),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsList.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsContent.vue': moduleDefault(PanelStub),
  '@/composables/useRouteTab': { useRouteTab: () => tab },
  '@/composables/aruna/identity': { hasRealmGrant: () => readGrant.value },
  '@/composables/useGroupSelection': { activeGroupId: ref('') },
  '@/views/adminTabs': { adminTabs },
  '@/composables/useAruna': {
    useAruna: () => ({
      realmInfo, usageInfo, isRealmAdmin, canInspectUsers: ref(false), canManageOnboarding: ref(false), canManageQuarantine,
      setRealmQuota, saving: ref(false), myGroups: ref([{ id: 'g1', name: 'Reef' }, { id: 'g2', name: 'Plants' }]), discoverableGroups: ref([]), searchUsers: vi.fn(), refresh: vi.fn(),
    }),
  },
  '@/composables/useAuth': { useAuth: () => ({ isAuthenticated, authPending }) },
  '@/composables/useRefresh': { useRefresh: (run: () => void) => ({ busy: ref(false), refresh: run }) },
  '@/composables/useUserDirectory': { useUserDirectory: () => ({ resolveUsers: vi.fn(), cachedUser: () => null }) },
  '@/lib/config': { featureEnabled: () => true },
  '@/lib/utils': Utils,
  '@/composables/useBucketCount': { countText: () => '', useRealmBucketCount: () => computed(() => null) },
  '@/lib/api': { apiErrorMessage, listGroupStatistics: async () => ({ groups: [] }) },
  '@/composables/aruna/state': { nodeInfo: ref(null), sessionEpoch: ref(1), refreshContext: () => ({ epoch: 1, client: {} }) },
  '@/views/adminQuota': AdminQuota,
  '@/components/nodes/node-display': { nodeName: (node: { node_id: string }) => node.node_id, mapOrder: (nodes: unknown[]) => nodes },
  '@/composables/useUserPicker': {
    useUserPicker: () => ({ items: ref([]), state: ref('idle'), error: ref(null), excluded: ref(0), hasNext: ref(false), hasPrevious: ref(false), search: vi.fn(), nextPage: vi.fn(), previousPage: vi.fn() }),
  },
})

function input(root: HostNode, match: (props: Record<string, unknown>) => boolean): HostNode {
  return element(root, (node) => node.tag === 'input' && match(node.props))
}

async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (value: string) => void)(value)
  await flush()
}

const grace = (root: HostNode) => input(root, (props) => props.min === '100' && props.placeholder === undefined)

beforeEach(() => {
  vi.clearAllMocks()
  realmInfo.value = { quota: QUOTA, nodes: [] }
  isRealmAdmin.value = true
  canManageQuarantine.value = false
  isAuthenticated.value = true
  authPending.value = false
  tab.value = 'realm'
  readGrant.value = false
  usageInfo.value = null
})

describe('the realm usage', () => {
  it('names the logical size beside the data on disk', async () => {
    usageInfo.value = { realm: { buckets: 2, objects: 3, stored_blobs: 4, stored_bytes: 2048, logical_bytes: 1024, referenced_bytes: 0 } }
    const { root, app } = await mountApp(AdminView)
    const text = content(root)
    expect(text).toContain('Data on disk')
    expect(text).toContain(`${Utils.formatBinary(1024)} logical`)
    expect(text).not.toContain(`${Utils.formatBytes(1024)} counted against quotas`)
    app.unmount()
  })
})

describe('the realm administration access', () => {
  it('waits for the session instead of flashing the access gate', async () => {
    authPending.value = true
    isRealmAdmin.value = false
    const { root, app } = await mountApp(AdminView)
    expect(content(root)).toContain('skeleton')
    expect(content(root)).not.toContain('Realm admin access required')
    app.unmount()
  })

  it('names the missing grant and keeps the quarantine reachable', async () => {
    isRealmAdmin.value = false
    canManageQuarantine.value = true
    const { root, app } = await mountApp(AdminView)
    expect(content(root)).toContain('Your account does not hold WRITE permission on the realm administration configuration.')
    expect(content(root)).toContain('Sync quarantine')
    expect(content(root)).not.toContain('Default group quota')
    app.unmount()
  })

  it('shows the feature policy read-only to a reader and says who sets it otherwise', async () => {
    isRealmAdmin.value = false
    tab.value = 'portal-features'
    readGrant.value = true
    const reader = await mountApp(AdminView)
    expect(content(reader.root)).toContain('feature defaults read-only')
    reader.app.unmount()

    readGrant.value = false
    const member = await mountApp(AdminView)
    expect(content(member.root)).toContain('Realm admin policy')
    member.app.unmount()
  })
})

describe('the quota policy', () => {
  it('starts from the stored policy and holds Save while a value is out of range', async () => {
    const { root, app } = await mountApp(AdminView)
    expect(input(root, (props) => props.placeholder === '0').props.value).toBe('100')
    expect(button(root, 'Save').props.disabled).toBe(true)
    await type(grace(root), '50')
    expect(content(root)).toContain('Upload cutoff must be a whole number of at least 100%.')
    expect(button(root, 'Save').props.disabled).toBe(true)
    await click(button(root, 'Reset'))
    expect(grace(root).props.value).toBe('110')
    app.unmount()
  })

  it('refuses one group in two overrides', async () => {
    const { root, app } = await mountApp(AdminView)
    await click(button(root, 'Add override'))
    await click(button(root, 'Add override'))
    for (const node of nodes(root).filter((entry) => entry.tag === 'select' && entry.props['aria-label'] === 'Group of the quota override')) {
      ;(node.props.onChange as (value: string) => void)('g1')
    }
    for (const node of nodes(root).filter((entry) => entry.tag === 'input' && entry.props.placeholder === '0' && entry.props.class === 'w-28')) await type(node, '5')
    await flush()
    expect(content(root)).toContain('Each group may appear in at most one override.')
    app.unmount()
  })

  it('saves the whole policy and keeps what the form does not edit', async () => {
    const { root, app } = await mountApp(AdminView)
    await type(grace(root), '120')
    expect(content(root)).toContain('Saving replaces the entire realm quota policy.')
    await click(button(root, 'Save'))
    expect(setRealmQuota).toHaveBeenCalledWith(expect.objectContaining({ grace_factor_percent: 120, default_group_quota_bytes: 100 * 1024 ** 3, max_groups_per_user: 3, count_replicas: false }), QUOTA)
    expect(content(root)).toContain('Quota policy saved.')
    app.unmount()
  })

  it('names limits that were not read and never saves the defaults in their place', async () => {
    realmInfo.value = { nodes: [] }
    const { root, app } = await mountApp(AdminView)
    expect.soft(content(root)).toContain('The stored limits could not be read.')
    await type(grace(root), '120')
    await click(button(root, 'Save'))
    expect(setRealmQuota).not.toHaveBeenCalled()

    // The edit stays when the limits arrive, and still cannot replace them.
    realmInfo.value = { quota: QUOTA, nodes: [] }
    await flush()
    await click(button(root, 'Save'))
    expect(setRealmQuota).not.toHaveBeenCalled()
    expect(grace(root).props.value).toBe('120')
    await click(button(root, 'Reset'))
    expect(content(root)).not.toContain('The stored limits')
    expect(input(root, (props) => props.placeholder === '0').props.value).toBe('100')
    app.unmount()
  })

  it('saves against the policy the edit started from, also when a newer one was read meanwhile', async () => {
    const { root, app } = await mountApp(AdminView)
    await type(grace(root), '120')
    realmInfo.value = { quota: { ...QUOTA, group_overrides: [{ group_id: 'g1', quota_bytes: 5, grace_factor_percent: null }] }, nodes: [] }
    await flush()
    await click(button(root, 'Save'))
    expect(setRealmQuota).toHaveBeenCalledWith(expect.objectContaining({ grace_factor_percent: 120 }), QUOTA)
    app.unmount()
  })

  it('shows a refused save and keeps the edit', async () => {
    setRealmQuota.mockRejectedValueOnce(new ApiError(409, 'Another update of the realm configuration won the race; retry'))
    const { root, app } = await mountApp(AdminView)
    await type(grace(root), '130')
    await click(button(root, 'Save'))
    expect(content(root)).toContain('Another update of the realm configuration won the race; retry')
    expect(grace(root).props.value).toBe('130')
    app.unmount()
  })
})

describe('leaving Admin', () => {
  it('asks while limits are not saved and drops them only on Discard and leave', async () => {
    const { root, app } = await mountApp(AdminView)
    const to = { fullPath: '/app/status' }
    expect(leaveGuard(to)).toBe(true)

    await type(grace(root), '120')
    expect(leaveGuard(to)).toBe(false)
    await flush()
    expect(content(root)).toContain('Leave without saving')
    await click(button(root, 'Stay'))
    expect(content(root)).not.toContain('Leave without saving')
    expect(grace(root).props.value).toBe('120')

    leaveGuard(to)
    await flush()
    await click(button(root, 'Discard and leave'))
    expect(push).toHaveBeenCalledWith('/app/status')
    expect(leaveGuard(to)).toBe(true)
    app.unmount()
  })
})

describe('the realm secrets tab', () => {
  it('lists the realm secrets and this node\'s secrets for a realm admin, and refreshes both', async () => {
    tab.value = 'secrets'
    const { root, app } = await mountApp(AdminView)
    const realm = element(root, (node) => node.props['data-secrets'] === 'realm')
    const node = element(root, (node) => node.props['data-secrets'] === 'node')
    expect(content(realm)).toBe('Realm secrets writable r0')
    expect(content(node)).toBe('Node secrets writable r0')

    await click(button(root, 'Refresh page'))
    expect(content(realm)).toBe('Realm secrets writable r1')
    expect(content(node)).toBe('Node secrets writable r1')
    app.unmount()
  })

  it('is closed to a user who is not a realm admin', async () => {
    tab.value = 'secrets'
    isRealmAdmin.value = false
    const { root, app } = await mountApp(AdminView)
    expect(nodes(root).some((node) => node.props['data-secrets'] !== undefined)).toBe(false)
    expect(content(root)).toContain('Realm admin access required')
    app.unmount()
  })
})
