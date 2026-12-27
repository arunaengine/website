<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import ShareNames from '@/components/dashboard/ShareNames.vue'
import RecentRunsCard from '@/components/dashboard/RecentRunsCard.vue'
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Pagination from '@/components/ui/Pagination.vue'
import NextStep from '@/components/ui/NextStep.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import QuotaBar from '@/components/ui/QuotaBar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ConnectorsSection from '@/components/groups/ConnectorsSection.vue'
import RepositoriesSection from '@/components/groups/RepositoriesSection.vue'
import StorageSection from '@/components/groups/StorageSection.vue'
import GroupLocationSection from '@/components/groups/GroupLocationSection.vue'
import GroupAuditTrail from '@/components/groups/GroupAuditTrail.vue'
import PendingSet from '@/components/distributed/PendingSet.vue'
import GroupFeatures from '@/components/settings/GroupFeatures.vue'
import GroupPlugins from '@/components/plugins/GroupPlugins.vue'
import SecretsPanel from '@/components/secrets/SecretsPanel.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import GroupApprovals from '@/components/approvals/GroupApprovals.vue'
import { useApprovals } from '@/components/approvals/useApprovals'
import PoliciesSection from '@/components/policies/PoliciesSection.vue'
import EffectivePolicies from '@/components/policies/EffectivePolicies.vue'
import GroupMark from '@/components/groups/GroupMark.vue'
import GroupMembers from '@/components/groups/GroupMembers.vue'
import GroupStatsGrid from '@/components/groups/GroupStatsGrid.vue'
import GroupTokens from '@/components/groups/GroupTokens.vue'
import GroupDetailSkeleton from '@/components/groups/GroupDetailSkeleton.vue'
import GroupRoles from '@/components/groups/GroupRoles.vue'
import JoinRequestButton from '@/components/groups/JoinRequestButton.vue'
import JoinRequestsInbox from '@/components/groups/JoinRequestsInbox.vue'
import RenameGroupDialog from '@/components/groups/RenameGroupDialog.vue'
import DeleteGroupDialog from '@/components/groups/DeleteGroupDialog.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { TAB_ACTIONS } from '@/components/settings/tabActions'
import UsageHistoryChart from '@/components/groups/UsageHistoryChart.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import { computed, nextTick, provide, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Activity, Cable, ChartArea, ChevronDown, ChevronRight, ClipboardCheck, Copy, Ellipsis, FileJson2, Files, Gavel, HardDrive, IdCard, Inbox, Key, LayoutDashboard, ListChecks, LogOut, Package, Pencil, Plug, RefreshCw, ScrollText, SlidersHorizontal, Table2, Trash2, UserPlus, Users, Workflow } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { crateTypeOf } from '@/lib/crateType'
import { useJoinRequests } from '@/composables/useJoinRequests'
import { useRefresh } from '@/composables/useRefresh'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { hasGroupWrite, isGroupAdmin, isRunAccount, isRunRole } from '@/lib/groupAdmin'
import { writesInGroup } from '@/composables/useWorkflowCatalog'
import { assessQuota, quotaCountedBytes, referencedBytes, storedLogicalBytes, QUOTA_STATE_BADGES } from '@/lib/quota'
import { featureEnabled } from '@/lib/config'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { errorMessage, formatBinary, formatBytes, formatNumber, relativeTime, truncateMiddle } from '@/lib/utils'
import { useRouteTab } from '@/composables/useRouteTab'
import { useRemotePicker } from '@/composables/usePicker'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useRealmSnapshot } from '@/composables/useRealmSnapshot'
import { useRecentRuns } from '@/composables/useRecentRuns'
import { useListedUsage } from '@/composables/useBucketUsage'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { foldedShares, steppedShares } from '@/components/dashboard/shareSteps'
import type { Share } from '@/components/ui/ShareBar.vue'
import { nodeName } from '@/components/nodes/node-display'
import { formatCount } from '@/lib/formatCount'
import { isActiveTesState, TES_GROUP_TAG } from '@/lib/tes'
import {
  ApiError,
  type GroupDetailResponse,
  type BucketSearchHit,
  type GroupBackendResponse,
  type GroupMember,
  type MetadataDocumentListItem,
  type UsageHistoryPoint,
  type UsageResponse,
  type GroupStatistics,
  getGroupStatistics,
} from '@/lib/api'
import { missedKeys } from '@/composables/aruna/groups'
import { refreshContext, sessionEpoch } from '@/composables/aruna/state'

const props = defineProps<{ groupId: string; name?: string }>()
const emit = defineEmits<{ (e: 'left'): void; (e: 'deleted'): void }>()

const {
  getGroup,
  getGroupUsage,
  getGroupUsageHistory,
  listGroupMembers,
  listGroupMetadata,
  listGroupConnectors,
  listGroupBackends,
  leaveGroup,
  searchBuckets,
  toMetadataDoc,
  saving,
  currentUser,
  canAdminGroups,
  isRealmAdmin,
} = useAruna()
const { writesDisabled } = useConnectivity()
const { joinRequestsEnabled } = useJoinRequests()
const route = useRoute()

// One-shot deep-link scroll to the storage section. Set per navigation (in the
// groupId watch) and consumed after the first successful reload, so @changed
// reloads from member/role edits don't yank the viewport.
let storageAnchorPending = false

const DOC_LIMIT = 8
// Enough to count public and group only ones in most groups; the list itself shows DOC_LIMIT rows.
const DOC_READ = 50
const joinRequestCount = ref<number | null>(null)
const joinRequestError = ref<string | null>(null)
const renameOpen = ref(false)

const group = ref<GroupDetailResponse | null>(null)
const members = ref<GroupMember[]>([])
// Approved workflows and applets run under accounts of their own, which the node keeps as members.
const people = computed(() => members.value.filter((member) => !isRunAccount(member)))
const manageable = computed(() => (group.value?.roles ?? []).filter((role) => !isRunRole(role)))
const membersHidden = ref(false)
// A grant holds although some of its key requests for encrypted buckets failed.
const keyWarning = computed(() => {
  const missed = missedKeys.value[props.groupId] ?? []
  if (!missed.length) return ''
  const people = new Set(missed.map((entry) => entry.user_id)).size
  const buckets = [...new Set(missed.flatMap((entry) => entry.bucket ?? []))].join(', ')
  return `The change is saved, but the encryption keys of ${buckets || 'the encrypted buckets'} could not all be requested for ${people === 1 ? '1 member' : `${people} members`}.`
})
const loadError = ref<string | null>(null)
const leaveError = ref<string | null>(null)
const leaving = ref(false)
const leaveOpen = ref(false)
const deleteOpen = ref(false)
const loadingDetail = ref(false)
const usage = ref<UsageResponse | null>(null)
const usageError = ref<string | null>(null)
const docs = ref<MetadataDocumentListItem[] | null>(null)
const docsError = ref<string | null>(null)
// Only the latest reload writes state: a group switch must not be overwritten
// by the requests of the group left behind.
let reloadSeq = 0
const quotaStatus = computed(() => usage.value?.quota ?? null)
// The counter the backend QuotaGate enforces against (logical plus charged replicas).
const usedBytes = computed(() => (usage.value ? quotaCountedBytes(usage.value) : 0))
// Without a byte limit the figure is the plain stored total.
const storageBytes = computed(() =>
  quotaStatus.value?.quota_bytes != null ? usedBytes.value : usage.value ? storedLogicalBytes(usage.value) : 0,
)
const referenceBytes = computed(() => (usage.value ? referencedBytes(usage.value) : 0))
const quotaAssessment = computed(() => assessQuota(quotaStatus.value, usedBytes.value))
const quotaBadge = computed(() => QUOTA_STATE_BADGES[quotaAssessment.value.state])
const objectCounts = computed(() => {
  const value = usage.value
  if (!value || typeof value.objects !== 'number') return null
  // The realm-wide count, as for the bytes above; the node's own count misses other nodes.
  return { total: value.realm?.objects ?? value.objects }
})
// The group's own counters from its usage, never the approximate document estimate.
// Whether every dataset and run record of the group is in the list that was read.
const docsRead = computed(() => docs.value !== null && docs.value.length < DOC_READ)
// Who may read the records of one kind, once every one of them is in that list.
function visibilityOf(kind: string, count: number | null | undefined) {
  const sets = (docs.value ?? []).filter((doc) => kindWord(doc) === kind)
  if (!sets.length || sets.length !== count) return null
  const open = sets.filter((doc) => doc.public).length
  return { open, closed: sets.length - open }
}
const visibility = computed(() => visibilityOf('', purposeCounts.value.datasets))
const runVisibility = computed(() => visibilityOf('Run record', purposeCounts.value.runs))
const purposeCounts = computed(() => ({
  datasets: usage.value?.dataset_count,
  profiles: usage.value?.profile_count,
  runs: usage.value?.process_run_count,
}))
function purposeCountLabel(value: number | null | undefined): string {
  return value == null ? 'Unknown' : formatNumber(value)
}

// Usage history is gated off by default: the backend endpoint does not exist
// yet (aruna#250). With the flag off, loadHistory() short-circuits before any
// fetch and the whole section is hidden.
const usageHistoryEnabled = featureEnabled('usageHistory')
const historyRange = ref<'7d' | '30d' | '90d'>('30d')
const historyPoints = ref<UsageHistoryPoint[] | null>(null)
const historyLoading = ref(false)
const historyError = ref<string | null>(null)
const historyUnsupported = ref(false)
// Guards against out-of-order responses when the range switches or the group
// changes while a fetch is in flight: only the latest request writes state.
let historySeq = 0

async function loadHistory() {
  if (!usageHistoryEnabled) return
  const seq = ++historySeq
  historyLoading.value = true
  historyError.value = null
  historyUnsupported.value = false
  const days = { '7d': 7, '30d': 30, '90d': 90 }[historyRange.value]
  const to = new Date()
  const from = new Date(to.getTime() - days * 86_400_000)
  try {
    const response = await getGroupUsageHistory(props.groupId, {
      from: from.toISOString(),
      to: to.toISOString(),
      resolution: days === 7 ? 'hour' : 'day',
    })
    if (seq !== historySeq) return
    historyPoints.value = response.points
  } catch (err) {
    if (seq !== historySeq) return
    historyPoints.value = null
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) historyUnsupported.value = true
    else historyError.value = errorMessage(err)
  } finally {
    if (seq === historySeq) historyLoading.value = false
  }
}

const isMember = computed(() =>
  Boolean(group.value?.roles.some((role) => role.assigned_users?.includes(currentUser.value?.id ?? ''))),
)
// The rights below the group's admin path, as the node asks for them; the name of a role says nothing.
const canAdminGroup = computed(() => isGroupAdmin(group.value, currentUser.value?.id ?? ''))
const canManage = canAdminGroup
const adminBelow = (path: string) =>
  Boolean(group.value && hasGroupWrite(group.value, `/${group.value.realm_id}/g/${group.value.group_id}/admin/${path}`, currentUser.value?.id ?? ''))
const canAdminStorage = computed(() => adminBelow('**'))
const canAdminPolicies = computed(() => adminBelow('config'))
const canManageMembers = computed(() => adminBelow('users/**'))
const mayJoin = computed(() => !isMember.value && joinRequestsEnabled.value && Boolean(currentUser.value))
// A member whose roles grant no WRITE only reads; the header names those roles as Members does.
const readRoles = computed(() => {
  const own = group.value?.roles.filter((role) => role.assigned_users?.includes(currentUser.value?.id ?? '')) ?? []
  return writesInGroup(own) ? '' : own.map((role) => role.name.charAt(0).toUpperCase() + role.name.slice(1)).join(', ')
})
// Group admins and realm group administrators see counts and tokens, never more data.
const canSeeAccess = computed(() => canManage.value || canAdminGroups.value)
const groupStats = ref<GroupStatistics | null>(null)
const groupStatsError = ref<string | null>(null)
const tokensKey = ref(0)
let statsSeq = 0

async function loadStats() {
  const seq = ++statsSeq
  groupStats.value = null
  groupStatsError.value = null
  if (!canSeeAccess.value) return
  const { epoch, client } = refreshContext()
  try {
    const stats = await getGroupStatistics(props.groupId, client)
    if (seq === statsSeq && epoch === sessionEpoch.value) groupStats.value = stats
  } catch (err) {
    if (seq === statsSeq && epoch === sessionEpoch.value) groupStatsError.value = errorMessage(err)
  }
}

watch([() => props.groupId, canSeeAccess, sessionEpoch, tokensKey], () => void loadStats(), { immediate: true })

const connectorCount = ref<number | null>(null)
const backendCount = ref<number | null>(null)
const storageTick = ref(0)
const groupBackends = ref<GroupBackendResponse[]>([])

// Connector management: WRITE on /{realm}/g/{gid}/data/**.
const canWriteData = computed(() => {
  const detail = group.value
  if (!detail) return false
  return hasGroupWrite(detail, `/${detail.realm_id}/g/${detail.group_id}/data/**`, currentUser.value?.id ?? '')
})

// Repository connectors: WRITE on /{realm}/g/{gid}/meta/**.
const canWriteMeta = computed(() => {
  const detail = group.value
  if (!detail) return false
  return hasGroupWrite(detail, `/${detail.realm_id}/g/${detail.group_id}/meta/**`, currentUser.value?.id ?? '')
})


// Reading a group's policies already needs admin/config, so the tab tracks
// group admin rather than membership.
const policiesTabVisible = computed(() => featureEnabled('policies') && canAdminPolicies.value)

const { shown } = usePortalFeatures()
// Hidden features lose their tab trigger and sections; a deep link still opens them.
const sourcesVisible = computed(() => isMember.value && (shown('connectors') || shown('repositories')))
const connectorLinked = computed(() => typeof route.query.connector === 'string')
// The node lets a member of the group or a realm admin read its features in effect.
const featuresVisible = computed(() => isMember.value || isRealmAdmin.value)
// What waits for approval is read with the group, so its tab shows the count before it opens.
const approvals = useApprovals(() => ({ groupId: isMember.value ? props.groupId : '', groupAdmin: canAdminGroup.value }))

const groupTabs = computed<Array<{ value: string; label: string; icon: Component; count?: number | null; waiting?: number }>>(() => [
  { value: 'stats', label: 'Overview', icon: LayoutDashboard },
  { value: 'members', label: 'Members', icon: Users, count: membersHidden.value ? undefined : people.value.length },
  { value: 'roles', label: 'Roles', icon: IdCard, count: group.value ? manageable.value.length : undefined },
  ...(sourcesVisible.value ? [{ value: 'sources', label: 'Data sources', icon: Cable, count: shown('connectors') ? connectorCount.value : undefined }] : []),
  ...(canAdminStorage.value ? [{ value: 'storage', label: 'Storage', icon: HardDrive, count: backendCount.value }] : []),
  ...(policiesTabVisible.value ? [{ value: 'policies', label: 'Request policies', icon: Gavel }] : []),
  ...(isMember.value ? [{ value: 'approvals', label: 'Approvals', icon: ClipboardCheck, waiting: approvals.count.value || undefined }] : []),
  ...(isMember.value ? [{ value: 'plugins', label: 'Plugins', icon: Plug }] : []),
  ...(featuresVisible.value ? [{ value: 'features', label: 'Features', icon: SlidersHorizontal }] : []),
  ...(canAdminGroup.value ? [{ value: 'secrets', label: 'Secrets', icon: Key }, { value: 'audit', label: 'Audit trail', icon: ScrollText }] : []),
])
// The daily tabs stand in the row, the open one always does; the group's settings are under More.
const DAILY_TABS = ['stats', 'members', 'sources', 'storage', 'approvals']
// One picked from More stands last, so the daily ones never move.
const shownTabs = computed(() => [
  ...groupTabs.value.filter((entry) => DAILY_TABS.includes(entry.value)),
  ...groupTabs.value.filter((entry) => entry.value === tab.value && !DAILY_TABS.includes(entry.value)),
])
const moreTabs = computed(() => groupTabs.value.filter((entry) => !shownTabs.value.includes(entry)))
const addingMember = ref(false)
const policyReads = ref(0)
// The open tab puts its actions at the end of the row, so no heading repeats its name.
const tabEnd = ref<HTMLElement | null>(null)
provide(TAB_ACTIONS, tabEnd)

// Route-driven tab state (?tab=…) so sections deep-link like ComputeView.
const TAB_NAMES = ['stats', 'members', 'roles', 'sources', 'storage', 'policies', 'audit', 'features', 'plugins', 'approvals', 'secrets']
const routeTab = useRouteTab(TAB_NAMES, 'stats')
// The bare ?connector=<id> deep link is one-shot: picking any tab releases it so
// the stats tab does not bounce back to sources.
const connectorLink = ref(true)
const tab = computed({
  get() {
    if (connectorLink.value && !route.query.tab && typeof route.query.connector === 'string' && isMember.value)
      return 'sources'
    const value = routeTab.value
    if (value === 'sources' && !isMember.value) return 'stats'
    if (value === 'storage' && !canAdminStorage.value) return 'stats'
    if (value === 'policies' && !policiesTabVisible.value) return 'stats'
    if (value === 'audit' && !canAdminGroup.value) return 'stats'
    if (value === 'features' && !featuresVisible.value) return 'stats'
    if (value === 'plugins' && !isMember.value) return 'stats'
    if (value === 'approvals' && !isMember.value) return 'stats'
    if (value === 'secrets' && !canAdminGroup.value) return 'stats'
    return value
  },
  set(next: string) {
    connectorLink.value = false
    routeTab.value = next
  },
})

// The refresh in the page header reads the group and the open tab again. The figures stay until the
// answers are here, and a section keeps changes that are not saved.
const panelRevision = ref(0)
const { busy: refreshBusy, refresh: onRefresh } = useRefresh(() => {
  panelRevision.value++
  tokensKey.value++
  approvals.reload()
  return readGroup()
})

function reload() {
  usage.value = null
  docs.value = null
  return readGroup()
}

async function readGroup() {
  const seq = ++reloadSeq
  loadingDetail.value = true
  loadError.value = null
  usageError.value = null
  docsError.value = null
  // The four sections load together and the detail renders once they settled,
  // so nothing pops in behind an already visible panel.
  const [detail, groupUsage, groupMembers, metadata] = await Promise.allSettled([
    getGroup(props.groupId),
    getGroupUsage(props.groupId),
    listGroupMembers(props.groupId),
    // One bounded page, never a walk; the panel only previews DOC_LIMIT rows
    // and links to Discover for the rest.
    listGroupMetadata(props.groupId, { limit: DOC_READ, summary: true }),
  ])
  if (seq !== reloadSeq) return
  if (detail.status === 'fulfilled') {
    group.value = detail.value
  } else {
    group.value = null
    loadError.value = errorMessage(detail.reason)
  }
  // Old backends have no per-group usage endpoint; a 404 or 405 just hides the block.
  usage.value = groupUsage.status === 'fulfilled' ? groupUsage.value : null
  // A 403 is the ordinary answer for a group one is not in.
  const unserved = groupUsage.status === 'rejected' && groupUsage.reason instanceof ApiError && [403, 404, 405].includes(groupUsage.reason.status)
  usageError.value = groupUsage.status === 'rejected' && !unserved ? errorMessage(groupUsage.reason) : null
  if (groupMembers.status === 'fulfilled') {
    members.value = groupMembers.value.members
    membersHidden.value = false
  } else if (groupMembers.reason instanceof ApiError && groupMembers.reason.status === 403) {
    members.value = []
    membersHidden.value = true
  } else if (!loadError.value) {
    group.value = null
    loadError.value = errorMessage(groupMembers.reason)
  }
  // Datasets fail on their own: a failure here must not blank the panel.
  if (metadata.status === 'fulfilled') {
    docs.value = metadata.value.documents
  } else {
    docsError.value = errorMessage(metadata.reason)
  }
  loadingDetail.value = false
  void loadTabCounts()
  if (isMember.value) {
    void loadBuckets()
    void recentRuns.load()
  }
  // Independent usage-history endpoint, gated; no-op when off.
  void loadHistory()
  // The storage section renders only after getGroup + getGroupUsage resolve, so
  // the router's one-shot hash retry misses it (aruna#248 review F4). Scroll here
  // once per navigation; @changed reloads keep the flag consumed.
  if (storageAnchorPending && route.hash === '#storage-use' && usage.value) {
    storageAnchorPending = false
    await nextTick()
    document.getElementById('storage-use')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

// The tab badges load with the group; the sections refresh them once opened.
// A failed count stays unknown, the section shows its own error.
function loadTabCounts() {
  const groupId = props.groupId
  if (isMember.value && connectorCount.value === null) {
    listGroupConnectors(groupId)
      .then((response) => {
        if (props.groupId === groupId) connectorCount.value = response.connectors.length
      })
      .catch(() => undefined)
  }
  if (canAdminStorage.value && backendCount.value === null) {
    listGroupBackends(groupId)
      .then((response) => {
        if (props.groupId !== groupId) return
        backendCount.value = response.backends.length
        groupBackends.value = response.backends
      })
      .catch(() => undefined)
  }
}

watch(
  () => props.groupId,
  () => {
    leaveError.value = null
    deleteOpen.value = false
    // The placeholder, not the previous group, covers the switch.
    group.value = null
    connectorCount.value = null
    backendCount.value = null
    groupBackends.value = []
    joinRequestCount.value = 0
    storageAnchorPending = true
    void reload()
  },
  { immediate: true },
)
watch(historyRange, () => void loadHistory())

// The group's buckets as the realm search lists them, one page by cursor at a time, one row per
// bucket with the nodes holding it.
const bucketPages = useRemotePicker<BucketSearchHit>({
  fetchPage: async (_query, cursor, signal) => {
    const groupId = props.groupId
    const answer = await searchBuckets('', { limit: 25, groupId, cursor: cursor ?? undefined, signal })
    return { items: answer.hits.filter((hit) => hit.group_id === groupId), next: answer.next_cursor ?? null, failed: answer.nodes_failed }
  },
  key: (hit) => `${hit.node_id}/${hit.bucket}`,
})
const buckets = computed(() => (bucketPages.state.value === 'ready' ? bucketPages.items.value : null))
const bucketsComplete = computed(() => !bucketPages.failed.value)
const bucketsError = computed(() => bucketPages.error.value)
// The number is known only while every bucket fits on the first page.
const bucketsCounted = computed(() => buckets.value !== null && !bucketPages.hasNext.value && !bucketPages.hasPrevious.value)
function loadBuckets() {
  return bucketPages.search('')
}
const turnBuckets = (page: number) => (page > bucketPages.page.value ? bucketPages.nextPage() : bucketPages.previousPage())
// Members of one distributed bucket share a row; an ordinary bucket is its own on each node.
const bucketRows = computed(() => {
  const rows = new Map<string, BucketSearchHit[]>()
  for (const hit of buckets.value ?? []) {
    const key = hit.set_id ? `set:${hit.set_id}` : `node:${hit.node_id}:${hit.bucket}`
    rows.set(key, [...(rows.get(key) ?? []), hit])
  }
  return [...rows].map(([key, hits]) => ({ key, bucket: hits[0]!.bucket, hits })).sort((a, b) => a.bucket.localeCompare(b.bucket))
})
const { realm } = useRealmSnapshot()
const { isLocalNode, localNodeId } = useRealmNodes()
function nodeLabel(nodeId: string): string {
  const record = realm.value?.nodes?.find((entry) => entry.node_id === nodeId)
  return record ? nodeName(record) : nodeId
}
const bucketLink = (hit: BucketSearchHit) => ({
  name: 'bucket',
  params: { bucketId: hit.bucket },
  query: { group: hit.group_id, ...(isLocalNode(hit.node_id) ? {} : { node: hit.node_id }) },
})
const datasetTitle = (doc: MetadataDocumentListItem) => toMetadataDoc(doc).title || doc.document_path
const datasetTitles = computed(() => Object.fromEntries((docs.value ?? []).map((doc) => [doc.document_id, datasetTitle(doc)])))
/** Run records and profiles are listed with the datasets but counted apart, so they say what they are. */
const kindWord = (doc: MetadataDocumentListItem) => {
  const type = crateTypeOf(toMetadataDoc(doc))
  return type === 'profile' ? 'Profile' : type.endsWith('-run') ? 'Run record' : ''
}

// The recent runs the caller can see that this group owns.
const recentRuns = useRecentRuns()
const groupRuns = computed(() => recentRuns.runs.value.filter((run) => run.task.tags?.[TES_GROUP_TAG] === props.groupId))
const activeRuns = computed(() => groupRuns.value.filter((run) => isActiveTesState(run.task.state)).length)

// The bars of the figure cards: all four or none. The buckets keep one order in both cards, and what
// their nodes did not report by bucket is a part of its own.
const listed = useListedUsage()
const usageNode = (hit: BucketSearchHit) => (isLocalNode(hit.node_id) ? null : hit.node_id)
// A bucket of tables shows the table icon as in Data, once its node says so.
const tableBuckets = useTableBuckets()
const isTable = (row: { bucket: string; hits: BucketSearchHit[] }) => !row.hits[0]!.set_id && tableBuckets.kindOf(row.bucket, props.groupId, usageNode(row.hits[0]!)) === 'table'
watch(bucketRows, (rows) => {
  listed.ensure(rows.map((row) => ({ bucket: row.bucket, nodeId: usageNode(row.hits[0]!) })))
  for (const row of rows) if (!row.hits[0]!.set_id) tableBuckets.ensure(props.groupId, usageNode(row.hits[0]!))
})
const orNone = (parts: Share[]): Share[] => (parts.length ? parts : [{ label: 'None', value: 0, tone: 'muted' }])
const bars = computed(() => {
  const total = objectCounts.value?.total
  const rows = bucketRows.value.map((row) => ({ name: row.bucket, node: usageNode(row.hits[0]!) }))
  if (buckets.value === null || total === undefined || !docsRead.value || !rows.every((row) => listed.answered(row.name, row.node))) return null
  const read = rows.flatMap((row) => { const found = listed.usageOf(row.name, row.node); return found ? [{ label: truncateMiddle(row.name, 14, 12), bytes: found.logical_bytes, objects: found.objects }] : [] })
  if (rows.length && !read.length) return null
  const stored = steppedShares(read.map((row) => ({ label: row.label, value: row.bytes, text: formatBinary(row.bytes) })))
  const files = stored.map((share) => { const objects = read.find((row) => row.label === share.label)!.objects; return { ...share, value: objects, text: formatCount(objects) } })
  const access = (records: MetadataDocumentListItem[]): Share[] => {
    const open = records.filter((doc) => doc.public).length
    return [{ label: 'Public', value: open, tone: 'royal' }, { label: 'Group only', value: records.length - open, tone: 'indigo' }]
  }
  return {
    stored: orNone(foldedShares(stored, storageBytes.value, 'buckets', formatBinary)),
    files: orNone(foldedShares(files, total, 'buckets', formatCount)),
    datasets: access((docs.value ?? []).filter((doc) => !kindWord(doc))),
    runs: access((docs.value ?? []).filter((doc) => kindWord(doc) === 'Run record')),
  }
})

async function leave() {
  if (leaving.value) return
  leaveError.value = null
  leaving.value = true
  try {
    await leaveGroup(props.groupId)
    leaveOpen.value = false
    emit('left')
  } catch (err) {
    leaveError.value = errorMessage(err)
  } finally {
    leaving.value = false
  }
}
</script>

<template>
  <div>
    <PageHeader :title="group?.display_name ?? name ?? groupId" :crumbs="[{ label: group?.display_name ?? name ?? groupId }]" :docs="{ topic: 'first-group', section: 'Groups own your work' }">
      <template #leading><GroupMark :id="groupId" :name="group?.display_name ?? name ?? groupId" size="xl" class="self-start sm:mt-0.5" /></template>
      <template #title>
        <span class="inline-flex flex-wrap items-center gap-2">
          {{ group?.display_name ?? name ?? groupId }}
          <Button
            v-if="group && canSeeAccess"
            variant="ghost"
            size="icon-sm"
            aria-label="Rename group"
            title="Rename group"
            :class="isMember || canAdminGroup ? 'max-sm:hidden' : ''"
            @click="renameOpen = true"
          >
            <Pencil class="h-3.5 w-3.5" />
          </Button>
        </span>
      </template>
      <template v-if="group" #description>
        <!-- The facts take no width of their own on a phone, so the menu stays beside the title. -->
        <span class="flex flex-wrap items-center gap-x-4 gap-y-1 max-sm:w-0 max-sm:min-w-full">
          <span v-if="canManage"><span class="max-sm:hidden">Your role </span><span class="sm:text-foreground">Admin</span></span>
          <span v-else-if="isMember"><span class="max-sm:hidden">Your role </span><span class="sm:text-foreground">{{ readRoles || 'Member' }}</span></span>
          <!-- The tab counts the members where the tabs stand. -->
          <span v-if="!membersHidden" class="lg:hidden">{{ formatCount(people.length) }} {{ people.length === 1 ? 'member' : 'members' }}</span>
          <!-- Below 1024 px one select stands in for the tabs, so what waits for a decision is named here. -->
          <button v-if="approvals.count.value" type="button" class="inline-flex h-[22px] items-center gap-1 rounded-full border border-status-warn-edge bg-status-warn-ground px-2 text-xs font-medium text-status-warn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden" @click="tab = 'approvals'"><ClipboardCheck class="size-3" aria-hidden="true" />{{ formatCount(approvals.count.value) }} to approve</button>
          <span class="inline-flex items-center gap-1.5 font-mono text-xs max-sm:hidden" :title="group.group_id"><span class="font-sans text-sm">Group ID</span> {{ truncateMiddle(group.group_id) }}<CopyButton :value="group.group_id" label="Copy group id" /></span>
        </span>
      </template>
      <template #actions>
        <template v-if="group">
          <Button
            v-if="tab === 'stats' && canManageMembers && joinRequestsEnabled && !joinRequestError && joinRequestCount !== null && joinRequestCount > 0"
            variant="outline"
            size="sm"
            class="border-status-warn-edge bg-status-warn-ground text-status-warn hover:bg-status-warn/20 hover:text-status-warn"
            aria-label="You have unanswered join requests"
            @click="tab = 'members'"
          >
            <Inbox class="h-3.5 w-3.5 shrink-0" />
            {{ formatCount(joinRequestCount) }} join {{ joinRequestCount === 1 ? 'request' : 'requests' }}
          </Button>
          <!-- The Overview leads with the request itself. -->
          <JoinRequestButton v-if="!mayJoin || tab !== 'stats'" :group-id="group.group_id" :group-name="group.display_name" primary />
          <!-- On a phone it is an entry of the menu, where there is one. -->
          <RefreshButton :busy="refreshBusy" :class="isMember || canAdminGroup ? 'max-sm:hidden' : ''" @click="onRefresh" />
          <DropdownMenu v-if="isMember || canAdminGroup">
            <DropdownMenuTrigger as-child>
              <Button variant="outline" size="icon-sm" aria-label="More group actions" title="More actions" :disabled="saving || leaving" :aria-busy="leaving">
                <Spinner v-if="leaving" label="Leaving the group" class="text-current" /><Ellipsis v-else class="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-52">
              <DropdownMenuItem v-if="!refreshBusy" class="sm:hidden" @click="onRefresh"><RefreshCw class="h-3.5 w-3.5" /> Refresh</DropdownMenuItem>
              <DropdownMenuItem v-if="canSeeAccess" class="sm:hidden" @click="renameOpen = true"><Pencil class="h-3.5 w-3.5" /> Rename group</DropdownMenuItem>
              <DropdownMenuItem v-if="isMember" @click="leaveError = null; leaveOpen = true"><LogOut class="h-3.5 w-3.5" /> Leave group</DropdownMenuItem>
              <DropdownMenuItem
                v-if="canAdminGroup && !writesDisabled"
                class="text-destructive focus:text-destructive"
                @click="deleteOpen = true"
              >
                <Trash2 class="h-3.5 w-3.5" /> Delete group
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </template>
    </PageHeader>

    <div class="w-full space-y-8 page-x py-6">
    <GroupDetailSkeleton v-if="loadingDetail && !group" />
    <EmptyState v-else-if="loadError" :title="loadError" />
    <template v-else-if="group">
      <Notice v-if="leaveError && !leaveOpen" tone="error">{{ leaveError }}</Notice>
      <ConfirmDialog
        v-model:open="leaveOpen"
        :title="`Leave ${group?.display_name ?? name ?? 'this group'}`"
        description="You lose the access that this group gives you until an admin adds you again."
        confirm-label="Leave group"
        :busy="leaving"
        :error="leaveError"
        @confirm="leave"
      />
      <RenameGroupDialog
        v-model:open="renameOpen"
        :group-id="group.group_id"
        :name="group.display_name"
        @renamed="reload"
      />
      <DeleteGroupDialog v-model:open="deleteOpen" :group-id="group.group_id" @deleted="emit('deleted')" />

      <Notice v-if="usageError" tone="error">Storage and quota could not be read: {{ usageError }}</Notice>
      <Notice v-if="keyWarning" tone="warning">{{ keyWarning }} A member asks for the key when they open a file there.</Notice>
      <Tabs v-model="tab">
        <div data-tour="group-tabs" class="mb-6 flex flex-wrap items-stretch gap-y-3 max-lg:flex-nowrap max-lg:gap-x-2 max-lg:[&>button]:w-auto max-lg:[&>button]:min-w-0 max-lg:[&>button]:flex-1">
          <TabsList class="flex-auto" aria-label="Group sections" :picker="groupTabs.map((entry) => ({ value: entry.value, label: entry.label, icon: entry.icon }))">
            <TabsTrigger v-for="entry in shownTabs" :key="entry.value" :value="entry.value" :icon="entry.icon">
              {{ entry.label }}
              <span v-if="entry.waiting" class="rounded-full border border-status-warn-edge bg-status-warn-ground px-1.5 text-xs leading-[18px] tabular-nums text-status-warn" :aria-label="`${formatCount(entry.waiting)} waiting`" data-approvals-count>{{ formatCount(entry.waiting) }}</span>
              <!-- A count still on its way holds its place, so it never moves the tabs. -->
              <Skeleton v-else-if="entry.count === null" class="h-3 w-2" />
              <span v-else-if="entry.count" class="text-xs tabular-nums text-muted-foreground">{{ formatCount(entry.count) }}</span>
            </TabsTrigger>
            <!-- The settings of the group wait in one menu, so the row names what members open daily. -->
            <DropdownMenu v-if="moreTabs.length">
              <DropdownMenuTrigger as-child>
                <button type="button" class="-mb-px inline-flex h-11 items-center gap-1.5 rounded-t-md text-sm font-medium transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">More <ChevronDown class="size-4" aria-hidden="true" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-52">
                <DropdownMenuItem v-for="entry in moreTabs" :key="entry.value" @click="tab = entry.value"><component :is="entry.icon" class="h-4 w-4" /> {{ entry.label }}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </TabsList>
          <div ref="tabEnd" class="page-actions flex shrink-0 items-center justify-end gap-2 empty:hidden lg:flex-auto lg:border-b lg:border-border-subtle lg:pl-4" />
        </div>

        <TabsContent value="stats" class="mt-0 space-y-8">
          <NextStep v-if="mayJoin" :icon="UserPlus" title="Requires admin approval">
            <JoinRequestButton :group-id="group.group_id" :group-name="group.display_name" primary />
          </NextStep>
          <!-- Storage and Files name buckets under their bars, so they take the wider places. -->
          <div v-if="usage" class="grid grid-cols-2 gap-3 max-sm:[&>:nth-child(-n+2)]:col-span-2 sm:gap-4 xl:grid-cols-[1.5fr_1.5fr_1fr_1fr]">
            <OverviewCell id="storage-use" class="@container scroll-mt-24" label="Storage" :icon="HardDrive" :parts="quotaStatus?.quota_bytes == null ? bars?.stored : undefined" :to="isMember && quotaStatus?.quota_bytes == null ? { name: 'buckets', query: { group: group.group_id } } : undefined" info="Stored data counts against the quota; referenced data stays at its source.">
              <template #value>{{ formatBinary(storageBytes) }}</template>
              <template v-if="quotaStatus?.quota_bytes != null" #unit>of {{ formatBytes(quotaStatus.quota_bytes) }}</template>
              <template v-else #unit>{{ quotaStatus ? 'no limit' : 'quota unknown' }}</template>
              <ShareNames v-if="quotaStatus?.quota_bytes == null && bars" :parts="bars.stored" />
              <span v-if="referenceBytes"><b>{{ formatBytes(referenceBytes) }}</b> referenced</span>
              <span v-if="quotaStatus?.ceiling_bytes != null"><b>{{ formatBytes(quotaStatus.ceiling_bytes) }}</b> hard cap</span>
              <template v-if="quotaStatus?.quota_bytes != null" #action>
                <QuotaBar
                  class="w-full"
                  :used="usedBytes"
                  :quota="quotaStatus.quota_bytes"
                  :ceiling="quotaStatus.ceiling_bytes"
                  :referenced="referenceBytes"
                  :warn="quotaStatus.warning"
                  :show-labels="false"
                  label="Group storage"
                />
              </template>
            </OverviewCell>
            <OverviewCell class="@container" label="Files" :icon="Files" :parts="bars?.files" :to="isMember ? { name: 'buckets', query: { group: group.group_id } } : undefined">
              <template #value>{{ objectCounts ? formatCount(objectCounts.total) : 'Unknown' }}</template>
              <template v-if="bucketsCounted" #unit>in {{ bucketsComplete ? '' : 'at least ' }}{{ formatCount(bucketRows.length) }} {{ bucketRows.length === 1 ? 'bucket' : 'buckets' }}</template>
              <ShareNames v-if="bars" :parts="bars.files" />
            </OverviewCell>
            <OverviewCell label="Datasets" :icon="FileJson2" :parts="bars?.datasets" :to="{ name: 'datasets', query: { group: group.group_id } }">
              <template #value>{{ purposeCountLabel(purposeCounts.datasets) }}</template>
              <template v-if="visibility"><span v-if="visibility.open"><b>{{ formatCount(visibility.open) }}</b> public</span><span v-if="visibility.closed"><b>{{ formatCount(visibility.closed) }}</b> group only</span></template>
              <span v-if="purposeCounts.profiles"><b>{{ formatCount(purposeCounts.profiles) }}</b> {{ purposeCounts.profiles === 1 ? 'profile' : 'profiles' }}</span>
            </OverviewCell>
            <OverviewCell label="Run records" :icon="Workflow" :parts="bars?.runs" :to="{ name: 'datasets', query: { group: group.group_id, type: 'process-run,workflow-run' } }" info="Records that finished runs wrote as datasets of this group.">
              <template #value>{{ purposeCountLabel(purposeCounts.runs) }}</template>
              <template v-if="runVisibility"><span v-if="runVisibility.open"><b>{{ formatCount(runVisibility.open) }}</b> public</span><span v-if="runVisibility.closed"><b>{{ formatCount(runVisibility.closed) }}</b> group only</span></template>
            </OverviewCell>
          </div>
          <Notice v-if="quotaAssessment.state === 'over-quota'" tone="warning">
            Over the quota. Writes are accepted until the hard cap; above it the node rejects uploads.
          </Notice>
          <Notice v-else-if="quotaAssessment.state === 'over-ceiling'" tone="error">
            The node rejects uploads for this group. Free storage or ask a realm admin to raise the quota.
          </Notice>
          <div class="grid grid-cols-1 items-start gap-6" :class="isMember ? 'lg:grid-cols-2' : ''">
            <section v-if="isMember" class="flex min-w-0 flex-col" aria-labelledby="group-buckets-heading">
              <SectionHeading id="group-buckets-heading" title="Buckets" :icon="Package">
                <template #actions>
                  <Button variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'buckets', query: { group: group.group_id } }">All buckets</RouterLink>
                  </Button>
                </template>
              </SectionHeading>
              <div class="surface flex-1 overflow-hidden">
                <div>
                  <p v-if="bucketsError" class="px-5 py-4 text-xs text-destructive">{{ bucketsError }}</p>
                  <p v-else-if="buckets === null" class="px-5 py-4 text-xs text-muted-foreground">Reading the group's buckets…</p>
                  <EmptyState v-else-if="!bucketRows.length && !bucketPages.hasNext.value && !bucketPages.hasPrevious.value" compact bare :icon="Package" :title="bucketsComplete ? 'No buckets' : 'Some nodes did not answer, buckets may be missing'" />
                  <ul v-if="buckets !== null && bucketRows.length" class="divide-y divide-border-subtle">
                    <li v-for="row in bucketRows" :key="row.key" class="relative flex items-center gap-3 px-5 py-3 hover:bg-muted/40">
                      <IconTile :icon="isTable(row) ? Table2 : Package" size="sm" />
                      <span class="min-w-0 flex-1">
                        <RouterLink :to="bucketLink(row.hits[0]!)" class="block text-sm font-medium text-foreground [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] hover:underline">{{ row.bucket }}</RouterLink>
                        <span class="relative z-10 flex w-fit flex-wrap items-center gap-x-1 type-secondary">{{ row.hits.length > 1 ? 'Nodes:' : 'Node:' }}
                          <template v-for="(hit, index) in row.hits" :key="hit.node_id">
                            <RouterLink :to="{ name: 'node', params: { nodeId: hit.node_id } }" class="hover:text-foreground hover:underline">{{ nodeLabel(hit.node_id) }}</RouterLink><span v-if="index < row.hits.length - 1">,</span>
                          </template>
                        </span>
                      </span>
                      <PendingSet
                        v-if="row.hits[0]!.set_id"
                        class="relative z-10"
                        :group-id="groupId"
                        :set-id="row.hits[0]!.set_id"
                        :bucket="row.bucket"
                        :node-id="row.hits[0]!.node_id"
                        :admin="canAdminGroup"
                        @deleted="loadBuckets"
                      />
                      <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </li>
                  </ul>
                  <Pagination v-if="buckets !== null" class="px-5 py-2" :page="bucketPages.page.value" :has-next="bucketPages.hasNext.value" @update:page="turnBuckets" />
                </div>
              </div>
            </section>

            <div class="space-y-8">
            <EmptyState v-if="!isMember && docs && !docs.length" :icon="FileJson2" title="No public datasets" />
            <section v-else class="flex min-w-0 flex-col" aria-labelledby="group-datasets-heading">
              <SectionHeading id="group-datasets-heading" :title="docs?.slice(0, DOC_LIMIT).some((doc) => kindWord(doc) === 'Run record') ? 'Datasets and run records' : 'Datasets'" :icon="FileJson2">
                <template #actions>
                  <Button variant="outline" size="sm" as-child>
                    <RouterLink :to="{ name: 'datasets', query: { group: group.group_id } }">All datasets</RouterLink>
                  </Button>
                </template>
              </SectionHeading>
              <div class="surface flex-1 overflow-hidden">
                <div>
                  <p v-if="docsError" class="px-5 py-4 text-xs text-destructive">{{ docsError }}</p>
                  <EmptyState v-else-if="docs && !docs.length" compact bare :icon="FileJson2" title="No datasets" />
                  <ul v-else-if="docs" class="divide-y divide-border-subtle">
                    <li v-for="doc in docs.slice(0, DOC_LIMIT)" :key="doc.document_id">
                      <RouterLink :to="{ name: 'dataset', params: { id: doc.document_id } }" class="flex items-center gap-3 px-5 py-3 hover:bg-muted/40">
                        <IconTile :icon="kindWord(doc) === 'Run record' ? Workflow : kindWord(doc) === 'Profile' ? ListChecks : FileJson2" size="sm" />
                        <span class="min-w-0 flex-1">
                          <span class="line-clamp-4 sm:line-clamp-2 text-sm font-medium text-foreground">{{ datasetTitle(doc) }}</span>
                          <span class="flex flex-wrap gap-x-4 type-secondary [&>span]:whitespace-nowrap"><span v-if="kindWord(doc)">{{ kindWord(doc) }}</span><span>{{ doc.public ? 'Public' : 'Group only' }}</span><span>Updated {{ relativeTime(doc.updated_at) }}</span></span>
                        </span>
                        <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </RouterLink>
                    </li>
                  </ul>
                </div>
              </div>
            </section>
            <RecentRunsCard v-if="isMember && recentRuns.state.value !== 'off'" :runs="groupRuns" :count="activeRuns && groupRuns.length > 5 ? `${formatCount(activeRuns)} in progress` : undefined" :state="recentRuns.state.value" />
            </div>
          </div>

          <section v-if="canSeeAccess" aria-labelledby="group-statistics-heading">
            <SectionHeading id="group-statistics-heading" title="Activity" :icon="Activity" :count="localNodeId ? `on ${nodeLabel(localNodeId)}` : 'on this node'" />
            <div class="surface p-5">
              <ErrorPanel v-if="groupStatsError" :message="groupStatsError" @retry="loadStats" />
              <Skeleton v-else-if="!groupStats" class="h-24" />
              <GroupStatsGrid v-else :stats="groupStats" activity />
            </div>
          </section>

          <section v-if="usageHistoryEnabled" aria-labelledby="usage-history-heading">
            <SectionHeading id="usage-history-heading" title="Usage history" :icon="ChartArea">
              <template #actions>
                <div class="flex gap-1">
                  <Button
                    v-for="range in (['7d', '30d', '90d'] as const)"
                    :key="range"
                    size="sm"
                    :variant="historyRange === range ? 'default' : 'outline'"
                    @click="historyRange = range"
                  >
                    {{ range }}
                  </Button>
                </div>
              </template>
            </SectionHeading>
            <div class="surface p-5">
              <Skeleton v-if="historyLoading && !historyPoints" class="h-36" />
              <p v-else-if="historyUnsupported" class="text-xs text-muted-foreground">This node does not serve usage history yet.</p>
              <ErrorPanel v-else-if="historyError" :message="historyError" @retry="loadHistory" />
              <p v-else-if="!historyPoints || historyPoints.length < 2" class="text-xs text-muted-foreground">No usage history</p>
              <template v-else>
                <div :class="historyLoading ? 'opacity-60 transition-opacity' : ''">
                  <UsageHistoryChart
                    :points="historyPoints"
                    :quota-bytes="quotaStatus?.quota_bytes"
                    :ceiling-bytes="quotaStatus?.ceiling_bytes"
                  />
                </div>
              </template>
            </div>
          </section>

          <GroupLocationSection v-if="isMember && !canAdminStorage" :group="group" :can-admin="canSeeAccess" @changed="group = $event" />
        </TabsContent>

        <TabsContent value="members" :force-mount="canManageMembers && joinRequestsEnabled" :class="tab === 'members' ? 'mt-0 space-y-8' : 'mt-0 hidden'">
          <!-- Known to be none, the requests take no room; an unknown or failed read still shows. -->
          <section v-if="canManageMembers && joinRequestsEnabled" :class="joinRequestCount === 0 ? 'hidden' : ''" aria-label="Join requests">
            <SectionHeading title="Join requests" :icon="Inbox" :count="joinRequestCount ? formatCount(joinRequestCount) : undefined" />
            <div class="surface overflow-hidden">
              <JoinRequestsInbox
                :group-id="group.group_id"
                :roles="manageable"
                @changed="reload"
                @count="joinRequestCount = $event"
                @load-error="joinRequestError = $event"
              />
            </div>
          </section>
          <section aria-label="Members">
            <SectionBar v-if="tab === 'members' && canManageMembers && !membersHidden" name="members">
              <template #actions><Button size="sm" @click="addingMember = true"><UserPlus class="h-3.5 w-3.5" /> Add member</Button></template>
            </SectionBar>
            <EmptyState v-if="membersHidden" :icon="Users" title="Only members see the list" />
            <div v-else class="surface overflow-x-auto">
              <GroupMembers
                v-model:adding="addingMember"
                :group-id="group.group_id"
                :members="people"
                :accounts="members.length - people.length"
                :roles="manageable"
                :can-manage="canManageMembers"
                :can-revoke="canSeeAccess"
                @changed="reload"
                @revoked="tokensKey++"
              />
            </div>
          </section>
          <GroupTokens v-if="canSeeAccess" :group-id="group.group_id" :reload-key="tokensKey" />
        </TabsContent>

        <TabsContent value="roles" class="mt-0">
          <GroupRoles :group="group" :can-manage="canManage" @changed="reload" />
        </TabsContent>

        <TabsContent v-if="isMember" value="sources" class="mt-0">
          <div class="space-y-8">
            <ConnectorsSection
              v-if="shown('connectors') || !sourcesVisible || connectorLinked"
              :group-id="group.group_id"
              :can-write="canWriteData"
              :revision="panelRevision"
              @count="connectorCount = $event"
            />
            <RepositoriesSection
              v-if="shown('repositories') || !sourcesVisible"
              :group-id="group.group_id"
              :can-write="canWriteMeta"
              :revision="panelRevision"
            />
          </div>
        </TabsContent>

        <TabsContent v-if="policiesTabVisible" value="policies" class="mt-0">
          <div class="space-y-8">
            <PoliciesSection scope="group" :group-id="group.group_id" :can-admin="canAdminPolicies" :revision="panelRevision" @read="policyReads++">
              <EffectivePolicies :group-id="group.group_id" :revision="policyReads + panelRevision" />
            </PoliciesSection>
          </div>
        </TabsContent>

        <TabsContent v-if="canAdminStorage" value="storage" class="mt-0">
          <div class="space-y-8">
            <StorageSection
              :group-id="group.group_id"
              :group-name="group.display_name"
              :dataset-bucket="group.dataset_location?.bucket ?? null"
              :can-admin="canAdminStorage"
              :revision="panelRevision"
              :focus-link="typeof route.query.link === 'string' ? route.query.link : null"
              @count="backendCount = $event"
              @backends="(groupBackends = $event), storageTick++"
            />
            <GroupLocationSection :group="group" :can-admin="canSeeAccess" :reload="storageTick" @changed="group = $event" />
          </div>
        </TabsContent>

        <TabsContent v-if="canAdminGroup" value="audit" class="mt-0">
          <GroupAuditTrail v-if="tab === 'audit'" :group-id="group.group_id" :titles="datasetTitles" :revision="panelRevision" />
        </TabsContent>

        <TabsContent v-if="isMember" value="approvals" class="mt-0">
          <GroupApprovals v-if="tab === 'approvals'" :approvals="approvals" :group-id="group.group_id" :group-name="group.display_name ?? group.group_id" :realm-id="group.realm_id" :group-admin="canAdminGroup" />
        </TabsContent>

        <TabsContent v-if="featuresVisible" value="features" class="mt-0">
          <GroupFeatures v-if="tab === 'features'" :group-id="group.group_id" :group-name="group.display_name" :revision="panelRevision" />
        </TabsContent>

        <TabsContent v-if="isMember" value="plugins" class="mt-0">
          <GroupPlugins v-if="tab === 'plugins'" :group-id="group.group_id" :group-name="group.display_name ?? group.group_id" :realm-id="group.realm_id" :is-admin="canAdminGroup" :revision="panelRevision" />
        </TabsContent>

        <TabsContent v-if="canAdminGroup" value="secrets" class="mt-0">
          <SecretsPanel v-if="tab === 'secrets'" scope="group" :group-id="group.group_id" :can-write="canAdminGroup" :revision="panelRevision" />
        </TabsContent>
      </Tabs>
    </template>
    </div>
  </div>
</template>
