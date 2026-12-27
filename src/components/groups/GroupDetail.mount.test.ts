import * as VueRuntime from 'vue'
import { defineComponent, h, inject, provide, ref } from 'vue'
import * as RouterRuntime from 'vue-router'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, confirmAsked, confirmDialog, content, element, flush, type HostNode, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as RouteTab from '@/composables/useRouteTab'
import * as Api from '@/lib/api'
import * as GroupAdmin from '@/lib/groupAdmin'
import * as CrateType from '@/lib/crateType'
import * as Quota from '@/lib/quota'
import * as Utils from '@/lib/utils'
import * as ShareSteps from '@/components/dashboard/shareSteps'

const missedKeys = ref<Record<string, { user_id: string; bucket?: string }[]>>({})
const TAB_NAMES = ['stats', 'members', 'roles', 'sources', 'storage', 'policies', 'audit', 'secrets']
const leaveGroup = vi.fn(async (_group: string) => undefined)
const getGroupUsage = vi.fn(async (): Promise<Record<string, unknown>> => ({ quota: null }))
const searchBuckets = vi.fn(async (..._args: unknown[]) => ({ hits: [] as object[], nodes_failed: 0, next_cursor: null as string | null }))
const REALM = 'realm-1'
interface Role {
  role_id: string
  name: string
  permissions: Record<string, string>
  assigned_users: string[]
}

const ADMIN_ROLE: Role = {
  role_id: 'r1',
  name: 'admin',
  permissions: { [`/${REALM}/g/g1/admin`]: 'write', [`/${REALM}/g/g1/admin/**`]: 'write', [`/${REALM}/g/g1/data/**`]: 'write' },
  assigned_users: ['user-1'],
}
const MEMBER_ROLE: Role = {
  role_id: 'r2',
  name: 'member',
  permissions: { [`/${REALM}/g/g1/data/**`]: 'read' },
  assigned_users: ['user-1'],
}
const group = ref({ display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] })

const getGroupStatistics = vi.fn(async (..._args: unknown[]) => ({ group_id: 'g1', members: 3 }))
const canAdminGroups = ref(false)
const StatsStub = defineComponent({
  props: { stats: { type: Object, default: null } },
  setup: (props) => () => h('div', { 'data-stats': String((props.stats as { members?: number } | null)?.members) }),
})
const TokensStub = defineComponent({
  props: { groupId: String },
  setup: (props) => () => h('div', { 'data-tokens': props.groupId }),
})
const listGroupConnectors = vi.fn(async () => ({ connectors: [{}, {}] }))
const listGroupBackends = vi.fn(async () => ({ backends: [{}, {}, {}] }))
const writesDisabled = ref(false)
const joinRequestsEnabled = ref(false)
const inboxCount = ref<number | null>(null)
const inboxError = ref<string | null>(null)
const Empty = defineComponent(() => () => null)
// What each listed bucket answers for its own usage; a bucket without an entry did not answer yet.
const bucketUsage = new Map<string, { logical_bytes: number; objects: number } | null>()
const OverviewCellStub = defineComponent({
  props: { label: String, parts: Array },
  setup: (props, { slots }) => () => h('div', { 'data-cell': props.label, 'data-parts': (props.parts as { label: string; value: number }[] | undefined)?.map((part) => `${part.label} ${part.value}`).join(', ') }, [slots.value?.(), slots.action?.()]),
})
const QuotaBarStub = defineComponent({
  props: { used: Number, quota: Number },
  setup: (props) => () => h('meter', { 'data-quota-used': String(props.used), 'data-quota-limit': String(props.quota) }),
})
const icons = new Proxy({}, { get: () => Empty })
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const SELECT = Symbol('select tab')
const TabsStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    provide(SELECT, (value: string) => emit('update:modelValue', value))
    return () => h('div', { 'data-active': props.modelValue }, slots.default?.())
  },
})
const TriggerStub = defineComponent({
  props: { value: { type: String, default: '' } },
  setup(props, { slots }) {
    const select = inject<(value: string) => void>(SELECT)!
    return () => h('button', { 'data-tab': props.value, onClick: () => select(props.value) }, slots.default?.())
  },
})
const PanelStub = defineComponent({
  props: { value: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('section', { 'data-panel': props.value }, slots.default?.()),
})

const DeleteDialogStub = defineComponent({
  props: { open: { type: Boolean, default: false } },
  emits: ['deleted'],
  setup: (props, { emit }) => () =>
    h('div', { 'data-delete-dialog': String(props.open), onClick: () => emit('deleted') }),
})

const InboxStub = defineComponent({
  emits: ['count', 'load-error'],
  setup(_, { emit }) {
    VueRuntime.watch(inboxCount, (count) => emit('count', count), { immediate: true })
    VueRuntime.watch(inboxError, (error) => emit('load-error', error), { immediate: true })
    return () => h('div', { 'data-request-inbox': '' }, 'Pending request inbox')
  },
})

const approvalCount = ref<number | null>(null)
const reloadApprovals = vi.fn()
const approvalScopes: Array<() => { groupId: string; groupAdmin: boolean }> = []
const ApprovalsStub = defineComponent({
  props: { groupId: String },
  setup: (props) => () => h('div', { 'data-approvals': props.groupId }),
})

const PendingSetStub = defineComponent({
  props: { setId: String, bucket: String, nodeId: String, admin: Boolean },
  emits: ['deleted'],
  setup: (props, { emit }) => () => h('span', { 'data-pending-set': props.setId, 'data-admin': String(props.admin), onClick: () => emit('deleted') }),
})

const GroupDetail = compileClientComponent(new URL('./GroupDetail.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': RouterRuntime,
  '@lucide/vue': icons,
  '@/components/ui/ConfirmDialog.vue': moduleDefault(confirmDialog()),
  '@/components/groups/GroupMark.vue': moduleDefault({ render: () => null }),
  '@/lib/api': { ...Api, getGroupStatistics },
  '@/lib/groupAdmin': GroupAdmin,
  '@/composables/aruna/groups': { missedKeys },
  '@/composables/aruna/state': { refreshContext: () => ({ epoch: 1, client: {} }), sessionEpoch: ref(1) },
  '@/lib/quota': Quota,
  '@/lib/utils': Utils,
  '@/lib/config': { featureEnabled: () => true },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled }) },
  '@/composables/useRouteTab': RouteTab,
  '@/composables/useJoinRequests': { useJoinRequests: () => ({ joinRequestsEnabled }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: (key: string) => !hiddenFeatures.has(key) }) },
  '@/lib/crateType': CrateType,
  '@/composables/useAruna': {
    useAruna: () => ({
      getGroup: vi.fn(async () => group.value),
      getGroupUsage,
      getGroupUsageHistory: vi.fn(async () => ({ points: [] })),
      listGroupMembers: vi.fn(async () => ({ members: [] })),
      listGroupMetadata: vi.fn(async () => ({ documents: [] })),
      listGroupConnectors,
      listGroupBackends,
      leaveGroup,
      searchBuckets,
      toMetadataDoc: () => ({ title: '' }),
      saving: ref(false),
      currentUser: ref({ id: 'user-1' }),
      canAdminGroups,
      isRealmAdmin: ref(false),
    }),
  },
  '@/components/dashboard/PageHeader.vue': moduleDefault(
    defineComponent((_, { slots }) => () => h('header', [h('h1', slots.title?.()), slots.description?.(), h('div', slots.actions?.())])),
  ),
  '@/components/dashboard/ShareNames.vue': moduleDefault(defineComponent({ props: { parts: Array }, setup: (props) => () => h('i', (props.parts as Array<{ label: string }>).map((part) => part.label).join(' ')) })),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(OverviewCellStub),
  '@/components/dashboard/RecentRunsCard.vue': moduleDefault(Empty),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/RefreshButton.vue': moduleDefault(defineComponent((_, { attrs }) => () => h('button', { ...attrs, 'data-refresh': '' }))),
  '@/composables/useRefresh': { useRefresh: (run: () => Promise<void>) => ({ busy: ref(false), refresh: run }) },
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/SectionHeading.vue': moduleDefault(Passthrough),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@/components/ui/Pagination.vue': moduleDefault(defineComponent({
    props: { page: Number, hasNext: Boolean },
    emits: ['update:page'],
    setup: (props, { emit }) => () => (props.hasNext ? h('button', { 'aria-label': 'Next page', onClick: () => emit('update:page', (props.page ?? 1) + 1) }) : null),
  })),
  '@/composables/useWorkflowCatalog': { writesInGroup: (roles: { permissions: Record<string, string> }[]) => roles.some((role) => Object.values(role.permissions).some((value) => value.toLowerCase() === 'write')) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ isLocalNode: () => true, localNodeId: ref('n1') }) },
  '@/composables/useBucketUsage': { useListedUsage: () => ({ ensure: vi.fn(), answered: (bucket: string) => bucketUsage.has(bucket), usageOf: (bucket: string) => bucketUsage.get(bucket) ?? null }) },
  '@/components/dashboard/shareSteps': ShareSteps,
  '@/composables/useTableBuckets': { useTableBuckets: () => ({ ensure: vi.fn(), kindOf: () => 'ordinary' }) },
  '@/composables/useRealmSnapshot': { useRealmSnapshot: () => ({ realm: ref(null) }) },
  '@/composables/useRecentRuns': { useRecentRuns: () => ({ runs: ref([]), state: ref('off'), load: vi.fn(async () => undefined) }) },
  '@/components/nodes/node-display': { nodeName: () => 'node' },
  '@/lib/formatCount': { formatCount: String },
  '@/lib/tes': { TES_GROUP_TAG: 'aruna-engine.org/group', isActiveTesState: (state?: string) => ['QUEUED', 'INITIALIZING', 'RUNNING'].includes(state ?? '') },
  '@/components/ui/Button.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/QuotaBar.vue': moduleDefault(QuotaBarStub),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/components/ui/Tabs.vue': moduleDefault(TabsStub),
  '@/components/ui/TabsList.vue': moduleDefault(Passthrough),
  '@/components/ui/TabsTrigger.vue': moduleDefault(TriggerStub),
  '@/components/ui/TabsContent.vue': moduleDefault(PanelStub),
  '@/components/groups/ConnectorsSection.vue': moduleDefault(Empty),
  '@/components/distributed/PendingSet.vue': moduleDefault(PendingSetStub),
  '@/components/groups/GroupAuditTrail.vue': moduleDefault(Empty),
  '@/components/settings/GroupFeatures.vue': moduleDefault(Empty),
  '@/components/plugins/GroupPlugins.vue': moduleDefault(Empty),
  '@/components/secrets/SecretsPanel.vue': moduleDefault(defineComponent({
    props: { scope: String, groupId: String, canWrite: Boolean },
    setup: (p) => () => h('div', { 'data-secrets-panel': `${p.scope}:${p.groupId}:${p.canWrite}` }),
  })),
  '@/components/approvals/GroupApprovals.vue': moduleDefault(ApprovalsStub),
  '@/components/approvals/useApprovals': {
    useApprovals: (scope: () => { groupId: string; groupAdmin: boolean }) => {
      approvalScopes.push(scope)
      return { count: approvalCount, reload: reloadApprovals }
    },
  },
  '@/components/groups/RepositoriesSection.vue': moduleDefault(Empty),
  '@/components/groups/StorageSection.vue': moduleDefault(
    defineComponent({ props: { datasetBucket: String }, setup: (p) => () => h('div', { 'data-dataset-bucket': p.datasetBucket }) }),
  ),
  '@/components/groups/GroupLocationSection.vue': moduleDefault(Empty),
  '@/components/groups/GroupMembers.vue': moduleDefault(defineComponent({ props: { canManage: Boolean }, setup: (p) => () => h('div', { 'data-members-manage': String(p.canManage) }) })),
  '@/components/groups/GroupStatsGrid.vue': moduleDefault(StatsStub),
  '@/components/groups/GroupTokens.vue': moduleDefault(TokensStub),
  '@/components/groups/GroupDetailSkeleton.vue': moduleDefault(Empty),
  '@/components/groups/GroupRoles.vue': moduleDefault(defineComponent({ props: { canManage: Boolean }, setup: (p) => () => h('div', { 'data-roles-manage': String(p.canManage) }) })),
  '@/components/groups/JoinRequestButton.vue': moduleDefault(Empty),
  '@/components/groups/JoinRequestsInbox.vue': moduleDefault(InboxStub),
  '@/components/groups/RenameGroupDialog.vue': moduleDefault(Empty),
  '@/components/groups/DeleteGroupDialog.vue': moduleDefault(DeleteDialogStub),
  '@/components/groups/UsageHistoryChart.vue': moduleDefault(Empty),
  '@/components/policies/PoliciesSection.vue': moduleDefault(defineComponent({ props: { revision: Number }, setup: (p) => () => h('div', { 'data-policies-revision': String(p.revision) }) })),
  '@/components/policies/EffectivePolicies.vue': moduleDefault(Empty),
  '@/components/settings/tabActions': { TAB_ACTIONS: Symbol('tab actions') },
})

const hiddenFeatures = new Set<string>()

async function mount(initial: string, onDeleted?: () => void) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/app/groups', name: 'groups', component: Empty },
      { path: '/app/groups/:id', name: 'group', component: Empty },
      { path: '/app/metadata/:id', name: 'dataset', component: Empty },
      { path: '/app/metadata', name: 'datasets', component: Empty },
      { path: '/app/data/:bucketId', name: 'bucket', component: Empty },
      { path: '/app/nodes/:nodeId', name: 'node', component: Empty },
    ],
  })
  await router.push(initial)
  await router.isReady()
  const mounted = await mountApp(GroupDetail, { router, props: { groupId: 'g1', onDeleted } })
  await flush()
  await flush()
  return { ...mounted, router }
}

// The tab setter replaces the route without awaiting it; drain microtasks
// until the navigation lands rather than waiting on a clock.
async function settled(router: Router, expected: string | undefined) {
  for (let round = 0; round < 20; round += 1) {
    if (router.currentRoute.value.query.tab === expected) return
    await flush()
  }
}

describe('key requests that a change of the members could not open', () => {
  it('stay on the page with their buckets until none is left', async () => {
    missedKeys.value = { g1: [{ user_id: 'u1', bucket: 'reef-raw' }, { user_id: 'u2', bucket: 'reef-raw' }], g2: [{ user_id: 'u3', bucket: 'other' }] }
    const { root } = await mount('/app/groups/g1?tab=members')
    expect(content(root)).toContain('the encryption keys of reef-raw could not all be requested for 2 members.')
    missedKeys.value = { g1: [{ user_id: 'u1' }] }
    await flush()
    expect(content(root)).toContain('the encryption keys of the encrypted buckets could not all be requested for 1 member.')
    missedKeys.value = { g1: [] }
    await flush()
    expect(content(root)).not.toContain('could not all be requested')
  })
})

describe('Group detail tabs', () => {
  beforeEach(() => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
  })

  it('keeps every tab on the group route', async () => {
    const { root, router, errors } = await mount('/app/groups/g1?tab=members')
    expect(errors).toEqual([])

    for (const name of TAB_NAMES) {
      // The daily tabs stand in the row; the others are entries of the More menu.
      const label = { roles: 'Roles', policies: 'Request policies', audit: 'Audit trail', features: 'Features', plugins: 'Plugins', secrets: 'Secrets' }[name]
      await click(element(root, (node) => (label ? node.tag === 'div' && Boolean(node.props.onClick) && content(node).trim() === label : node.props['data-tab'] === name)))
      const expected = name === 'stats' ? undefined : name
      await settled(router, expected)
      expect(router.currentRoute.value.query.tab).toBe(expected)
      expect(router.currentRoute.value.params.id).toBe('g1')
      expect(router.currentRoute.value.name).toBe('group')
      expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe(name)
    }
  })

  it('keeps the audit trail to group admins', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const { root } = await mount('/app/groups/g1?tab=audit')
    expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('stats')
    expect(nodes(root).some((node) => node.props['data-tab'] === 'audit')).toBe(false)
  })

  it('keeps the group secrets to group admins', async () => {
    const admin = await mount('/app/groups/g1?tab=secrets')
    expect(element(admin.root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('secrets')
    expect(element(admin.root, (node) => node.props['data-secrets-panel'] !== undefined).props['data-secrets-panel']).toBe('group:g1:true')

    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const { root } = await mount('/app/groups/g1?tab=secrets')
    expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('stats')
    expect(nodes(root).some((node) => node.props['data-tab'] === 'secrets' || node.props['data-secrets-panel'] !== undefined)).toBe(false)
  })

  it('names the role of a member who only reads', async () => {
    const viewer = { ...MEMBER_ROLE, name: 'viewer' }
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [viewer] }
    expect(content(element((await mount('/app/groups/g1')).root, (node) => node.tag === 'header'))).toContain('Viewer')
    const user = { ...MEMBER_ROLE, name: 'user', permissions: { [`/${REALM}/g/g1/data/**`]: 'write' } }
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [user] }
    const header = content(element((await mount('/app/groups/g1')).root, (node) => node.tag === 'header'))
    expect(header).toContain('Member')
    expect(header).not.toContain('Viewer')
  })

  it('reads the group, the open tab and what waits for approval again from the page header', async () => {
    const { root } = await mount('/app/groups/g1?tab=policies')
    const revision = () => element(root, (node) => node.props['data-policies-revision'] !== undefined).props['data-policies-revision']
    expect(revision()).toBe('0')
    getGroupUsage.mockClear()
    reloadApprovals.mockClear()
    await click(element(root, (node) => node.props['data-refresh'] !== undefined))
    expect(revision()).toBe('1')
    expect(getGroupUsage).toHaveBeenCalledOnce()
    expect(reloadApprovals).toHaveBeenCalledOnce()
  })

  it('opens the tab a deep link names', async () => {
    const { root } = await mount('/app/groups/g1?tab=roles')
    expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('roles')
  })

  it('opens deep-linked data sources when both of its features are hidden', async () => {
    hiddenFeatures.add('connectors').add('repositories')
    try {
      for (const link of ['/app/groups/g1?tab=sources', '/app/groups/g1?connector=c1']) {
        const { root } = await mount(link)
        expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('sources')
        expect(nodes(root).some((node) => node.props['data-tab'] === 'sources')).toBe(false)
      }
    } finally {
      hiddenFeatures.clear()
    }
  })
})

describe('Group tab counts', () => {
  function tabText(root: Parameters<typeof nodes>[0], name: string) {
    return content(element(root, (node) => node.props['data-tab'] === name))
  }

  beforeEach(() => {
    listGroupConnectors.mockClear()
    listGroupBackends.mockClear()
  })

  it('loads the source and storage counts before a tab is opened', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    const { root, errors } = await mount('/app/groups/g1')
    expect(errors).toEqual([])
    expect(listGroupConnectors).toHaveBeenCalledWith('g1')
    expect(listGroupBackends).toHaveBeenCalledWith('g1')
    expect(tabText(root, 'sources')).toContain('2')
    expect(tabText(root, 'storage')).toContain('3')
  })

  it('merges only the members of one distributed bucket into a row', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    const hit = (bucket: string, node_id: string, set_id?: string) => ({ arn: '', bucket, node_id, group_id: 'g1', created_at: '', set_id })
    searchBuckets.mockResolvedValueOnce({ hits: [hit('reef', 'n1'), hit('reef', 'n2'), hit('shared', 'n1', 's1'), hit('shared', 'n2', 's1')], nodes_failed: 0, next_cursor: null })
    const { root } = await mount('/app/groups/g1')
    const opens = nodes(root).filter((node) => node.tag === 'a' && ['reef', 'shared'].includes(content(node).trim()))

    expect(opens.map((node) => content(node).trim())).toEqual(['reef', 'reef', 'shared'])
    // Only the distributed bucket asks whether it is still pending.
    const pending = nodes(root).filter((node) => node.props['data-pending-set'])
    expect(pending.map((node) => [node.props['data-pending-set'], node.props['data-admin']])).toEqual([['s1', 'true']])
    searchBuckets.mockClear()
    await click(pending[0]!)
    await flush()
    expect(searchBuckets).toHaveBeenCalledWith('', expect.objectContaining({ groupId: 'g1' }))
  })

  it('pages the buckets of the group by cursor and counts them only on one page', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    const hit = (bucket: string) => ({ arn: '', bucket, node_id: 'n1', group_id: 'g1', created_at: '' })
    searchBuckets.mockResolvedValueOnce({ hits: [hit('first')], nodes_failed: 0, next_cursor: 'c2' }).mockResolvedValueOnce({ hits: [hit('later')], nodes_failed: 0, next_cursor: null })
    const { root } = await mount('/app/groups/g1')
    expect(content(element(root, (node) => node.props['data-cell'] === 'Files'))).not.toContain('bucket')

    await click(element(root, (node) => node.props['aria-label'] === 'Next page'))
    await flush()
    expect(searchBuckets).toHaveBeenLastCalledWith('', expect.objectContaining({ groupId: 'g1', cursor: 'c2' }))
    expect(content(root)).toContain('later')
  })

  it('counts the objects of the whole realm, not of the asked node', async () => {
    getGroupUsage.mockResolvedValueOnce({ quota: null, buckets: 0, objects: 0, referenced_bytes: 0, realm: { buckets: 7, objects: 44438129, logical_bytes: 0, referenced_bytes: 0 } })
    const { root } = await mount('/app/groups/g1')

    expect(content(element(root, (node) => node.props['data-cell'] === 'Files'))).toContain('44438129')
  })

  it('draws the figure bars once every bucket answered and names what no bucket reported', async () => {
    const parts = (root: HostNode, label: string) => element(root, (node) => node.props['data-cell'] === label).props['data-parts']
    const answer = () => {
      getGroupUsage.mockResolvedValueOnce({ quota: null, buckets: 2, objects: 10, referenced_bytes: 0, realm: { buckets: 2, objects: 10, logical_bytes: 100, referenced_bytes: 0 } })
      searchBuckets.mockResolvedValueOnce({ hits: ['raw', 'tables'].map((bucket) => ({ arn: '', bucket, node_id: 'n1', group_id: 'g1', created_at: '' })), nodes_failed: 0, next_cursor: null })
    }
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    answer()
    const waiting = await mount('/app/groups/g1')
    expect(parts(waiting.root, 'Storage')).toBeUndefined()
    expect(parts(waiting.root, 'Datasets')).toBeUndefined()

    bucketUsage.set('raw', { logical_bytes: 60, objects: 4 })
    bucketUsage.set('tables', null)
    answer()
    const { root } = await mount('/app/groups/g1')
    expect(parts(root, 'Storage')).toBe('raw 60, Other buckets 40')
    expect(parts(root, 'Files')).toBe('raw 4, Other buckets 6')
    expect(parts(root, 'Run records')).toBe('Public 0, Group only 0')
    bucketUsage.clear()
  })

  it('fills the quota bar with what the quota charges, replicas included', async () => {
    const quota = { quota_bytes: 100, ceiling_bytes: 110, warn_threshold_percent: 80, warning: true, used_bytes: 95 }
    getGroupUsage.mockResolvedValueOnce({ quota, buckets: 0, objects: 0, referenced_bytes: 0, realm: { buckets: 1, objects: 1, logical_bytes: 60, referenced_bytes: 0 } })
    const { root } = await mount('/app/groups/g1')
    const storage = element(root, (node) => node.props['data-cell'] === 'Storage')

    expect(element(storage, (node) => node.props['data-quota-used'] !== undefined).props['data-quota-used']).toBe('95')
    expect(content(storage)).toContain('95\u00a0B')
  })

  it('says a failed usage read instead of hiding storage and quota, and stays quiet where the node has no usage', async () => {
    getGroupUsage.mockRejectedValueOnce(new Api.ApiError(503, 'usage is down'))
    const failed = await mount('/app/groups/g1')
    expect(content(failed.root)).toContain('Storage and quota could not be read: usage is down')
    expect(nodes(failed.root).some((node) => node.props['data-cell'] === 'Storage')).toBe(false)

    getGroupUsage.mockRejectedValueOnce(new Api.ApiError(404, 'not found'))
    const old = await mount('/app/groups/g1')
    expect(content(old.root)).not.toContain('could not be read')
  })

  it('shows the plain stored total when the group has no byte limit', async () => {
    const quota = { quota_bytes: null, ceiling_bytes: null, warn_threshold_percent: 80, warning: false, used_bytes: 95 }
    getGroupUsage.mockResolvedValueOnce({ quota, buckets: 0, objects: 0, referenced_bytes: 0, realm: { buckets: 1, objects: 1, logical_bytes: 60, referenced_bytes: 0 } })
    const { root } = await mount('/app/groups/g1')
    const storage = element(root, (node) => node.props['data-cell'] === 'Storage')

    expect(content(storage)).toContain('60\u00a0B')
    expect(content(storage)).not.toContain('95\u00a0B')
  })

  it('tells the storage tab which bucket the dataset location uses', async () => {
    const located = { ...group.value, roles: [ADMIN_ROLE], dataset_location: { bucket: 'datasets-g1', prefix: '' } }
    group.value = located
    const { root } = await mount('/app/groups/g1?tab=storage')
    expect(nodes(root).some((node) => node.props['data-dataset-bucket'] === 'datasets-g1')).toBe(true)
  })

  it('skips the storage count for a member who is not an admin', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const { root } = await mount('/app/groups/g1')
    expect(listGroupBackends).not.toHaveBeenCalled()
    expect(tabText(root, 'sources')).toContain('2')
  })

  it('keeps the count unknown when the node refuses it', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    listGroupBackends.mockRejectedValueOnce(new Api.ApiError(403, 'forbidden'))
    const { root, errors } = await mount('/app/groups/g1')
    expect(errors).toEqual([])
    expect(tabText(root, 'storage').trim()).toBe('Storage')
  })
})

describe('Group delete control', () => {
  function deleteButton(root: Parameters<typeof nodes>[0]) {
    return nodes(root).find((node) => content(node).trim() === 'Delete group' && 'onClick' in node.props)
  }
  function deleteDialog(root: Parameters<typeof nodes>[0]) {
    return element(root, (node) => 'data-delete-dialog' in node.props)
  }

  beforeEach(() => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    writesDisabled.value = false
  })

  it('offers the delete only to a group admin', async () => {
    expect(deleteButton((await mount('/app/groups/g1')).root)).toBeDefined()

    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    expect(deleteButton((await mount('/app/groups/g1')).root)).toBeUndefined()
  })

  it('opens the delete dialog and passes its result to the page', async () => {
    const onDeleted = vi.fn()
    const { root } = await mount('/app/groups/g1', onDeleted)

    expect(deleteDialog(root).props['data-delete-dialog']).toBe('false')
    await click(deleteButton(root)!)
    expect(deleteDialog(root).props['data-delete-dialog']).toBe('true')

    await click(deleteDialog(root))
    expect(onDeleted).toHaveBeenCalledOnce()
  })

  it('leaves the delete out of the menu without a connection', async () => {
    writesDisabled.value = true
    const { root } = await mount('/app/groups/g1')

    expect(deleteButton(root)).toBeUndefined()
  })
})

describe('Group rename control', () => {
  function renameButtons(root: Parameters<typeof nodes>[0]) {
    return nodes(root).filter((node) => node.props['aria-label'] === 'Rename group')
  }

  it('offers the rename only to a group admin', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    expect(renameButtons((await mount('/app/groups/g1')).root)).toHaveLength(1)

    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    expect(renameButtons((await mount('/app/groups/g1')).root)).toHaveLength(0)
  })
})


describe('Group notifications', () => {
  beforeEach(() => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    joinRequestsEnabled.value = true
    inboxCount.value = null
    inboxError.value = null
  })

  it('shows the pending request box in the header and links to Members', async () => {
    const mounted = await mount('/app/groups/g1')
    const notices = () => nodes(mounted.root).filter((node) => node.props['aria-label'] === 'You have unanswered join requests')
    const overview = element(mounted.root, (node) => node.props['data-panel'] === 'stats')
    const members = element(mounted.root, (node) => node.props['data-panel'] === 'members')
    expect(notices()).toHaveLength(0)
    expect(content(overview)).not.toContain('Pending request inbox')
    expect(content(members)).toContain('Pending request inbox')
    expect(members.props.class).toContain('hidden')
    inboxCount.value = 2
    await flush()
    const notice = notices()[0]!
    const header = element(mounted.root, (node) => node.tag === 'header')
    const tabs = element(mounted.root, (node) => node.props['data-active'] !== undefined)
    const all = nodes(mounted.root)
    const menu = element(header, (node) => node.props['aria-label'] === 'More group actions')
    expect(nodes(header)).toContain(notice)
    expect(all.indexOf(notice)).toBeLessThan(all.indexOf(menu))
    expect(all.indexOf(notice)).toBeGreaterThan(all.indexOf(element(header, (node) => node.tag === 'h1')))
    expect(all.indexOf(notice)).toBeLessThan(all.indexOf(tabs))
    expect(notice.props.variant).toBe('outline')
    expect(notice.props.size).toBe('sm')
    expect(content(mounted.root)).not.toContain('Group notifications')
    expect(nodes(overview)).not.toContain(notice)
    await click(notice)
    await settled(mounted.router, 'members')
    expect(mounted.router.currentRoute.value.query.tab).toBe('members')
    expect(members.props.class).not.toContain('hidden')
    expect(notices()).toHaveLength(0)
    await click(element(mounted.root, (node) => node.props['data-tab'] === 'stats'))
    await settled(mounted.router, undefined)
    expect(notices()).toHaveLength(1)
    inboxCount.value = 0
    await flush()
    expect(notices()).toHaveLength(0)
    inboxCount.value = null
    inboxError.value = 'Unavailable'
    await flush()
    expect(notices()).toHaveLength(0)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shows the wait on Leave group, sends it once and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    leaveGroup.mockReturnValueOnce(new Promise<undefined>((_, reject) => (refuse = reject)))
    const mounted = await mount('/app/groups/g1')
    const menu = () => element(mounted.root, (node) => node.props['aria-label'] === 'More group actions')
    const leave = () => element(mounted.root, (node) => content(node).trim() === 'Leave group' && 'onClick' in node.props)
    await click(leave())
    expect(leaveGroup).not.toHaveBeenCalled()
    const question = String(element(mounted.root, (node) => String(node.props['data-confirm'] ?? '').startsWith('Leave ')).props['data-confirm'])
    await confirmAsked(mounted.root, question)
    await flush()
    expect(menu().props['aria-busy']).toBe(true)
    expect(menu().props.disabled).toBe(true)
    expect(content(menu())).toContain('Leaving the group')
    await confirmAsked(mounted.root, question)
    expect(leaveGroup).toHaveBeenCalledTimes(1)
    refuse(new Error('last admin'))
    await flush()
    expect(menu().props['aria-busy']).toBe(false)
    expect(menu().props.disabled).toBe(false)
    expect(content(mounted.root)).toContain('last admin')
    // The refusal stays readable once the question is closed.
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Close it'))
    expect(content(mounted.root)).toContain('last admin')
    mounted.app.unmount()
  })

  it('hides the request box from regular group members', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const mounted = await mount('/app/groups/g1')
    expect(nodes(mounted.root).some((node) => node.props['aria-label'] === 'Join requests' || node.props['aria-label'] === 'You have unanswered join requests')).toBe(false)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})

describe('Group statistics and tokens', () => {
  beforeEach(() => {
    getGroupStatistics.mockClear()
    canAdminGroups.value = false
  })

  it('shows the statistics and tokens to a group admin', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
    const { root, errors } = await mount('/app/groups/g1?tab=members')
    expect(errors).toEqual([])
    expect(getGroupStatistics).toHaveBeenCalledWith('g1', {})
    expect(nodes(root).some((node) => node.props['data-stats'] === '3')).toBe(true)
    expect(nodes(root).some((node) => node.props['data-tokens'] === 'g1')).toBe(true)
  })

  it('hides both from a member who is no admin', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const { root } = await mount('/app/groups/g1?tab=members')
    expect(getGroupStatistics).not.toHaveBeenCalled()
    expect(nodes(root).some((node) => node.props['data-tokens'] !== undefined)).toBe(false)
  })

  it('shows both to a realm groups administrator who is no member', async () => {
    canAdminGroups.value = true
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [] }
    const { root } = await mount('/app/groups/g1?tab=members')
    expect(getGroupStatistics).toHaveBeenCalledWith('g1', {})
    expect(nodes(root).some((node) => node.props['data-tokens'] === 'g1')).toBe(true)
  })
})

describe('Group approvals tab', () => {
  const tabOf = (root: Parameters<typeof nodes>[0]) => nodes(root).find((node) => node.props['data-tab'] === 'approvals')

  beforeEach(() => {
    canAdminGroups.value = false
    approvalCount.value = null
    approvalScopes.length = 0
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [ADMIN_ROLE] }
  })

  it('shows the waiting count once every kind answered, and none while unknown or zero', async () => {
    const { root } = await mount('/app/groups/g1')
    expect(approvalScopes.at(-1)!()).toEqual({ groupId: 'g1', groupAdmin: true })
    expect(content(tabOf(root)!).trim()).toBe('Approvals')
    approvalCount.value = 3
    await flush()
    expect(content(tabOf(root)!)).toContain('3')
    approvalCount.value = 0
    await flush()
    expect(content(tabOf(root)!).trim()).toBe('Approvals')
  })

  it('opens the list from a deep link for a member who is no admin', async () => {
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [MEMBER_ROLE] }
    const { root } = await mount('/app/groups/g1?tab=approvals')
    expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('approvals')
    expect(nodes(root).some((node) => node.props['data-approvals'] === 'g1')).toBe(true)
    expect(approvalScopes.at(-1)!()).toEqual({ groupId: 'g1', groupAdmin: false })
  })

  it('reads nothing and shows no tab for a realm administrator who is no member', async () => {
    canAdminGroups.value = true
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [] }
    const { root } = await mount('/app/groups/g1?tab=approvals')
    expect(tabOf(root)).toBeUndefined()
    expect(element(root, (node) => node.props['data-active'] !== undefined).props['data-active']).toBe('stats')
    expect(approvalScopes.at(-1)!().groupId).toBe('')
  })
})

describe('Group management by rights', () => {
  it('lets a custom role with full group rights manage members, roles, tokens and join requests', async () => {
    const leads: Role = {
      role_id: 'r3',
      name: 'leads',
      permissions: { [`/${REALM}/g/g1/**`]: 'Write' },
      assigned_users: ['user-1'],
    }
    canAdminGroups.value = false
    joinRequestsEnabled.value = true
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [leads] }
    try {
      const { root, errors } = await mount('/app/groups/g1?tab=members')
      expect(errors).toEqual([])
      expect(element(root, (node) => node.props['data-members-manage'] !== undefined).props['data-members-manage']).toBe('true')
      expect(element(root, (node) => node.props['data-roles-manage'] !== undefined).props['data-roles-manage']).toBe('true')
      expect(content(root)).toContain('Add member')
      expect(content(root)).toContain('Pending request inbox')
      expect(nodes(root).some((node) => node.props['data-tokens'] === 'g1')).toBe(true)
      expect(content(element(root, (node) => node.tag === 'header'))).toContain('Admin')
    } finally {
      joinRequestsEnabled.value = false
    }
  })

  it('lets a role with admin/** manage members but not roles, as the node does', async () => {
    const helpers: Role = {
      role_id: 'r4',
      name: 'helpers',
      permissions: { [`/${REALM}/g/g1/admin/**`]: 'Write' },
      assigned_users: ['user-1'],
    }
    canAdminGroups.value = false
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [helpers] }
    const { root, errors } = await mount('/app/groups/g1?tab=members')
    expect(errors).toEqual([])
    expect(element(root, (node) => node.props['data-members-manage'] !== undefined).props['data-members-manage']).toBe('true')
    expect(element(root, (node) => node.props['data-roles-manage'] !== undefined).props['data-roles-manage']).toBe('false')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Rename group')).toBe(false)
  })

  it('lets an administrator of the realm\'s groups rename a group', async () => {
    canAdminGroups.value = true
    group.value = { display_name: 'Genomics lab', group_id: 'g1', realm_id: REALM, roles: [] }
    try {
      const { root, errors } = await mount('/app/groups/g1')
      expect(errors).toEqual([])
      // Without a menu the button stays on a phone too.
      expect(element(root, (node) => node.props['aria-label'] === 'Rename group').props.class).not.toContain('max-sm:hidden')
    } finally {
      canAdminGroups.value = false
    }
  })
})
