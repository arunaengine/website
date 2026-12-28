<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import Popover from '@/components/ui/Popover.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusMark from '@/components/ui/StatusMark.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import DatabaseHeader from '@/components/data/DatabaseHeader.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import Breadcrumbs from '@/components/data/Breadcrumbs.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import ObjectListBar from '@/components/data/manager/ObjectListBar.vue'
import MetadataSearch from '@/components/data/MetadataSearch.vue'
import RowMenu from '@/components/data/manager/RowMenu.vue'
import SearchHint from '@/components/data/manager/SearchHint.vue'
import ArchiveDialog from '@/components/data/manager/ArchiveDialog.vue'
import SelectionBar from '@/components/data/manager/SelectionBar.vue'
import TransferDialog from '@/components/data/manager/TransferDialog.vue'
import WatchButton from '@/components/watches/WatchButton.vue'
import KeyedReadNotice from '@/components/storage/KeyedReadNotice.vue'
import MountButton from '@/components/mounts/MountButton.vue'
import RetainedNotice from '@/components/mounts/RetainedNotice.vue'
import { useAruna } from '@/composables/useAruna'
import { lookupBuckets } from '@/composables/useBucketCount'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { isDesktop, realmWebsite } from '@/lib/desktop'
import type { BindSource } from '@/lib/bindSource'
import { folderName } from '@/lib/deviceApi'
import { useBrokenFiles } from '@/composables/useBrokenFiles'
import { useBucketUsage, usageParts, usageText } from '@/composables/useBucketUsage'
import { useFolderOrigin } from '@/composables/useFolderOrigin'
import { useLockedBucket } from '@/composables/useLockedBucket'
import { useProviderBucket } from '@/composables/useProviderBucket'
import type { DataManager } from '@/composables/useDataManager'
import {
  useS3,
  type DeletedObjectEntry,
  type FolderEntry,
  type ObjectEntry,
} from '@/composables/useS3'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { PAGE_SIZES } from '@/composables/useListPages'
import type { PublicTarget } from '@/lib/publicAccess'
import type { ObjectSearchHit, ShareTarget } from '@/lib/api'
import { featureEnabled } from '@/lib/config'
import { isNotebookKey } from '@/lib/notebook/document'
import { collectDropFiles } from '@/lib/upload/dropEntries'
import { stateVariant } from '@/lib/stateBadge'
import { fileRows, pageRange, sortRows, splitName, type ListSort, type RowAction, type SelectionAction, type SortKey } from '@/lib/objectListing'
import type { TransferMode, TransferSource } from '@/lib/objectMove'
import { copyToClipboard, formatBinary, relativeTime, spaced } from '@/lib/utils'
import { formatCount } from '@/lib/formatCount'
import { isWorkspaceBucket } from '@/lib/workspaces'
import { parseArunaArn } from '@/lib/sync'
import { computed, h, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  ArchiveRestore,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Download,
  Ellipsis,
  Eye,
  Files,
  Filter,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Laptop,
  Link2,
    Lock,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Trash2,
  Undo2,
  Upload,
} from '@lucide/vue'

// `setId`: the set of a bucket of this node, null for an ordinary one, undefined while not known.
// `workflows`: rows and ticked rows can start a workflow run.
// `phone`: the menu of the bucket also holds what a phone's header has no room for.
// `actionsHost`, `factsHost`: the places in the page header for the bucket's actions and for what the
// whole bucket holds, null until they are there. `listed`: the list of buckets stands beside it.
const props = defineProps<{ manager: DataManager; notebooks?: boolean; setId?: string | null; workflows?: boolean; actionsHost?: HTMLElement | null; factsHost?: HTMLElement | null; listed?: boolean; phone?: boolean; refreshing?: boolean }>()
const emit = defineEmits<{
  (e: 'add-data'): void
  (e: 'new-folder'): void
  (e: 'new-notebook'): void
  (e: 'sync-to-computer', source: BindSource): void
  (e: 'public-access', targets: PublicTarget[]): void
  (e: 'share-link', target: ShareTarget): void
  (e: 'new-bucket'): void
  (e: 'refresh'): void
  (e: 'open-hit', hit: ObjectSearchHit): void
  (e: 'run-workflow', sources: TransferSource[]): void
}>()

const s3 = useS3()
// Aruna Desktop binds a bucket to a folder; the web only syncs between nodes.
const desktop = isDesktop()
// The desktop never hides toolbar labels; its toolbar wraps instead. A phone keeps only the icons.
const toolbarLabel = desktop ? '' : '@max-[600px]:sr-only'
const { isRealmAdmin, myGroups, searchBuckets } = useAruna()
const { getBucketPlacement } = usePlacementPolicies()
const { shown } = usePortalFeatures()
const placementPoliciesEnabled = featureEnabled('placementAdmin')
const {
  route,
  router,
  bucket,
  prefix,
  selectedGroupId,
  s3Prefix,
  remoteNodeId,
  realmNodes,
  references,
  referenceStats,
  showReferenceStats,
  referencesPartial,
  referenceGroupLabel,
  referencedFrom,
  prefixReferenceSummary,
  activeGroupId,
  contextFingerprint,
  folders,
  objects,
  visibleFolders,
  visibleObjects,
  nameFilter,
  nextToken,
  skippedRows,
  page,
  pageSize,
  nextPage,
  previousPage,
  setPageSize,
  listLoading,
  listError,
  listAuthError,
  listStale,
  isEmpty,
  listedOnce,
  loadObjects,
  navigateTo,
  openFolder,
  openDetails,
  download,
  keyIsSynced,
  runFilter,
  hiddenObjectKeys,
  wholeBucketSynced,
  bucketSyncCount,
  showSyncButton,
  currentBindSource,
  currentLinkedFolder,
  selectedObjectKeys,
  selectedPrefixes,
  selectedCount,
  selectableListedCount,
  allListedSelected,
  someListedSelected,
  setObjectSelected,
  setFolderSelected,
  setAllListedSelected,
  canWriteCurrentPrefix,
  writeRestrictionMessage,
  kindWriteReason,
  bucketKind,
  watchPathPrefix,
  remoteBlocked,
  remoteEndpointMissing,
  retrySpinning,
  onRetryObjects,
  requestUpload,
  showDeleted,
  deletedRows,
  loadDeleted,
  deletedLoading,
  deletedTruncated,
  deletedNext,
  deletedError,
  restoringKey,
  restoreObject,
  requestDelete,
  publicAccess,
  syncsForKey,
} = props.manager

const usage = useBucketUsage(bucket, remoteNodeId)
// What the whole bucket holds, for the page header; the open folder has no total of its own.
const totals = computed(() => {
  if (!usage.value || (onlyTables.value && !props.notebooks)) return []
  const { files, stored, referenced } = usageParts(usage.value)
  // At the root the heading of the list counts the files, and beside the list of buckets its row does.
  return [s3Prefix.value && !props.listed ? `${files}\u00a0${files === '1' ? 'file' : 'files'}` : '', stored ?? '', referenced ? `${referenced} referenced` : ''].filter(Boolean)
})
const filesCount = computed(() => {
  if (!usage.value || (onlyTables.value && !props.notebooks)) return undefined
  if (props.factsHost) return s3Prefix.value ? undefined : usageParts(usage.value).files
  return s3Prefix.value ? usageText(usage.value).replace(' stored', ' in bucket') : usageText(usage.value)
})
// The run that wrote a file only filters the list here; file details name it.
const { byKey: originOf } = useFolderOrigin(bucket, remoteNodeId, visibleObjects)
// The spacer column of a wide view counts too; a span over a hidden column does no harm.
const columns = 6
// The other nodes this bucket syncs with, each named once.
const syncPartners = computed(() => {
  const own = remoteNodeId.value ?? realmNodes.localNodeId.value
  const ids = syncsForKey('').map(({ relationship, direction }) =>
    parseArunaArn(direction === 'outgoing' ? relationship.target : relationship.source)?.nodeId ?? null)
  return [...new Set(ids)].filter((id): id is string => Boolean(id) && id !== own).map((id) => ({ id, name: realmNodes.displayName(id) }))
})
// Up to date only once every sync is enabled, has synced and waits for no key; else what holds it.
const syncProblem = computed(() => {
  const relationships = syncsForKey('').map(({ relationship }) => relationship)
  const states = relationships.map((relationship) => relationship.state)
  if (states.includes('failed')) return 'Sync failed'
  if (states.includes('paused')) return 'Sync paused'
  const other = relationships.find((relationship) => relationship.state !== 'enabled')
  if (other) return `Sync ${other.state}`
  if (relationships.some((relationship) => relationship.status?.awaiting_key)) return 'Waiting for an unlock'
  if (relationships.some((relationship) => !relationship.status?.last_synced_at)) return 'Not synced yet'
  // Without a failed run the kept text is the note on files that the last run left out.
  const noted = relationships.find((relationship) => relationship.status?.last_error)
  if (!noted) return null
  return noted.status.counters?.consecutive_failures ? 'Last run failed' : 'Some files left out'
})
const lastSync = computed(() =>
  syncsForKey('').map(({ relationship }) => relationship.status?.last_synced_at ?? '').filter(Boolean).sort().at(-1) ?? null)
// The group that owns the open bucket, read from the realm's bucket search. The session group
// may only read it, so it is never shown as the owner; an unknown owner shows nothing.
// The node whose missing long-lived key keeps the retained writes of this bucket unknown.
const retainedUnknown = ref('')
const mountButton = ref<InstanceType<typeof MountButton> | null>(null)
// On a phone the menu opens the watch dialog.
const phoneWatch = ref<InstanceType<typeof WatchButton> | null>(null)
const ownerGroup = ref<{ id: string; name: string } | null>(null)
let ownerRun = 0
watch([bucket, remoteNodeId, activeGroupId], async ([name, node]) => {
  const run = ++ownerRun
  ownerGroup.value = null
  if (!name) return
  const here = node ?? realmNodes.localNodeId.value
  try {
    const { hits } = await lookupBuckets(searchBuckets, name, { keep: (hit) => hit.node_id === here || (!node && realmNodes.isLocalNode(hit.node_id)) })
    const owners = [...new Set(hits.map((hit) => hit.group_id))]
    if (run !== ownerRun || owners.length !== 1) return
    const hit = hits[0]!
    ownerGroup.value = { id: hit.group_id, name: myGroups.value.find((group) => group.id === hit.group_id)?.name || hit.group_name || hit.group_id }
  } catch {
    if (run === ownerRun) ownerGroup.value = null
  }
}, { immediate: true })
// A bucket whose every file is referenced from a source; its files stay there.
const referencedBucket = computed(() => {
  const counted = usage.value
  return Boolean(counted && counted.objects && (counted.referenced_bytes ?? 0) >= counted.logical_bytes && (counted.referenced_bytes ?? 0) > 0)
})
const referencedSource = computed(() => {
  const groups = referenceStats.value.groups
  return groups.length === 1 ? referenceGroupLabel(groups[0]!) : groups.length > 1 ? `${groups.length} sources` : null
})
// One source links its connector or the node it came from, as in the breakdown.
const referencedLink = computed(() => {
  const groups = referenceStats.value.groups
  const group = groups.length === 1 ? groups[0]! : null
  if (group?.connectorId && activeGroupId.value && shown('connectors')) {
    return { name: 'group', params: { id: activeGroupId.value }, query: { tab: 'sources', connector: group.connectorId } }
  }
  return group?.originNodeId ? { name: 'status', query: { node: group.originNodeId } } : null
})
const writableGroups = useWorkflowGroups()
// A viewer of the group changes nothing here: Upload, New folder, New notebook and the row
// checkboxes, which only serve changes, are left out.
const groupReads = computed(() => Boolean(activeGroupId.value) && !writableGroups.canWrite(activeGroupId.value))
// Why nothing can be added here; Upload and New folder stay in place, disabled, with this hint.
const addReason = computed(() =>
  remoteBlocked.value ? 'Node inaccessible. Adding files unavailable.'
    : !canWriteCurrentPrefix.value ? (writeRestrictionMessage.value ?? 'This session cannot add files here.') : null)
const hinting = ref(false)
const hintFolder = computed(() => prefix.value.split('/').at(-1) || bucket.value)

// A link to part of the bucket names that part, so the note never claims the whole bucket.
const linkedPart = computed(() => {
  const prefix = currentLinkedFolder.value?.remote.prefix.replace(/\/+$/, '')
  return prefix ? ` (only ${prefix}/)` : ''
})

// Share links need a bucket on a node visitors can reach; a distributed bucket's link is served by
// the member it is created on, which reads the other members' keys.
const linksShown = computed(() => Boolean(bucket.value))
const linkReason = computed(() =>
  onThisComputer.value ? 'Share links need a bucket on a realm node, not on this computer.' : null,
)
// Where links are not offered, one short line says so in place of a greyed-out button.
const linkNote = 'No share links on this computer'

// A bucket on this computer: its files are already here, so no folder can be linked.
const onThisComputer = computed(
  () =>
    desktop &&
    Boolean(bucket.value) &&
    !remoteNodeId.value &&
    !isWorkspaceBucket(bucket.value) &&
    realmNodes.nodeById(realmNodes.localNodeId.value)?.kind === 'user',
)

const locked = useLockedBucket(bucket, remoteNodeId, activeGroupId, download)
const { reasonOf: brokenReason } = useBrokenFiles(bucket, remoteNodeId, objects)
const providerBucket = useProviderBucket(bucket, activeGroupId, remoteNodeId)
const { lockedOnNode, statusSettled, availableToYou } = locked
// A read waiting in another folder ends with the folder.
watch(prefix, () => locked.cancel())

// The ticked files and folders, or the open folder when nothing is ticked.
function publicTargets(): PublicTarget[] {
  const picked: PublicTarget[] = [
    ...[...selectedPrefixes.value].map<PublicTarget>((key) => ({ kind: 'folder', bucket: bucket.value, key })),
    ...[...selectedObjectKeys.value].map<PublicTarget>((key) => ({ kind: 'file', bucket: bucket.value, key })),
  ]
  if (picked.length) return picked
  return [
    s3Prefix.value
      ? { kind: 'folder', bucket: bucket.value, key: s3Prefix.value }
      : { kind: 'bucket', bucket: bucket.value, key: '' },
  ]
}

// A public bucket is marked once in its header; entries are marked only inside a private bucket,
// and only there does a row offer to make one public.
const bucketPublic = computed(() => publicAccess.isPublic(remoteNodeId.value, { kind: 'bucket', bucket: bucket.value, key: '' }))

function filePublic(key: string): boolean {
  return !bucketPublic.value && publicAccess.isPublic(remoteNodeId.value, { kind: 'file', bucket: bucket.value, key })
}

function folderPublic(prefix: string): boolean {
  return !bucketPublic.value && publicAccess.isPublic(remoteNodeId.value, { kind: 'folder', bucket: bucket.value, key: prefix })
}

// With the notebooks flag a notebook row stands out and opens the notebook
// itself; everything else keeps the ordinary file details.
function isNotebook(object: ObjectEntry): boolean {
  return Boolean(props.notebooks) && isNotebookKey(object.key)
}
function openObject(object: ObjectEntry) {
  if (!isNotebook(object)) {
    openDetails(object)
    return
  }
  void router.push({
    name: 'notebook',
    params: { bucketId: bucket.value, key: object.key },
    query: { group: selectedGroupId.value, ...(remoteNodeId.value ? { node: remoteNodeId.value } : {}) },
  })
}

// One entry for everything this bucket stores: its settings page, left out for a group's
// viewer, who may change nothing there. The count says the bucket carries syncs or
// placement policies, which only a person the node lets read bucket placement asks for.
const showStorageButton = computed(() => Boolean(bucket.value) && (!activeGroupId.value || writableGroups.canWrite(activeGroupId.value)))
const bucketPolicyCount = ref(0)
const storageCount = computed(() => bucketSyncCount.value + bucketPolicyCount.value)
const storageLink = computed(() => ({
  name: 'bucket-storage',
  params: { bucketId: bucket.value },
  query: {
    ...(remoteNodeId.value ? { node: remoteNodeId.value } : {}),
    ...(activeGroupId.value ? { group: activeGroupId.value } : {}),
  },
}))

// Only a viewer the node lets read bucket placement pays for this request.
watch(
  [bucket, remoteNodeId, isRealmAdmin],
  async () => {
    bucketPolicyCount.value = 0
    if (!bucket.value || remoteNodeId.value || !placementPoliciesEnabled || !isRealmAdmin.value) return
    const placement = await getBucketPlacement(bucket.value).catch(() => null)
    if (placement && placement.bucket === bucket.value) bucketPolicyCount.value = placement.policies.length
  },
  { immediate: true },
)

function openBucketSettings() {
  void router.push(storageLink.value)
}

const dragActive = ref(false)
// 10 to 100 rows; a larger size chosen earlier stays listed while it is in use.
const PAGE_SIZE_OPTIONS = computed(() => PAGE_SIZES.filter((size) => size <= 100 || size === pageSize.value)
  .map((size) => ({ value: String(size), label: String(size) })))

function objectReason(key: string): string | null {
  if (kindWriteReason.value) return kindWriteReason.value
  return s3.canWrite(bucket.value, key, remoteNodeId.value)
    ? null
    : 'This session cannot delete this file.'
}

function folderReason(folderPrefix: string): string | null {
  if (kindWriteReason.value) return kindWriteReason.value
  return s3.canDeletePrefix(bucket.value, folderPrefix, remoteNodeId.value)
    ? null
    : 'This session cannot delete this entire folder.'
}

function deleteObject(object: ObjectEntry, permanent = false) {
  requestDelete({
    ...(permanent ? { option: 'delete-permanently' as const } : {}),
    kind: 'object',
    bucket: bucket.value,
    nodeId: remoteNodeId.value,
    key: object.key,
    headState: 'live',
    bytes: object.size,
  })
}

function deleteFolder(folder: FolderEntry, permanent = false) {
  requestDelete({
    ...(permanent ? { option: 'delete-permanently' as const } : {}),
    kind: 'folder',
    bucket: bucket.value,
    nodeId: remoteNodeId.value,
    key: folder.prefix,
  })
}

function deleteSelection() {
  requestDelete({
    kind: 'selection',
    bucket: bucket.value,
    nodeId: remoteNodeId.value,
    keys: [...selectedObjectKeys.value],
    prefixes: [...selectedPrefixes.value],
  })
}

const transferOpen = ref(false)
const transferMode = ref<TransferMode>('copy')
const transferSources = ref<TransferSource[]>([])

function openTransfer(mode: TransferMode, sources: TransferSource[]) {
  transferMode.value = mode
  transferSources.value = sources
  transferOpen.value = true
}

function selectedSources(): TransferSource[] {
  return [
    ...[...selectedPrefixes.value].map((key) => ({ key, folder: true })),
    ...[...selectedObjectKeys.value].map((key) => ({ key, folder: false })),
  ]
}

function onTransferDone(moved: string[]) {
  // A retry after a partial move only tries what is still in its old place.
  transferSources.value = transferSources.value.filter((source) => !moved.includes(source.key))
  for (const key of moved) {
    if (key.endsWith('/')) setFolderSelected(key, false)
    else setObjectSelected(key, false)
  }
  void loadObjects()
  void loadDeleted()
}

// The list bar's one box: it filters this folder, and searches the whole bucket on request. The
// bucket results take the folder's place until the user goes back.
const searchText = ref('')
const wholeBucket = ref(false)
const bucketSearch = ref<{ search: () => Promise<void> } | null>(null)
// An open search decides itself what to search for: its chips may stand alone in an empty box.
function searchBucket() {
  if (wholeBucket.value) return void bucketSearch.value?.search()
  if (searchText.value.trim().length >= 2) wholeBucket.value = true
}
function backToFolder() {
  wholeBucket.value = false
  searchText.value = ''
  nameFilter.value = ''
}
// A breadcrumb leaves the bucket search, also the one of the folder already open.
function openCrumb(path: string) {
  backToFolder()
  navigateTo(path)
}
function openHit(hit: ObjectSearchHit) {
  backToFolder()
  emit('open-hit', hit)
}
// Another folder, bucket or node ends the search and its results, and empties the box.
watch([bucket, remoteNodeId, s3Prefix], backToFolder)

// One file after another: a locked bucket reads them through one keyed reader.
// Another bucket, node or session ends the batch; its rows belong to the old one.
let downloadBatch = 0
watch([bucket, remoteNodeId, contextFingerprint], () => ++downloadBatch)
onBeforeUnmount(() => ++downloadBatch)

async function downloadSelected() {
  const batch = ++downloadBatch
  const picked = visibleObjects.value.filter((object) => selectedObjectKeys.value.has(object.key))
  for (const object of picked) {
    if (batch !== downloadBatch) return
    await locked.download(object)
  }
}

// The ticked rows as they were when a dialog opened; another bucket, node or session closes it.
const archiveOpen = ref(false)
const archiveFiles = ref<ObjectEntry[]>([])
const archiveFolders = ref<FolderEntry[]>([])
const zipStarted = ref(false)
let startedTimer: ReturnType<typeof setTimeout> | undefined
watch([bucket, remoteNodeId, contextFingerprint], () => {
  archiveOpen.value = false
  zipStarted.value = false
  transferOpen.value = false
})
onBeforeUnmount(() => clearTimeout(startedTimer))
// No ZIP before the lock state is read, and an open dialog closes once the bucket is locked.
const zipBlocked = computed(() => lockedOnNode.value || !statusSettled.value)
watch(lockedOnNode, (now) => {
  if (now) archiveOpen.value = false
})

function openArchive() {
  archiveFiles.value = visibleObjects.value.filter((object) => selectedObjectKeys.value.has(object.key))
  archiveFolders.value = visibleFolders.value.filter((folder) => selectedPrefixes.value.has(folder.prefix))
  archiveOpen.value = true
}

function onZipStarted() {
  zipStarted.value = true
  clearTimeout(startedTimer)
  startedTimer = setTimeout(() => (zipStarted.value = false), 5000)
}

function onBarAction(action: SelectionAction) {
  if (action === 'download') void downloadSelected()
  else if (action === 'zip') openArchive()
  else if (action === 'access') emit('public-access', publicTargets())
  else if (action === 'run-workflow') emit('run-workflow', selectedSources())
  else if (action === 'delete') deleteSelection()
  else openTransfer(action, selectedSources())
}

function onObjectAction(object: ObjectEntry, action: RowAction) {
  const key = object.key
  if (action === 'details') openDetails(object)
  else if (action === 'preview') openDetails(object, 'preview')
  else if (action === 'share') void share([object.key])
  else if (action === 'share-link') emit('share-link', { kind: 'object', bucket: bucket.value, key })
  else if (action === 'download') void locked.download(object)
  else if (action === 'access') emit('public-access', [{ kind: 'file', bucket: bucket.value, key }])
  else if (action === 'run-workflow') emit('run-workflow', [{ key, folder: false }])
  else if (action === 'delete' || action === 'purge') deleteObject(object, action === 'purge')
  else if (action !== 'open') openTransfer(action, [{ key, folder: false }])
}

function onFolderAction(folder: FolderEntry, action: RowAction) {
  const key = folder.prefix
  if (action === 'open') openFolder(folder)
  else if (action === 'details') openDetails({ key, name: `${folder.name}/` })
  else if (action === 'share') void share([key])
  else if (action === 'share-link') emit('share-link', { kind: 'folder', bucket: bucket.value, prefix: key })
  else if (action === 'access') emit('public-access', [{ kind: 'folder', bucket: bucket.value, key }])
  else if (action === 'run-workflow') emit('run-workflow', [{ key, folder: true }])
  else if (action === 'delete' || action === 'purge') deleteFolder(folder, action === 'purge')
  else if (action !== 'download' && action !== 'preview') openTransfer(action, [{ key, folder: true }])
}

// A page's rows in the chosen order; folders keep their name order on top.
const sort = ref<ListSort>({ key: 'name', descending: false })
function sortBy(key: SortKey) {
  sort.value = { key, descending: sort.value.key === key ? !sort.value.descending : key !== 'name' }
}
// A phone has no column header, so one button names the order and changes it.
const SORTS: { label: string; sort: ListSort }[] = [
  { label: 'Name A to Z', sort: { key: 'name', descending: false } },
  { label: 'Name Z to A', sort: { key: 'name', descending: true } },
  { label: 'Largest first', sort: { key: 'size', descending: true } },
  { label: 'Smallest first', sort: { key: 'size', descending: false } },
  { label: 'Newest first', sort: { key: 'modified', descending: true } },
  { label: 'Oldest first', sort: { key: 'modified', descending: false } },
]
const sameSort = (left: ListSort, right: ListSort) => left.key === right.key && left.descending === right.descending
const sortLabel = computed(() => SORTS.find((option) => sameSort(option.sort, sort.value))?.label ?? 'Sort')
// With more pages, a sort orders only the listed page; the node lists by name.
const pageSorted = computed(() => page.value > 1 || Boolean(nextToken.value))
const sortScope = computed(() => (pageSorted.value ? 'Sorts this page only' : undefined))
const ariaSort = (key: SortKey) => (sort.value.key === key ? (sort.value.descending ? 'descending' : 'ascending') : undefined)
// A table bucket shows its tables above; its catalog folders and file actions are not for people.
const tableBucket = computed(() => bucketKind.value === 'table')
const folderRows = computed(() =>
  sortRows(visibleFolders.value.filter((folder) => !tableBucket.value || folder.prefix !== '_tables/'), { key: 'name', descending: sort.value.key === 'name' && sort.value.descending }, (folder) => folder))
const runKey = computed(() => (runFilter.value ? `job:${runFilter.value}` : ''))
// A file not read yet, or of a page too large to read, stays listed; only another origin hides it.
const runHides = (key: string) => Boolean(runKey.value && originOf.value.get(key) && originOf.value.get(key)?.key !== runKey.value)
const originUnknown = (key: string) => Boolean(runKey.value) && !originOf.value.get(key)
const objectRows = computed(() => {
  const rows = fileRows(visibleObjects.value, deletedRows.value)
  const shown = runKey.value ? rows.filter(({ deleted, entry }) => !deleted && !runHides(entry.key)) : rows
  return sortRows(shown, sort.value, (row) => row.entry)
})
// Select all and the bulk actions reach only the files the filter shows.
watch(
  () => visibleObjects.value.filter((object) => runHides(object.key)).map((object) => object.key),
  (keys) => (hiddenObjectKeys.value = new Set(keys)),
  { immediate: true },
)
onBeforeUnmount(() => (hiddenObjectKeys.value = new Set()))
// The filtered run as its files name it, once one of them is read.
const filteredRun = computed(() => [...originOf.value.values()].find((origin) => origin.key === runKey.value) ?? null)
function showWholeFolder() {
  const { run: _run, ...rest } = route.query
  void router.push({ query: rest })
}
// Inside a record folder the files repeat its name; the rest of the name says what each is.
// The ellipsis keeps a name such as "_ani_report.txt" from reading as a hidden file.
function shortName(name: string): string {
  const folder = prefix.value.split('/').at(-1) ?? ''
  // A short rest such as ".fa" says too little alone, so then the whole name shows.
  return folder.length >= 8 && name.length >= folder.length + 8 && name.startsWith(folder) && '_.-'.includes(name[folder.length]) ? `…${name.slice(folder.length)}` : name
}
const fileFacts = (object: ObjectEntry) =>
  spaced([object.size !== undefined && formatBinary(object.size), object.lastModified && relativeTime(object.lastModified.toISOString())])

// "1 to 25 of 40"; a filter names what it narrowed instead.
// The catalog folder of a table bucket is neither shown nor counted.
const tableInternals = (list: readonly FolderEntry[]) => (tableBucket.value ? list.filter((folder) => folder.prefix === '_tables/').length : 0)
const onlyTables = computed(() => tableBucket.value && !folderRows.value.length && !visibleObjects.value.length && !deletedRows.value.length)
// A table bucket root that holds nothing but its catalog shows only its tables; a file such as a
// release, a search or another folder brings the list back.
const tablesOnly = computed(() => onlyTables.value && listedOnce.value && !listLoading.value && !listError.value && !prefix.value
  && !nameFilter.value && !searchText.value.trim() && !wholeBucket.value && !runKey.value && page.value === 1 && !nextToken.value)
const rangeText = computed(() => {
  const listed = folders.value.length - tableInternals(folders.value) + objects.value.length
  const shownCount = visibleFolders.value.length - tableInternals(visibleFolders.value) + visibleObjects.value.length
  if (runKey.value) {
    const unknown = objectRows.value.filter(({ entry }) => originUnknown(entry.key)).length
    const known = `${formatCount(objectRows.value.length - unknown)} of ${formatCount(listed)} from this run`
    return unknown ? `${known}, ${formatCount(unknown)} of unknown origin` : known
  }
  // A short folder shown whole is counted at a glance.
  if (!nameFilter.value && shownCount === listed && page.value === 1 && !nextToken.value && listed <= 10) return ''
  if (!nameFilter.value && shownCount === listed) return `${pageRange(page.value, pageSize.value, listed, !nextToken.value, skippedRows.value)}${nextToken.value ? '' : ' in this folder'}`
  return `${formatCount(shownCount)} of ${formatCount(listed)} in ${prefix.value.split('/').at(-1) || bucket.value}`
})

// Share copies the portal links that open the files or folders, one per line. The desktop's own
// origin opens nothing elsewhere, so it links the realm website, and every link names the node.
const shareNote = ref('')
let shareTimer: ReturnType<typeof setTimeout> | undefined
async function share(keys: string[]) {
  const site = desktop ? realmWebsite() : window.location.origin
  const node = remoteNodeId.value ?? realmNodes.localNodeId.value
  const link = (key: string) => {
    const folder = key.endsWith('/')
    const at = folder ? key.slice(0, -1) : key.split('/').slice(0, -1).join('/')
    const query = { ...(at ? { prefix: at } : {}), ...(node ? { node } : {}), ...(activeGroupId.value ? { group: activeGroupId.value } : {}), ...(folder ? {} : { object: key }) }
    return new URL(router.resolve({ name: 'bucket', params: { bucketId: bucket.value }, query }).href, site!).href
  }
  if (site) await copyToClipboard(keys.map(link).join('\n'))
  shareNote.value = !site ? 'No link: the realm website is not known' : keys.length === 1 ? 'Link copied' : `${formatCount(keys.length)} links copied`
  clearTimeout(shareTimer)
  shareTimer = setTimeout(() => (shareNote.value = ''), 2500)
}
onBeforeUnmount(() => clearTimeout(shareTimer))

// The marker version travels with the request: choosing Restore in the dialog
// deletes exactly that marker.
function deleteRestorable(entry: DeletedObjectEntry) {
  requestDelete({
    kind: 'deleted-object',
    bucket: bucket.value,
    nodeId: remoteNodeId.value,
    key: entry.key,
    versionId: entry.markerVersionId,
    headState: 'marker',
    option: 'delete-permanently',
  })
}

const filePicker = ref<HTMLInputElement | null>(null)
// The file chooser takes focus from the menu, so the menu is closed by hand.
const uploadMenuOpen = ref(false)
function pickFiles() {
  uploadMenuOpen.value = false
  filePicker.value?.click()
}
function onPicked(event: Event) {
  uploadMenuOpen.value = false
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (files.length && canWriteCurrentPrefix.value) void requestUpload(files)
}

// The open folder stands beside the heading, so the search field below never moves.
const FolderPath = () => h('div', { class: 'flex min-w-0 flex-1 items-center gap-2' }, [
  s3Prefix.value ? h(Breadcrumbs, { bucket: bucket.value, path: prefix.value, singleLine: true, named: true, onNavigate: openCrumb }) : null,
  listLoading.value ? h(Spinner, { label: 'Loading files', class: 'shrink-0' }) : null,
  h('span', { role: 'status', class: 'shrink-0 text-xs text-muted-foreground' }, shareNote.value),
])

async function onDrop(event: DragEvent) {
  dragActive.value = false
  if (!canWriteCurrentPrefix.value || !bucket.value) return
  const files = await collectDropFiles(event.dataTransfer)
  if (files.length) void requestUpload(files)
}
</script>

<template>
  <div class="min-w-0 space-y-4">
    <EmptyState v-if="!bucket" title="Choose a bucket" />

    <template v-else>
      <!-- The bucket's own actions stand in the page header; the list keeps those of its files. -->
      <Teleport v-if="actionsHost !== null" :to="actionsHost ?? 'body'" :disabled="!actionsHost">
        <span v-if="linksShown && linkReason" class="inline-flex items-center gap-1.5 text-xs text-muted-foreground" :title="linkReason">
          <Share2 class="h-3.5 w-3.5" aria-hidden="true" />{{ linkNote }}
        </span>
        <Button v-else-if="linksShown" variant="outline" size="sm" aria-label="Share bucket" title="Share this bucket with a link" @click="emit('share-link', { kind: 'bucket', bucket })">
          <Share2 class="h-4 w-4" /> Share
        </Button>
        <span class="inline-flex @max-[600px]:hidden [&>button]:w-8 [&>button]:px-0">
          <WatchButton
            surface="bucket"
            :path-prefix="watchPathPrefix"
            :group-id="activeGroupId"
            :resource-label="`${bucket}/${s3Prefix}`"
            bell
            label-class="sr-only"
          />
        </span>
        <span v-if="showStorageButton" data-tour="bucket-settings" class="inline-flex @max-[600px]:hidden">
          <Button variant="outline" size="sm" aria-label="Bucket settings" @click="openBucketSettings"><Settings class="size-4" /> Settings</Button>
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon" class="h-8 w-8" aria-label="More for this bucket" title="More for this bucket"><Ellipsis class="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <template v-if="phone">
              <DropdownMenuItem v-if="phoneWatch?.available" @click="phoneWatch.show()"><Bell class="h-4 w-4" /> Watch</DropdownMenuItem>
              <DropdownMenuItem v-if="showStorageButton" @click="openBucketSettings"><Settings class="h-4 w-4" /> Bucket settings <span v-if="storageCount" class="ml-auto pl-3 tabular-nums text-muted-foreground">{{ storageCount }}</span></DropdownMenuItem>
            </template>
            <!-- A phone cannot mount a bucket. -->
            <DropdownMenuItem v-else-if="!onThisComputer" @click="mountButton?.show()"><HardDrive class="h-4 w-4" /> Mount as folder</DropdownMenuItem>
            <DropdownMenuItem v-if="retainedUnknown" :title="`Needs a long-lived S3 key on ${retainedUnknown}`" @click="mountButton?.showRetained()"><ArchiveRestore class="h-4 w-4" /> Retained writes</DropdownMenuItem>
            <DropdownMenuItem v-if="!refreshing" @click="emit('refresh')"><RefreshCw class="h-4 w-4" /> Refresh</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <WatchButton v-if="phone" ref="phoneWatch" surface="bucket" :path-prefix="watchPathPrefix" :group-id="activeGroupId" :resource-label="`${bucket}/${s3Prefix}`" hide-trigger />
        <MountButton v-if="!onThisComputer" ref="mountButton" hide-trigger :target="{ bucket, nodeId: remoteNodeId, groupId: activeGroupId ?? '', prefix: s3Prefix, distributed: Boolean(setId), locked: lockedOnNode }" />
      </Teleport>
      <Teleport v-if="factsHost && totals.length" :to="factsHost">
        <span v-for="total in totals" :key="total" class="tabular-nums">{{ total }}</span>
      </Teleport>
      <div v-if="!tableBucket || notebooks" class="mb-3 flex min-w-0 items-center gap-4">
        <SectionHeading class="!mb-0 shrink-0" title="Files" :count="filesCount" :icon="Files" />
        <FolderPath />
      </div>
      <!-- What the bucket is: its source, sync and size; the slot adds what is wrong. -->
      <DatabaseHeader :bucket="bucket" :node-id="remoteNodeId" :set-id="setId" :synced-with="syncPartners" :is-public="bucketPublic">
        <template v-if="syncPartners.length">
          <StatusPill v-if="syncProblem" :state="syncProblem" />
          <span v-else class="inline-flex items-center gap-1.5">
            <StatusMark label="Up to date" size="sm" />Up to date<template v-if="lastSync">, last sync {{ relativeTime(lastSync) }}</template>
          </span>
        </template>
        <span v-if="referencedBucket && referencedSource">
          Referenced from
          <RouterLink v-if="referencedLink" :to="referencedLink" class="text-primary hover:underline">{{ referencedSource }}</RouterLink>
          <template v-else>{{ referencedSource }}</template>
        </span>
        <!-- The top bar names the active group, so only a bucket of another group says whose it is. -->
        <span v-if="ownerGroup && ownerGroup.id !== activeGroupId">
          Group <RouterLink :to="{ name: 'group', params: { id: ownerGroup.id } }" class="text-primary hover:underline">{{ ownerGroup.name }}</RouterLink>
        </span>
        <StatusPill v-if="lockedOnNode" state="Locked on the node" tone="attention" :icon="Lock" />
        <span v-if="availableToYou" class="inline-flex items-center gap-1.5"><StatusMark label="Available to you" size="sm" />Available to you</span>
        <span v-if="providerBucket" class="min-w-0 truncate">
          <template v-if="providerBucket.name">Stored in S3 bucket <span class="font-mono text-foreground">{{ providerBucket.name }}</span></template>
          <template v-else>Stored in {{ formatCount(providerBucket.count) }} S3 buckets</template>
        </span>
        <Popover v-if="showReferenceStats">
          <Button
            variant="outline"
            size="sm"
            :title="`${referencesPartial ? 'At least ' : ''}${referenceStats.count} referenced file${referenceStats.count === 1 ? '' : 's'}, ${referencesPartial ? 'at least ' : ''}${formatBinary(referenceStats.bytes)}, open per-source breakdown`"
          >
            <Link2 class="h-4 w-4 text-primary" />
            <span class="text-xs">{{ referencesPartial ? 'At least ' : '' }}{{ referenceStats.count }} referenced, {{ referencesPartial ? 'at least ' : '' }}{{ formatBinary(referenceStats.bytes) }}</span>
          </Button>
          <template #content>
            <div class="space-y-2">
              <div>
                <p class="text-sm font-semibold text-foreground">Referenced data</p>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  {{ referencesPartial ? 'At least ' : '' }}{{ referenceStats.count }} file{{ referenceStats.count === 1 ? '' : 's' }} in this
                  bucket point{{ referenceStats.count === 1 ? 's' : '' }} at data held elsewhere,
                  {{ referencesPartial ? 'at least ' : '' }}{{ formatBinary(referenceStats.bytes) }} in total.
                  <template v-if="referencesPartial">File listing may be incomplete</template>
                </p>
              </div>
              <ul class="space-y-1 border-t border-border-subtle pt-2">
                <li
                  v-for="group in referenceStats.groups"
                  :key="group.key"
                  class="flex items-start justify-between gap-3 text-xs"
                >
                  <span class="min-w-0 text-foreground">
                    <RouterLink
                      v-if="group.connectorId && activeGroupId && shown('connectors')"
                      :to="{ name: 'group', params: { id: activeGroupId }, query: { tab: 'sources', connector: group.connectorId } }"
                      class="block truncate text-primary hover:underline"
                      :title="`${referenceGroupLabel(group)}, open the data source`"
                    >
                      {{ referenceGroupLabel(group) }}
                    </RouterLink>
                    <RouterLink
                      v-else-if="group.originNodeId"
                      :to="{ name: 'status', query: { node: group.originNodeId } }"
                      class="block truncate text-primary hover:underline"
                      :title="`${referenceGroupLabel(group)}, open the node on the Status page`"
                    >
                      {{ referenceGroupLabel(group) }}
                    </RouterLink>
                    <span v-else class="block truncate" :title="referenceGroupLabel(group)">{{ referenceGroupLabel(group) }}</span>
                    <span v-if="group.sourcePaths.length" class="mt-0.5 block truncate font-mono text-xs text-muted-foreground" :title="group.sourcePaths.join('\n')">
                      {{ group.sourcePaths.join(', ') }}<template v-if="group.count > group.sourcePaths.length">, …</template>
                    </span>
                  </span>
                  <span class="shrink-0 font-mono text-muted-foreground">
                    {{ group.count }}, {{ formatBinary(group.bytes) }}
                  </span>
                </li>
              </ul>
            </div>
          </template>
        </Popover>
      </DatabaseHeader>
      <RetainedNotice v-if="!onThisComputer" :target="{ bucket, nodeId: remoteNodeId, groupId: activeGroupId ?? '', prefix: '', distributed: Boolean(setId), locked: lockedOnNode }" @unknown="(where) => (retainedUnknown = where)" />
      <slot name="header" />
      <div v-if="deletedLoading || (showDeleted && deletedTruncated)" class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Spinner v-if="deletedLoading" label="Loading deleted files" />
        <p v-if="showDeleted && deletedTruncated" class="text-xs text-muted-foreground">
          Partial list of deleted files
        </p>
        <Button v-if="showDeleted && deletedNext && !deletedLoading" variant="outline" size="sm" @click="loadDeleted(true)">List more deleted files</Button>
      </div>
      <Notice v-if="deletedError" tone="warning">{{ deletedError }}</Notice>
      <Notice v-if="desktop && currentLinkedFolder" class="flex flex-wrap items-center gap-3" data-testid="linked-folder-note" :icon="false">
        <FolderSync class="h-4 w-4 shrink-0 text-primary" />
        <p class="min-w-0 flex-1">
          <span class="font-medium text-foreground">Linked to {{ folderName(currentLinkedFolder.root) }}{{ linkedPart }}.</span>
          It stays in step with <span class="hash">{{ currentLinkedFolder.root }}</span> on this computer.
        </p>
        <RouterLink
          :to="{ name: 'folder', params: { folderId: currentLinkedFolder.folder_id } }"
          class="text-xs font-medium text-primary hover:underline"
        >
          Open folder
        </RouterLink>
      </Notice>
      <Notice v-if="onThisComputer" class="flex flex-wrap items-center gap-3" data-testid="device-bucket-note" :icon="false">
        <Laptop class="h-4 w-4 shrink-0" />
        <p class="min-w-0 flex-1">
          <span class="font-medium text-foreground">Stored only on this computer.</span>
          Its files are already here, so there is nothing to link.
        </p>
        <Button variant="outline" size="sm" @click="emit('new-bucket')"><Plus class="h-4 w-4" /> New bucket on a realm node</Button>
      </Notice>

      <div v-if="tableBucket && !notebooks && !tablesOnly" class="mb-3 flex min-w-0 items-center gap-4 pt-2">
        <SectionHeading class="!mb-0 shrink-0" title="Files" :count="filesCount" :icon="Files" />
        <FolderPath />
      </div>
      <div
        v-if="!tablesOnly"
        data-tour="bucket-dropzone"
        class="surface overflow-clip"
        :class="dragActive ? 'border-chosen-edge bg-chosen' : ''"
        @dragover.prevent="dragActive = canWriteCurrentPrefix"
        @dragleave="dragActive = false"
        @drop.prevent="onDrop"
      >
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-subtle px-4 py-3 @max-[600px]:px-3">
          <!-- On a phone the search takes a row of its own; the order of the rows and the buttons stand below it. -->
          <div class="page-actions flex min-w-[min(100%,300px)] flex-1 items-center justify-end gap-2 @max-[600px]:flex-wrap">
            <ObjectListBar
              v-model:text="searchText"
              v-model:hinting="hinting"
              class="mr-auto max-w-md @max-[600px]:max-w-none @max-[600px]:basis-full"
              :manager="manager"
              :whole-bucket="wholeBucket"
              @search-bucket="searchBucket"
              @back="backToFolder"
            />
            <span v-if="!wholeBucket && !remoteBlocked" class="mr-auto hidden @max-[600px]:inline-flex">
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="outline" size="sm" :aria-label="`Sort: ${sortLabel}`"><ArrowUpDown class="h-3.5 w-3.5" /> {{ sortLabel }} <ChevronDown class="h-3.5 w-3.5" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <p v-if="sortScope" class="px-2 py-1.5 text-xs font-medium text-muted-foreground">{{ sortScope }}</p>
                  <DropdownMenuItem v-for="option in SORTS" :key="option.label" role="menuitemradio" :aria-checked="sameSort(option.sort, sort)" class="pl-8" @click="sort = option.sort">
                    <span class="absolute left-2 flex h-3.5 w-3.5 items-center justify-center"><Check v-if="sameSort(option.sort, sort)" class="h-3.5 w-3.5" /></span>
                    {{ option.label }}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
            <Button v-if="desktop && currentBindSource && !currentLinkedFolder && !remoteBlocked" variant="outline" size="sm" aria-label="Link a local folder" title="Keep a folder on this computer and this bucket in step" @click="emit('sync-to-computer', currentBindSource)"><FolderSync class="h-4 w-4" /><span :class="toolbarLabel">Link a local folder</span></Button>
            <Button v-if="notebooks && !remoteNodeId && !groupReads" variant="outline" size="sm" :disabled="!canWriteCurrentPrefix" aria-label="New notebook" :title="writeRestrictionMessage ?? 'Create a notebook here'" @click="emit('new-notebook')"><NotebookPen class="h-4 w-4" /><span :class="toolbarLabel">New notebook</span></Button>
            <!-- Upload files is the same upload a drop on the list starts; Add from opens every other
                 source for the open bucket and folder. -->
            <DropdownMenu v-if="!groupReads && !tableBucket" v-model:open="uploadMenuOpen">
              <DropdownMenuTrigger as-child>
                <Button data-tour="bucket-add-data" size="sm" :disabled="Boolean(addReason)" aria-label="Upload" :title="addReason ?? 'Upload files or add data from other sources'"><Upload class="h-4 w-4" /><span :class="desktop ? '' : '@max-[360px]:sr-only'">Upload</span><ChevronDown class="h-3.5 w-3.5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem @click="pickFiles"><Upload class="h-3.5 w-3.5" /> Upload files</DropdownMenuItem>
                <DropdownMenuItem @click="emit('add-data')"><Plus class="h-3.5 w-3.5" /> Add from…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <input ref="filePicker" type="file" multiple class="hidden" aria-hidden="true" tabindex="-1" @change="onPicked" />
            <Button v-if="!groupReads && !tableBucket" variant="outline" size="sm" :disabled="Boolean(addReason)" aria-label="New folder" :title="addReason ?? 'Create a folder'" @click="emit('new-folder')"><FolderPlus class="h-4 w-4" /><span :class="toolbarLabel">New folder</span></Button>
            <Tooltip v-if="addReason && !groupReads && !tableBucket" :label="addReason">
              <button type="button" class="inline-flex shrink-0 rounded-full text-muted-foreground hover:text-foreground" :aria-label="addReason"><Info class="size-4" /></button>
            </Tooltip>
          </div>
        </div>
        <SearchHint v-if="hinting" :text="searchText" :folder="hintFolder" :bucket="bucket" class="mx-3 mb-2 hidden shadow-none @max-[600px]:block" />
        <div v-if="runKey && !wholeBucket && !remoteBlocked" class="flex flex-wrap items-center justify-between gap-2 px-4 pb-2.5 @max-[600px]:px-3">
          <p class="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted-foreground">
            <Filter class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span class="min-w-0 [overflow-wrap:anywhere]">Only the results of
              <RouterLink v-if="filteredRun?.to" :to="filteredRun.to" class="text-primary hover:underline">{{ filteredRun.label }}</RouterLink>
              <template v-else>{{ filteredRun?.label ?? 'one run' }}</template>
            </span>
          </p>
          <Button variant="outline" size="sm" @click="showWholeFolder"><FolderOpen class="h-4 w-4" /> Show the whole folder</Button>
        </div>
        <MetadataSearch
          v-if="wholeBucket"
          ref="bucketSearch"
          v-model:text="searchText"
          :bucket="bucket"
          :node-id="remoteNodeId"
          @open="openHit"
          @back="backToFolder"
        />
        <!-- Remote bucket whose endpoint the browser cannot use: an honest info panel instead of a
             broken listing. The whole-bucket search goes through the REST API, so it stays. -->
        <div v-else-if="remoteBlocked" class="p-8 text-center">
          <CloudOff class="mx-auto h-6 w-6 text-muted-foreground" />
          <p class="mt-3 text-sm font-medium text-foreground">
            Hosted on {{ realmNodes.displayName(remoteNodeId) }}, browsing is unavailable from this origin.
          </p>
          <p class="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            {{
              remoteEndpointMissing
                ? 'No S3 endpoint. Files unavailable.'
                : 'Browser cannot reach S3 or cross-origin access is blocked.'
            }}
          </p>
          <div class="mt-4 flex justify-center gap-2">
            <RefreshButton v-if="!remoteEndpointMissing" :busy="retrySpinning" label="Try again" @click="onRetryObjects" />
            <Button v-if="showSyncButton && desktop && currentBindSource && !currentLinkedFolder" size="sm" @click="emit('sync-to-computer', currentBindSource)">
              <FolderSync class="h-3.5 w-3.5" /> Link a local folder
            </Button>
          </div>
        </div>
        <template v-else>
        <Notice v-if="listError && listAuthError" tone="warning" class="rounded-none border-x-0 border-t-0">
          <p>S3 session rejected. Close it and reopen this node and group.</p>
          <p class="mt-1 break-all font-mono text-xs">{{ listError }}</p>
          <Button variant="outline" size="sm" class="mt-2" @click="s3.clearSessions()"><KeyRound class="h-3.5 w-3.5" /> Close temporary sessions</Button>
        </Notice>
        <p v-else-if="listError" class="border-b border-border-subtle px-4 py-3 text-xs text-destructive">
          {{ listError }}
          <button type="button" class="text-primary hover:underline" :disabled="retrySpinning" @click="onRetryObjects">Try again</button>
        </p>
        <Notice v-else-if="listStale" tone="warning" class="rounded-none border-x-0 border-t-0">
          Cached folders may be outdated
        </Notice>
        <!-- Fixed column widths: a column hidden on a narrow view keeps the actions in their place.
             On a phone the rows become a list with the size and date on a second line. -->
        <table class="w-full table-fixed text-sm @max-[600px]:block">
          <colgroup class="@max-[600px]:hidden">
            <col class="w-11" />
            <col class="@min-[1280px]:w-[40rem]" />
            <col class="w-24" />
            <col class="w-32 @max-[720px]:w-0" />
            <col class="hidden @min-[1280px]:table-column" />
            <col class="w-[132px]" />
          </colgroup>
          <thead class="text-xs text-muted-foreground @max-[600px]:hidden">
            <SelectionBar v-if="selectedCount" :manager="manager" :span="columns - 2" :locked="zipBlocked" :started="zipStarted" :workflows="workflows" @action="onBarAction" />
            <tr v-else class="border-b border-border-subtle">
              <th class="p-0">
                <label class="flex h-11 w-11 items-center justify-center">
                  <input
                    v-if="!groupReads"
                    type="checkbox"
                    class="accent-primary"
                    :checked="allListedSelected"
                    :indeterminate="someListedSelected && !allListedSelected"
                    :disabled="selectableListedCount === 0 || listLoading"
                    aria-label="Select all listed folders and files"
                    @change="setAllListedSelected(($event.target as HTMLInputElement).checked)"
                  />
                </label>
              </th>
              <th class="px-3 py-2 text-left font-medium" :aria-sort="ariaSort('name')">
                <button type="button" class="inline-flex items-center gap-1 hover:text-foreground" :title="sortScope" @click="sortBy('name')">
                  Name <component :is="sort.descending ? ArrowDown : ArrowUp" v-if="sort.key === 'name'" class="h-3 w-3" />
                </button>
              </th>
              <th class="px-3 py-2 text-right font-medium" :aria-sort="ariaSort('size')">
                <button type="button" class="inline-flex items-center gap-1 hover:text-foreground" :title="sortScope" @click="sortBy('size')">
                  Size <component :is="sort.descending ? ArrowDown : ArrowUp" v-if="sort.key === 'size'" class="h-3 w-3" />
                </button>
              </th>
              <th class="overflow-hidden px-3 py-2 text-left font-medium @max-[720px]:p-0" :aria-sort="ariaSort('modified')">
                <button type="button" class="inline-flex items-center gap-1 hover:text-foreground @max-[720px]:hidden" :title="sortScope" @click="sortBy('modified')">
                  Modified <component :is="sort.descending ? ArrowDown : ArrowUp" v-if="sort.key === 'modified'" class="h-3 w-3" />
                </button>
              </th>
              <th class="hidden @min-[1280px]:table-cell"></th>
              <th class="p-0"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="@max-[600px]:block">
            <tr
              v-for="folder in folderRows"
              :key="folder.prefix"
              class="group cursor-pointer border-b border-border-subtle hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none @max-[600px]:flex @max-[600px]:items-center"
              tabindex="0"
              @click="openFolder(folder)"
              @keydown.enter.self="openFolder(folder)"
            >
              <td class="p-0 @max-[600px]:block" @click.stop>
                <label class="flex h-11 w-11 items-center justify-center">
                  <input
                    v-if="!groupReads"
                    type="checkbox"
                    class="accent-primary"
                    :checked="selectedPrefixes.has(folder.prefix)"
                    :disabled="Boolean(folderReason(folder.prefix)) || listLoading"
                    :title="folderReason(folder.prefix) ?? `Select ${folder.name}`"
                    :aria-label="`Select ${folder.name}`"
                    @change="setFolderSelected(folder.prefix, ($event.target as HTMLInputElement).checked)"
                  />
                </label>
              </td>
              <td class="px-3 py-2 @max-[600px]:block @max-[600px]:min-w-0 @max-[600px]:flex-1 @max-[600px]:px-1">
                <span class="flex min-w-0 items-center gap-2">
                  <ObjectIcon :name="folder.name" folder class="size-5" />
                  <button type="button" class="min-w-0 truncate text-left font-medium text-foreground hover:underline @max-[600px]:line-clamp-2 @max-[600px]:whitespace-normal @max-[600px]:break-all" :title="`${folder.name}/`" @click.stop="openFolder(folder)">{{ folder.name }}</button>
                  <Badge v-if="folderPublic(folder.prefix)" variant="success" size="sm" class="shrink-0" title="Everyone can read this folder">
                    <Globe class="mr-0.5 h-3 w-3" aria-hidden="true" /> Public
                  </Badge>
                  <ArrowLeftRight
                    v-if="!wholeBucketSynced && keyIsSynced(folder.prefix)"
                    class="h-3 w-3 shrink-0 text-muted-foreground"
                    aria-label="Covered by a sync relationship"
                  />
                  <!-- Tooltip lives on a span: title on inline svg is unreliable. -->
                  <Tooltip v-if="references.prefixHasReferences(folder.prefix)">
                    <span class="shrink-0" tabindex="0">
                      <Link2 class="h-3 w-3 text-muted-foreground" aria-label="Contains referenced files" />
                    </span>
                    <template #content>{{ prefixReferenceSummary(folder.prefix) }}</template>
                  </Tooltip>
                </span>
              </td>
              <!-- A folder has no size or date of its own. -->
              <td class="px-3 py-2 @max-[600px]:hidden"><span class="sr-only">No size for a folder</span></td>
              <td class="px-3 py-2 @max-[600px]:hidden"><span class="sr-only">No date for a folder</span></td>
              <td class="hidden @min-[1280px]:table-cell"></td>
              <td class="px-2 @max-[600px]:block">
                <div class="flex items-center justify-end gap-1">
                  <RowMenu
                    :name="`${folder.name}/`"
                    folder
                    :change-reason="folderReason(folder.prefix)"
                    :access="Boolean(activeGroupId) && !groupReads && !bucketPublic"
                    :links="linksShown"
                    :link-reason="linkReason"
                    :workflows="workflows && !groupReads"
                    :copy="writableGroups.writable.value.length > 0"
                    @pick="(action: RowAction) => onFolderAction(folder, action)"
                  />
                </div>
              </td>
            </tr>
            <!-- Row click opens the file details; the action buttons stop
                 propagation and open the tab they name. -->
            <template
              v-for="{ deleted, entry: object } in objectRows"
              :key="`${deleted ? 'deleted:' : ''}${object.key}`"
            >
            <tr
              v-if="!deleted"
              class="group cursor-pointer border-b border-border-subtle hover:bg-muted/30 @max-[600px]:flex @max-[600px]:items-center"
              @click="openObject(object)"
            >
              <td class="p-0 @max-[600px]:block" @click.stop>
                <label class="flex h-11 w-11 items-center justify-center">
                  <input
                    v-if="!groupReads"
                    type="checkbox"
                    class="accent-primary"
                    :checked="selectedObjectKeys.has(object.key)"
                    :disabled="Boolean(objectReason(object.key)) || listLoading"
                    :title="objectReason(object.key) ?? `Select ${object.name}`"
                    :aria-label="`Select ${object.name}`"
                    @change="setObjectSelected(object.key, ($event.target as HTMLInputElement).checked)"
                  />
                </label>
              </td>
              <td class="px-3 py-2 @max-[600px]:block @max-[600px]:min-w-0 @max-[600px]:flex-1 @max-[600px]:px-1">
                <span class="flex min-w-0 items-center gap-2">
                  <ObjectIcon :name="object.name" class="size-5" />
                  <span class="min-w-0">
                    <button
                      type="button"
                      class="flex min-w-0 max-w-full text-left hover:underline @max-[600px]:items-end"
                      :class="brokenReason(object.key) ? 'text-destructive' : isNotebook(object) ? 'font-medium text-primary' : 'text-foreground'"
                      :title="brokenReason(object.key) ?? object.name"
                      @click.stop="openObject(object)"
                    >
                      <span class="truncate @max-[600px]:line-clamp-2 @max-[600px]:whitespace-normal @max-[600px]:break-all">{{ splitName(shortName(object.name))[0] }}</span><span class="shrink-0 whitespace-nowrap">{{ splitName(shortName(object.name))[1] }}</span>
                    </button>
                    <span class="hidden text-xs tabular-nums text-muted-foreground @max-[600px]:block">{{ fileFacts(object) }}</span>
                  </span>
                  <span v-if="isNotebook(object)" class="shrink-0 text-xs font-normal text-muted-foreground">Notebook</span>
                  <Badge v-if="originUnknown(object.key)" variant="outline" size="sm" class="shrink-0" title="Not known yet whether this run wrote this file">
                    Origin unknown
                  </Badge>
                  <Badge v-if="locked.keyPending(object.key)" variant="warn" size="sm" class="shrink-0">
                    Key pending
                  </Badge>
                  <Badge v-if="filePublic(object.key)" variant="success" size="sm" class="shrink-0" title="Everyone can read this file">
                    <Globe class="mr-0.5 h-3 w-3" aria-hidden="true" /> Public
                  </Badge>
                  <ArrowLeftRight
                    v-if="!wholeBucketSynced && keyIsSynced(object.key)"
                    class="h-3 w-3 shrink-0 text-muted-foreground"
                    aria-label="Covered by a sync relationship"
                  />
                  <Tooltip v-if="references.keyIsReferenced(object.key)">
                    <span class="shrink-0" tabindex="0">
                      <Link2 class="h-3 w-3 text-muted-foreground" :aria-label="referencedFrom(object.key)" />
                    </span>
                    <template #content>{{ referencedFrom(object.key) }}</template>
                  </Tooltip>
                </span>
              </td>
              <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground @max-[600px]:hidden">{{ object.size !== undefined ? formatBinary(object.size) : '' }}</td>
              <td class="overflow-hidden whitespace-nowrap px-3 py-2 text-muted-foreground @max-[720px]:p-0 @max-[600px]:hidden">
                <span class="@max-[720px]:hidden">{{ object.lastModified ? relativeTime(object.lastModified.toISOString()) : '' }}</span>
              </td>
              <td class="hidden @min-[1280px]:table-cell"></td>
              <td class="px-2 @max-[600px]:block">
                <div class="flex items-center justify-end gap-1">
                  <IconButton label="Preview" variant="outline" size="icon" class="h-8 w-8 @max-[600px]:hidden" @click.stop="openDetails(object, 'preview')"><Eye class="size-3.5" /></IconButton>
                  <IconButton label="Download" variant="outline" size="icon" class="h-8 w-8 @max-[340px]:hidden" @click.stop="locked.download(object)"><Download class="size-3.5" /></IconButton>
                  <RowMenu
                    :name="object.name"
                    :change-reason="objectReason(object.key)"
                    :access="Boolean(activeGroupId) && !groupReads && !bucketPublic"
                    :links="linksShown"
                    :link-reason="linkReason"
                    :workflows="workflows && !groupReads"
                    :copy="writableGroups.writable.value.length > 0"
                    @pick="(action: RowAction) => onObjectAction(object, action)"
                  />
                </div>
              </td>
            </tr>
            <!-- Marker-headed keys: hidden by an ordinary listing, offered back
                 here so a restore never leaves the browser. -->
            <tr
              v-else
              class="border-b border-border-subtle bg-muted/20 text-muted-foreground @max-[600px]:flex @max-[600px]:items-center"
            >
              <td class="w-11 p-0 @max-[600px]:block"></td>
              <td class="px-3 py-2 @max-[600px]:block @max-[600px]:min-w-0 @max-[600px]:flex-1 @max-[600px]:px-1">
                <span class="flex min-w-0 items-center gap-2">
                  <ObjectIcon :name="object.name" :folder="object.folder" class="size-5 opacity-60" />
                  <!-- Its files are restored one by one inside. -->
                  <button v-if="object.folder" type="button" class="min-w-0 truncate text-left line-through" :title="`${object.name}/`" @click="openFolder({ prefix: object.key, name: object.name })">{{ object.name }}</button>
                  <span v-else class="truncate line-through" :title="object.name">{{ object.name }}</span>
                  <Badge :variant="stateVariant('deleted')" size="sm">Deleted</Badge>
                </span>
              </td>
              <td class="@max-[600px]:hidden"></td>
              <td class="overflow-hidden whitespace-nowrap px-3 py-2 @max-[720px]:p-0 @max-[600px]:hidden">
                <span class="@max-[720px]:hidden">{{ object.lastModified ? relativeTime(object.lastModified.toISOString()) : '' }}</span>
              </td>
              <td class="hidden @min-[1280px]:table-cell"></td>
              <td class="px-2 @max-[600px]:block">
                <div v-if="!object.folder" class="flex items-center justify-end gap-1">
                  <Spinner v-if="restoringKey === object.key" label="Restoring the file" />
                  <IconButton
                    v-if="!setId"
                    label="Restore"
                    :disabled-reason="objectReason(object.key)"
                    @click.stop="restoreObject(object)"
                  ><Undo2 class="size-3.5" /></IconButton>
                  <IconButton
                    label="Delete permanently…"
                    class="text-destructive hover:text-destructive"
                    :disabled-reason="objectReason(object.key)"
                    @click.stop="deleteRestorable(object)"
                  ><Trash2 class="size-3.5" /></IconButton>
                </div>
              </td>
            </tr>
            </template>
            <tr v-if="(listLoading || (!listedOnce && !listError)) && !visibleFolders.length && !visibleObjects.length && !deletedRows.length" class="@max-[600px]:block">
              <td :colspan="columns" class="px-4 py-10 @max-[600px]:block">
                <Spinner show-label label="Loading files…" class="justify-center" />
              </td>
            </tr>
            <tr v-else-if="isEmpty || onlyTables" class="@max-[600px]:block">
              <td :colspan="columns" class="px-4 py-10 text-center text-xs text-muted-foreground @max-[600px]:block">
                <template v-if="nameFilter">No names here start with "{{ nameFilter }}".</template>
                <template v-else-if="tableBucket">Only tables here</template>
                <template v-else-if="nextToken || folders.length || objects.length">No matches on this page.</template>
                <template v-else>{{ canWriteCurrentPrefix ? 'Drop files here' : 'Empty folder (read-only)' }}</template>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="rangeText && ((!isEmpty && !onlyTables) || page > 1 || nextToken)" class="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs text-muted-foreground @max-[600px]:px-3">
          <span class="tabular-nums">{{ rangeText }}</span>
          <!-- Rows per page and the pager show once there is more than one page. -->
          <div v-if="page > 1 || nextToken" class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2 @max-[600px]:hidden">
              Rows per page
              <Select
                :model-value="String(pageSize)"
                :options="PAGE_SIZE_OPTIONS"
                aria-label="Rows per page"
                class="h-8 w-20 text-xs text-foreground"
                @update:model-value="(value: string) => setPageSize(Number(value))"
              />
            </label>
            <span class="flex items-center gap-2">
              <IconButton label="Previous page" variant="outline" size="icon" class="h-8 w-8" :disabled="page <= 1 || listLoading" @click="previousPage">
                <ChevronLeft class="size-3.5" />
              </IconButton>
              <IconButton label="Next page" variant="outline" size="icon" class="h-8 w-8" :disabled="!nextToken || listLoading" @click="nextPage">
                <ChevronRight class="size-3.5" />
              </IconButton>
            </span>
          </div>
        </div>
        <template v-if="selectedCount">
          <div class="hidden h-16 @max-[600px]:block md:!hidden" aria-hidden="true" />
          <SelectionBar bottom :manager="manager" :locked="zipBlocked" :workflows="workflows" class="hidden @max-[600px]:flex" @action="onBarAction" />
        </template>
        </template>
        <button
          v-if="!wholeBucket && searchText.trim().length >= 2"
          type="button"
          class="flex w-full items-center gap-2 border-t border-border-subtle px-4 py-2 text-left text-xs text-primary hover:bg-muted/50"
          @click="searchBucket"
        >
          <Search class="h-3.5 w-3.5" /> Search the whole bucket for "{{ searchText.trim() }}"
        </button>
      </div>
      <template v-if="!remoteBlocked">
      <TransferDialog
        v-model:open="transferOpen"
        :mode="transferMode"
        :bucket="bucket"
        :prefix="s3Prefix"
        :node-id="remoteNodeId"
        :sources="transferSources"
        @done="onTransferDone"
      />
      <ArchiveDialog
        v-model:open="archiveOpen"
        :bucket="bucket"
        :prefix="s3Prefix"
        :node-id="remoteNodeId"
        :node-name="realmNodes.displayName(remoteNodeId ?? realmNodes.localNodeId.value)"
        :files="archiveFiles"
        :folders="archiveFolders"
        :distributed="Boolean(setId)"
        @started="onZipStarted"
      />
      <KeyedReadNotice :wait="locked.wait.value" action="download" class="max-w-xl" @cancel="locked.cancel()" />

      <slot />
      </template>
    </template>

  </div>
</template>
