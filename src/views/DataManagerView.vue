<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Input from '@/components/ui/Input.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import Notice from '@/components/ui/Notice.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Sheet from '@/components/ui/Sheet.vue'
import SheetContent from '@/components/ui/SheetContent.vue'
import AddDataDialog from '@/components/data/AddDataDialog.vue'
import DataViewSkeleton from '@/components/data/DataViewSkeleton.vue'
import BindFolderDialog from '@/components/desktop/BindFolderDialog.vue'
import NewBucketDialog from '@/components/desktop/NewBucketDialog.vue'
import CreateBucketDialog from '@/components/data/CreateBucketDialog.vue'
import BucketSidebar from '@/components/data/manager/BucketSidebar.vue'
import BucketUpload from '@/components/data/manager/BucketUpload.vue'
import NodePicker from '@/components/data/NodePicker.vue'
import DeleteDialog from '@/components/data/DeleteDialog.vue'
import FileDetailsDialog from '@/components/data/FileDetailsDialog.vue'
import PublicAccessDialog from '@/components/data/PublicAccessDialog.vue'
import ShareLinkDialog from '@/components/data/ShareLinkDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import DistributionBanner from '@/components/data/manager/DistributionBanner.vue'
import ObjectBrowser from '@/components/data/manager/ObjectBrowser.vue'
import UploadPanel from '@/components/data/manager/UploadPanel.vue'
import VisitorData from '@/components/data/VisitorData.vue'
import TableBucketPanel from '@/components/tables/TableBucketPanel.vue'
import NewNotebookDialog from '@/components/notebook/NewNotebookDialog.vue'
import WorkflowPickerDialog from '@/components/compute/workflows/WorkflowPickerDialog.vue'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useDataManager } from '@/composables/useDataManager'
import { useBucketDistribution } from '@/composables/useBucketDistribution'
import { providePageContext } from '@/composables/usePageContext'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { useS3, s3ErrorMessage } from '@/composables/useS3'
import { folderNameProblem } from '@/lib/bucketName'
import { isDesktop } from '@/lib/desktop'
import type { BindSource } from '@/lib/bindSource'
import { placeName, placeTitle } from '@/lib/bucketPlace'
import type { PublicTarget } from '@/lib/publicAccess'
import type { TransferSource } from '@/lib/objectMove'
import type { LaunchItem } from '@/lib/workflows/launchMatch'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { RouterLink } from 'vue-router'
import type { ObjectSearchHit, ShareTarget } from '@/lib/api'
import { ArrowLeft, ChevronDown, FolderPlus, KeyRound, Package, Server, ShieldAlert, Table2 } from '@lucide/vue'

const { bootstrapped, currentUser, myGroups, sessionEpoch } = useAruna()
const s3 = useS3()
const desktop = isDesktop()

const manager = useDataManager()
const {
  route,
  router,
  bucket,
  bucketMissing,
  s3Prefix,
  remoteNodeId,
  realmNodes,
  selectedGroupId,
  selectedGroupName,
  groupsLoading,
  hasGroups,
  contextBusy,
  contextError,
  contextHold,
  contextReady,
  viewReady,
  requiredNodeId,
  requiredNodeName,
  sessionWarning,
  openSelectedContext,
  bucketNodeChoice,
  recentNodes,
  pickNode,
  activeGroupId,
  publicAccess,
  syncsForKey,
  canWriteCurrentPrefix,
  listedKeys,
  references,
  loadObjects,
  loadSyncOverview,
  bucketList,
  detailsKey,
  detailsTab,
  detailsObject,
  setDetailsTab,
  closeDetails,
  previewReferencedFrom,
  previewProbeReference,
  deleteRequest,
  deleteSyncApplies,
  requestDelete,
  closeDelete,
  onDeleteCompleted,
  refreshSpinning,
  onRefresh,
  bucketKind,
  bucketKindFailure,
  kindWriteReason,
  reloadBucketKind,
} = manager

// The content width sets the layout, as the app's sidebar takes its part of the window. Below
// 960 px the title picks the bucket and the list opens in a sheet; below 600 px it is a phone.
const root = ref<HTMLElement | null>(null)
const { width: viewWidth } = useElementSize(root)
const narrow = computed(() => viewWidth.value > 0 && viewWidth.value < 960)
// Once shown, the view stays while a bucket on another node opens; a new group or user starts over.
const viewKept = ref(false)
watch(viewReady, (ready) => ready && (viewKept.value = true), { immediate: true })
watch([selectedGroupId, () => currentUser.value?.id], () => (viewKept.value = false))
const phone = computed(() => viewWidth.value > 0 && viewWidth.value < 600)
const pickerOpen = ref(false)
const actionsHost = ref<HTMLElement | null>(null)
const factsHost = ref<HTMLElement | null>(null)
watch(narrow, (value) => {
  if (!value) pickerOpen.value = false
})
watch([bucket, remoteNodeId], () => (pickerOpen.value = false))
function newBucketFromPicker() {
  pickerOpen.value = false
  newBucketOpen.value = true
}

providePageContext(() => ({
  kind: 'data manager',
  title: bucket.value ? `${bucket.value}/${s3Prefix.value}` : 'No bucket open',
  details: {
    group: selectedGroupId.value,
    bucket: bucket.value,
    prefix: s3Prefix.value,
    'listed objects': String(listedKeys.value.size),
  },
}))

// Bumped after every deletion so the open file details reload their panels.
const detailsRevision = ref(0)

async function onDeleted(result: Parameters<typeof onDeleteCompleted>[0]) {
  await onDeleteCompleted(result)
  detailsRevision.value += 1
}

// ── Public access ───────────────────────────────────────────────────────────
const publicOpen = ref(false)
const publicTargets = ref<PublicTarget[]>([])

function openPublicAccess(targets: PublicTarget[]) {
  publicTargets.value = targets
  publicOpen.value = true
}

// ── Run a workflow ──────────────────────────────────────────────────────────
// Each ticked file is pinned to the version its node holds now, on the node that holds the
// bucket; a folder has no version and is read as it is when the run starts.
const { shown } = usePortalFeatures()
const workflowItems = ref<LaunchItem[]>([])
const workflowOpen = ref(false)
const workflowBusy = ref(false)
const workflowError = ref<string | null>(null)
let workflowRun = 0

async function runWorkflow(sources: TransferSource[]) {
  const id = ++workflowRun
  const epoch = sessionEpoch.value
  const place = { bucket: bucket.value, node: remoteNodeId.value }
  const holder = place.node ?? realmNodes.localNodeId.value ?? null
  const current = () => id === workflowRun && epoch === sessionEpoch.value && bucket.value === place.bucket && remoteNodeId.value === place.node
  const files = sources.filter((source) => !source.folder)
  workflowBusy.value = true
  workflowError.value = null
  try {
    const heads: Array<Awaited<ReturnType<typeof s3.headObject>>> = new Array(files.length)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
      while (next < files.length && current()) {
        const at = next++
        heads[at] = await s3.headObject(place.bucket, files[at].key, place.node)
      }
    }))
    if (!current()) return
    const items: LaunchItem[] = sources.filter((source) => source.folder).map((source) => ({ kind: 'folder', bucket: place.bucket, key: source.key, version_id: '', source_node_id: holder }))
    files.forEach((source, at) => {
      const head = heads[at]
      if (!head.versionId) throw new Error(`${source.key} has no version to pin.`)
      items.push({ kind: 'file', bucket: place.bucket, key: source.key, version_id: head.versionId, source_node_id: holder, size_bytes: head.size ?? null, media_type: head.contentType ?? null })
    })
    workflowItems.value = items
    workflowOpen.value = true
  } catch (cause) {
    if (current()) workflowError.value = s3ErrorMessage(cause, place.bucket)
  } finally {
    if (id === workflowRun) workflowBusy.value = false
  }
}
watch([bucket, remoteNodeId, sessionEpoch], () => {
  workflowRun++
  workflowBusy.value = false
  workflowError.value = null
  workflowOpen.value = false
})

// ── Share links ─────────────────────────────────────────────────────────────
const shareOpen = ref(false)
const shareTarget = ref<ShareTarget | null>(null)
const writableGroups = useWorkflowGroups()
const shareWrites = computed(() => !activeGroupId.value || writableGroups.canWrite(activeGroupId.value))
const shareName = computed(() => {
  const target = shareTarget.value
  if (!target || target.kind === 'dataset') return ''
  const path = target.kind === 'bucket' ? target.bucket : target.kind === 'folder' ? target.prefix : target.key
  return path.replace(/\/$/, '').split('/').at(-1) ?? path
})

function openShareLink(target: ShareTarget) {
  shareTarget.value = target
  shareOpen.value = true
}

// ── Bucket sync ─────────────────────────────────────────────────────────────
// "Link a local folder": the desktop binds a bucket to a folder. The source
// always comes with explicit node and group ids; newBucket is made by the link.
const bindOpen = ref(false)
const bindTarget = ref<BindSource & { newBucket?: boolean }>({ bucket: '', nodeId: '', groupId: '' })

function openBindDialog(source: BindSource & { newBucket?: boolean }) {
  bindTarget.value = source
  bindOpen.value = true
}

// New bucket: it opens once made; in the desktop it may go on to the link dialog.
const newBucketOpen = ref(false)
watch(newBucketOpen, (open) => {
  contextHold.value = open
})
// The top bar's Create menu opens the dialog with ?create=bucket; the marker goes once read.
watch(
  () => route.query.create,
  (create) => {
    if (create !== 'bucket') return
    newBucketOpen.value = true
    const { create: _create, ...rest } = route.query
    void router.replace({ query: rest })
  },
  { immediate: true },
)

// A found folder opens itself; a found file opens the folder that holds it, on the hit's node.
// A folder hit opens the folder; a file hit opens its folder with the file's details.
function openFound(hit: ObjectSearchHit) {
  const isFolder = hit.key.endsWith('/')
  const folder = isFolder ? hit.key.slice(0, -1) : hit.key.split('/').slice(0, -1).join('/')
  const here = remoteNodeId.value ? hit.issuer_node_id === remoteNodeId.value : realmNodes.isLocalNode(hit.issuer_node_id)
  if (here && isFolder) return manager.navigateTo(folder)
  const node = here ? remoteNodeId.value : realmNodes.isLocalNode(hit.issuer_node_id) ? null : hit.issuer_node_id
  void router.push({
    name: 'bucket',
    params: { bucketId: hit.bucket },
    query: { ...(folder ? { prefix: folder } : {}), ...(node ? { node } : {}), group: hit.group_id, ...(isFolder ? {} : { object: hit.key }) },
  })
}

// A referenced bucket goes on to the list import of its source address, once the bucket is open.
const addDataTab = ref<string | undefined>(undefined)
const addDataLink = ref<string | undefined>(undefined)
const pendingImport = ref<{ bucket: string; nodeId: string | null; source: string } | null>(null)
watch([bucket, remoteNodeId, contextReady, pendingImport], () => {
  const pending = pendingImport.value
  if (!pending || bucket.value !== pending.bucket || remoteNodeId.value !== pending.nodeId || !contextReady.value) return
  pendingImport.value = null
  addDataTab.value = 'list'
  addDataLink.value = pending.source
  addDataOpen.value = true
})
function onBucketCreated(created: BindSource, source?: string) {
  const nodeId = realmNodes.isLocalNode(created.nodeId) ? null : created.nodeId
  pendingImport.value = source ? { bucket: created.bucket, nodeId, source } : null
  manager.openSearchHit({
    arn: '',
    bucket: created.bucket,
    node_id: created.nodeId,
    group_id: created.groupId,
    group_name: myGroups.value.find((group) => group.id === created.groupId)?.name ?? null,
    created_at: '',
  })
  refreshShownBuckets()
}

// The list shown: every node through the search, or the one node, which also
// stands in when an older node cannot list without a name.
function refreshShownBuckets() {
  const search = bucketNodeChoice.value === null && !manager.allBuckets.needsName.value
  void (search ? manager.allBuckets.reload() : bucketList.refresh())
}

// The desktop names the place; kind and id go to the tooltip.
const headerPlace = computed(() => {
  const node = desktop ? realmNodes.nodeById(requiredNodeId.value) : null
  return node
    ? { name: placeName(node), title: placeTitle(node) }
    : { name: requiredNodeName.value, title: `${requiredNodeName.value} (${requiredNodeId.value})` }
})

function onSyncChanged() {
  refreshShownBuckets()
  void loadSyncOverview()
}

const addDataOpen = ref(false)
// A bucket of this node stored on more nodes shows its state above the files. A bucket the realm
// list names on one node is not asked about; the node waits while that list is read, and for a
// bucket it does not name until the listing answered. A missing bucket is never asked about.
const listedBucket = ref('')
const bucketPlace = () => `${remoteNodeId.value ?? ''}|${bucket.value}`
watch([manager.listedOnce, manager.listError], ([listed, failed]) => {
  if (listed || failed) listedBucket.value = bucketPlace()
})
const knownOrdinary = computed(() => {
  const here = manager.allBuckets.hits.value.filter((hit) =>
    hit.bucket === bucket.value && (remoteNodeId.value ? hit.node_id === remoteNodeId.value : realmNodes.isLocalNode(hit.node_id)))
  if (here.some((hit) => !hit.set_id)) return true
  if (manager.bucketMissing.value) return true
  if (!here.length && listedBucket.value !== bucketPlace()) return null
  return !here.length && manager.allBuckets.loading.value ? null : false
})
const distribution = useBucketDistribution(bucket, remoteNodeId, knownOrdinary)
const storedBucket = computed(() => distribution.view.value ?? undefined)
const spreadNodes = computed(() => storedBucket.value?.members.map((member) => member.nodeId) ?? [])
// The nodes named next to the bucket name: every node of a spread bucket, else its one node.
const headerNodes = computed(() => (spreadNodes.value.length > 1 ? spreadNodes.value : requiredNodeId.value ? [requiredNodeId.value] : []))
const nodesShown = computed(() => route.name === 'bucket' && !notebooksView.value && headerNodes.value.length > 0)
// A table bucket holds Iceberg tables: the node that holds it names it as one. A refresh reads
// the kinds of every listed node again, as it reads the bucket lists.
const tableBuckets = useTableBuckets()
const tableBucket = computed(() => bucketKind.value === 'table')
const tablesRevision = ref(0)
function refreshAll() {
  onRefresh()
  tablesRevision.value++
  void tableBuckets.reloadAll()
}
// The menu of an open bucket holds its refresh.
const browserOpen = computed(() => Boolean(bucket.value) && viewReady.value && !contextBusy.value && !bucketMissing.value)
const NODE_LINK = 'inline-flex items-center gap-1 whitespace-nowrap text-foreground hover:underline'
const bucketSetId = computed(() => distribution.view.value?.live?.setId ?? (distribution.state.value === 'ordinary' ? null : undefined))
// The picker stands in for the list wherever the list itself would show.
const listReachable = computed(() => Boolean(currentUser.value && s3.connectedEndpoint.value))
const newNotebookOpen = ref(false)
// The notebooks entry is this same view with notebooks highlighted.
const notebooksView = computed(() => route.name === 'notebooks' || route.query.notebooks === '1')
const headerTitle = computed(() => (notebooksView.value ? 'Notebooks' : route.name === 'bucket' ? bucket.value : 'Data'))
const headerDescription = computed(() =>
  notebooksView.value
    ? 'Open or create a notebook here'
    : '',
)
// The Add data browser may open another node or group; the view takes its
// own session back once the dialog closes.
watch(addDataOpen, (open) => {
  contextHold.value = open
  if (!open) addDataTab.value = addDataLink.value = undefined
})

// Browsing another node in the dialog takes the active session along; the bucket keeps its group.
const addDataGroup = ref<string | null>(null)
watch([activeGroupId, selectedGroupId, sessionEpoch], ([active, selected, epoch], [, , before]) => {
  if (active) addDataGroup.value = active
  else if (selected !== addDataGroup.value || epoch !== before) addDataGroup.value = null
}, { immediate: true })

// Upload files asks for a bucket first: the dialog opens once one is open and ready.
const uploadPending = ref(false)
watch([bucket, contextReady, uploadPending], () => {
  if (!uploadPending.value || !bucket.value || !contextReady.value) return
  uploadPending.value = false
  addDataOpen.value = true
})
// Files chosen before a bucket was open upload into the one the person opens next, once its node
// has said that it takes files; a bucket that takes none says why above its list.
const pendingFiles = ref<File[]>([])
const hasBuckets = computed(() => (manager.allBuckets.needsName.value || bucketNodeChoice.value !== null
  ? manager.sidebarBuckets.value.length : manager.allBuckets.hits.value.length) > 0)
const mayUpload = computed(() => !selectedGroupId.value || writableGroups.canWrite(selectedGroupId.value))
watch([bucket, contextReady, bucketKind, bucketKindFailure, pendingFiles], () => {
  if (!pendingFiles.value.length || !bucket.value || !contextReady.value) return
  if (!bucketKind.value && !bucketKindFailure.value) return
  const files = pendingFiles.value
  pendingFiles.value = []
  void manager.requestUpload(files)
})
watch([selectedGroupId, () => currentUser.value?.id], () => (pendingFiles.value = []))
// The retired bucket-builder route redirects here with ?addData=1 so old links
// land in the consolidated dialog; strip the marker once consumed.
watch(
  () => route.query.addData,
  (flag) => {
    if (flag === undefined) return
    if (flag === '1') uploadPending.value = true
    const { addData: _addData, ...rest } = route.query
    void router.replace({ query: rest })
  },
  { immediate: true },
)

const newFolderOpen = ref(false)
const newFolderName = ref('')
const newFolderBusy = ref(false)
const newFolderError = ref<string | null>(null)
// An empty name is invalid too, but says nothing until a person types.
const newFolderProblem = computed(() => folderNameProblem(newFolderName.value.trim()))
const newFolderInvalid = computed(() => Boolean(newFolderProblem.value))

// Bumped on every open and close of the dialog and on unmount: a folder asked for in another
// lifetime of it is never made.
let folderRun = 0
watch(newFolderOpen, () => folderRun++)
onBeforeUnmount(() => folderRun++)

function openNewFolder() {
  if (!canWriteCurrentPrefix.value) return
  newFolderName.value = ''
  newFolderError.value = null
  newFolderOpen.value = true
}

async function createFolder() {
  if (newFolderInvalid.value || newFolderBusy.value) return
  newFolderBusy.value = true
  newFolderError.value = null
  // Everything the write names is taken now: another bucket of the same name on another node,
  // another group or session must not receive it.
  const target = {
    bucket: bucket.value,
    prefix: s3Prefix.value,
    name: newFolderName.value.trim(),
    node: remoteNodeId.value,
    group: activeGroupId.value,
    key: s3.activeKey.value?.accessKeyId ?? null,
    epoch: sessionEpoch.value,
    run: folderRun,
  }
  const same = () =>
    target.run === folderRun && newFolderOpen.value && target.epoch === sessionEpoch.value && target.bucket === bucket.value
    && target.prefix === s3Prefix.value && target.node === remoteNodeId.value && target.group === activeGroupId.value
    && target.key === (s3.activeKey.value?.accessKeyId ?? null)
  const targetKey = `${target.prefix}${target.name}/`
  // A folder is a file write: only a bucket its node names as ordinary takes one.
  if (bucketKind.value !== 'ordinary') {
    newFolderError.value = kindWriteReason.value ?? 'Read-only bucket'
    newFolderBusy.value = false
    return
  }
  if (!s3.canWrite(target.bucket, targetKey, target.node)) {
    newFolderError.value = 'Folder creation unavailable in this session'
    newFolderBusy.value = false
    return
  }
  try {
    // The kind is read again by the node right before the write, for the bucket the folder goes to.
    const confirmed = await reloadBucketKind()
    if (!same()) return
    if (confirmed !== 'ordinary') {
      newFolderError.value = kindWriteReason.value ?? 'Read-only bucket'
      return
    }
    await s3.createFolder(target.bucket, target.prefix, target.name, target.node)
    if (!same()) return
    newFolderOpen.value = false
    await loadObjects()
  } catch (err) {
    if (same()) newFolderError.value = s3ErrorMessage(err)
  } finally {
    newFolderBusy.value = false
  }
}
</script>

<template>
  <!-- The content width, not the window, sets the layout: the app's sidebar takes its part. -->
  <div ref="root" class="@container">
    <PageHeader
      :title="headerTitle"
      :icon="route.name === 'bucket' && !notebooksView ? (tableBucket ? Table2 : Package) : undefined"
      :crumbs="route.name === 'bucket' && !notebooksView && bucket ? [{ label: bucket }] : []"
      :docs="{ topic: 'upload-data', section: 'Create a bucket and upload' }"
    >
      <template #title>
        <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <button
            v-if="narrow && listReachable && bucket"
            type="button"
            class="inline-flex max-w-full items-center gap-1.5 hover:text-primary"
            aria-haspopup="dialog"
            :aria-label="`${headerTitle}, switch bucket`"
            @click="pickerOpen = true"
          >
            <span class="min-w-0 text-left [overflow-wrap:anywhere]">{{ headerTitle }}</span>
            <ChevronDown class="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
          <span v-else class="max-w-full truncate" :title="headerTitle">{{ headerTitle }}</span>
        </span>
      </template>
      <template v-if="notebooksView" #description>{{ headerDescription }}</template>
      <template v-else-if="nodesShown" #description>
        <!-- Up to two nodes by name; more collapse into one menu so the header stays short. -->
        <span class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="inline-flex flex-wrap items-center gap-x-1.5" aria-label="Stored on">
            Stored on
            <template v-if="headerNodes.length <= 2">
              <template v-for="(id, index) in headerNodes" :key="id">
                <template v-if="index">and</template>
                <RouterLink
                  :to="{ name: 'node', params: { nodeId: id } }"
                  :class="NODE_LINK"
                  :title="headerNodes.length === 1 ? headerPlace.title : `Open ${realmNodes.displayName(id)}`"
                >{{ headerNodes.length === 1 ? headerPlace.name : realmNodes.displayName(id) }}</RouterLink>
              </template>
            </template>
            <DropdownMenu v-else>
              <DropdownMenuTrigger as-child>
                <button type="button" :class="NODE_LINK">{{ headerNodes.length }}&nbsp;nodes <ChevronDown class="h-3 w-3" aria-hidden="true" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-56">
                <DropdownMenuLabel>Stored on {{ headerNodes.length }}&nbsp;nodes</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem v-for="id in headerNodes" :key="id" as-child>
                  <RouterLink :to="{ name: 'node', params: { nodeId: id } }"><Server class="h-3.5 w-3.5" /> {{ realmNodes.displayName(id) }}</RouterLink>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
          <!-- The open bucket says here how much it holds. -->
          <span ref="factsHost" class="contents" />
        </span>
      </template>
      <template #actions>
        <!-- The open bucket puts its own actions here. -->
        <span ref="actionsHost" class="contents" />
        <RefreshButton v-if="contextReady && !browserOpen" :busy="refreshSpinning" :sr-label="phone ? 'Refresh' : undefined" @click="refreshAll" />
      </template>
    </PageHeader>

    <div class="w-full page-x space-y-6 py-6">
      <DataViewSkeleton v-if="!bootstrapped" />

      <VisitorData v-else-if="!currentUser">
        <template #header>
          <DistributionBanner v-if="storedBucket" :bucket="storedBucket" />
        </template>
      </VisitorData>

      <Notice v-else-if="!s3.connectedEndpoint.value" tone="warning" class="flex items-start gap-3 p-5 text-sm" :icon="false">
        <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          This node does not advertise an S3 endpoint, so the portal cannot connect.
          <template v-if="desktop">Turn the local S3 endpoint on under This computer.</template>
        </p>
      </Notice>

      <section v-else-if="contextError && !contextReady" class="surface p-6">
        <div class="flex items-start gap-3">
          <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div>
            <h2 class="font-display text-base font-semibold text-foreground">
              The session for {{ selectedGroupName }} on {{ requiredNodeName }} could not be opened
            </h2>
            <p class="mt-2 text-sm text-destructive">{{ contextError }}</p>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" :disabled="contextBusy" @click="openSelectedContext">
                <KeyRound class="h-4 w-4" /> Retry
              </Button>
              <span class="text-xs text-muted-foreground">Node</span>
              <NodePicker :model-value="bucketNodeChoice" :recent="recentNodes" @update:model-value="pickNode" />
            </div>
          </div>
        </div>
      </section>

      <!-- Never the create-or-join state while memberships are loading. -->
      <section v-else-if="!groupsLoading && !hasGroups" class="surface p-6">
        <div class="flex items-start gap-3">
          <KeyRound class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div>
            <h2 class="font-display text-base font-semibold text-foreground">Group required</h2>
            <Button variant="outline" size="sm" class="mt-3" as-child>
              <RouterLink :to="{ name: 'groups' }">Create or join group</RouterLink>
            </Button>
          </div>
        </div>
      </section>

      <!-- Opening the session and loading its data share one placeholder. -->
      <DataViewSkeleton v-else-if="(contextBusy || !viewReady) && !viewKept" />

      <section v-else class="grid gap-x-6 gap-y-8" :class="narrow ? '' : 'grid-cols-[300px_minmax(0,1fr)] 2xl:grid-cols-[340px_minmax(0,1fr)]'">
        <Notice v-if="sessionWarning" tone="warning" :class="narrow ? '' : 'col-span-2'">
          {{ sessionWarning }}
        </Notice>
        <Notice v-if="uploadPending && !bucket" :class="narrow ? '' : 'col-span-2'">
          Choose upload destination
        </Notice>
        <Notice v-if="workflowBusy || workflowError" :tone="workflowError ? 'error' : 'info'" :class="narrow ? '' : 'col-span-2'">
          {{ workflowError ?? 'Reading the exact versions of the picked files…' }}
        </Notice>

        <!-- A narrow view without an open bucket shows the list itself instead of the title picker. -->
        <BucketSidebar
          v-if="!narrow || !bucket"
          :manager="manager"
          :wide="!bucket && !narrow"
          :uploads="mayUpload"
          :class="!bucket && !narrow ? 'col-span-2' : ''"
          @sync-computer="openBindDialog"
          @new-bucket="newBucketOpen = true"
          @files="(files: File[]) => (pendingFiles = files)"
        />

        <!-- Files that wait for a bucket say so above the list, where the bucket is picked. -->
        <BucketUpload
          v-if="!bucket && mayUpload && (hasBuckets || pendingFiles.length)"
          :files="pendingFiles.length"
          :class="[narrow ? '' : 'col-span-2', pendingFiles.length ? 'order-first' : '']"
          @files="(files: File[]) => (pendingFiles = files)"
        />
        <DataViewSkeleton v-if="bucket && (contextBusy || !viewReady)" files />
        <EmptyState
          v-else-if="bucket && bucketMissing"
          title="Bucket not found"
          description="Bucket not found on this node"
        >
          <Button variant="outline" as-child>
            <RouterLink :to="{ name: 'buckets', query: selectedGroupId ? { group: selectedGroupId } : {} }">
              <ArrowLeft class="h-4 w-4" /> All buckets
            </RouterLink>
          </Button>
        </EmptyState>
        <ObjectBrowser
          v-else-if="bucket"
          :manager="manager"
          :phone="phone"
          :refreshing="refreshSpinning"
          :set-id="bucketSetId"
          :notebooks="notebooksView"
          :workflows="shown('workflows')"
          :actions-host="actionsHost"
          :facts-host="factsHost"
          :listed="!narrow"
          @add-data="addDataOpen = true"
          @new-folder="openNewFolder"
          @new-notebook="newNotebookOpen = true"
          @sync-to-computer="openBindDialog"
          @public-access="openPublicAccess"
          @run-workflow="runWorkflow"
          @share-link="openShareLink"
          @new-bucket="newBucketOpen = true"
          @refresh="refreshAll"
          @open-hit="openFound"
        >
          <template #header>
            <DistributionBanner v-if="storedBucket" :bucket="storedBucket" />
            <Notice v-if="bucketKindFailure" tone="warning" class="flex flex-wrap items-center justify-between gap-2">
              <span>Whether this bucket holds tables could not be read: {{ bucketKindFailure }}</span>
              <Button variant="outline" size="sm" @click="reloadBucketKind()">Retry</Button>
            </Notice>
            <TableBucketPanel v-if="tableBucket && !notebooksView" :bucket="bucket" :node-id="remoteNodeId" :group-id="activeGroupId" :revision="tablesRevision" />
          </template>
          <UploadPanel :manager="manager" />
        </ObjectBrowser>
      </section>
    </div>

    <Sheet :open="pickerOpen" @update:open="(value: boolean) => (pickerOpen = value)">
      <SheetContent side="bottom" class="max-h-[85dvh] rounded-t-2xl p-0">
        <DialogTitle class="sr-only">Buckets</DialogTitle>
        <DialogDescription class="sr-only">Pick a bucket to open, or create one.</DialogDescription>
        <BucketSidebar sheet :manager="manager" @sync-computer="openBindDialog" @new-bucket="newBucketFromPicker" />
      </SheetContent>
    </Sheet>

    <AddDataDialog
      v-model:open="addDataOpen"
      :tab="addDataTab"
      :link="addDataLink"
      :bucket="bucket"
      :node-id="remoteNodeId"
      :prefix="s3Prefix"
      :group-id="addDataGroup"
      :existing-keys="listedKeys"
      :existing-references="references.entries.value"
      @staged="() => { void loadObjects(); void references.reload() }"
      @sync-created="onSyncChanged"
    />

    <NewNotebookDialog
      v-model:open="newNotebookOpen"
      :bucket="bucket"
      :prefix="s3Prefix"
      :group-id="activeGroupId ?? ''"
      :node-id="remoteNodeId"
    />
    <WorkflowPickerDialog
      :open="workflowOpen"
      :items="workflowItems"
      origin="data"
      :group-id="activeGroupId ?? null"
      @update:open="(open: boolean) => (workflowOpen = open)"
    />

    <BindFolderDialog
      v-if="desktop"
      v-model:open="bindOpen"
      :bucket="bindTarget.bucket"
      :node-id="bindTarget.nodeId"
      :group-id="bindTarget.groupId"
      :new-bucket="bindTarget.newBucket"
      @bound="onSyncChanged"
    />

    <NewBucketDialog
      v-if="desktop"
      v-model:open="newBucketOpen"
      :group-id="selectedGroupId"
      @created="onBucketCreated"
      @link="(target: BindSource) => openBindDialog({ ...target, newBucket: true })"
    />
    <CreateBucketDialog
      v-else
      v-model:open="newBucketOpen"
      :group-id="selectedGroupId"
      :node-id="requiredNodeId"
      @created="onBucketCreated"
    />

    <PublicAccessDialog
      v-model:open="publicOpen"
      :access="publicAccess"
      :node-id="remoteNodeId"
      :targets="publicTargets"
    />

    <ShareLinkDialog v-model:open="shareOpen" :target="shareTarget" :node-id="remoteNodeId" :name="shareName" :writes="shareWrites" />

    <FileDetailsDialog
      :open="Boolean(detailsKey)"
      :tab="detailsTab"
      :bucket="bucket"
      :object-key="detailsObject?.key ?? ''"
      :name="detailsObject?.name ?? ''"
      :folder="detailsKey.endsWith('/')"
      :access="publicAccess"
      :syncs="detailsKey ? syncsForKey(detailsKey) : []"
      :size="detailsObject?.size"
      :last-modified="detailsObject?.lastModified"
      :node-id="remoteNodeId"
      :group-id="activeGroupId"
      :referenced-from="previewReferencedFrom"
      :probe-reference="previewProbeReference"
      :revision="detailsRevision"
      :bucket-kind="bucketKind"
      :distributed="Boolean(bucketSetId)"
      @update:open="(value: boolean) => { if (!value) closeDetails() }"
      @update:tab="setDetailsTab"
      @delete="requestDelete"
      @changed="detailsRevision += 1"
    />

    <!-- Mounted after the details dialog, so a delete asked for inside it opens
         on top and the file stays open behind it. -->
    <DeleteDialog
      :request="deleteRequest"
      :sync-applies="deleteSyncApplies"
      :distributed="Boolean(bucketSetId)"
      @close="closeDelete"
      @completed="onDeleted"
    />

    <Dialog :open="newFolderOpen" @update:open="(v: boolean) => (newFolderOpen = v)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="FolderPlus">New folder</DialogTitle>
          <DialogDescription><span class="flex flex-wrap items-baseline gap-x-3"><span class="break-all font-mono text-xs">{{ bucket }}/{{ s3Prefix }}</span><span>Node: {{ requiredNodeName }}</span></span></DialogDescription>
        </DialogHeader>
        <div class="space-y-1.5">
          <label for="new-folder-name" class="text-xs font-medium text-foreground">Name</label>
          <Input
            id="new-folder-name"
            v-model="newFolderName"
            :invalid="newFolderName.trim() && newFolderProblem ? 'error' : undefined"
            @keyup.enter="createFolder"
          />
          <p v-if="newFolderName.trim() && newFolderProblem" class="text-xs text-destructive">{{ newFolderProblem }}</p>
          <p
            v-else-if="newFolderName.trim() && !s3.canWrite(bucket, `${s3Prefix}${newFolderName.trim()}/`, remoteNodeId)"
            class="text-xs text-muted-foreground"
          >
            Folder creation unavailable in this session
          </p>
          <Notice v-if="newFolderError" tone="error">{{ newFolderError }}</Notice>
        </div>
        <DialogFooter>
          <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
          <Button :disabled="newFolderInvalid || newFolderBusy || !s3.canWrite(bucket, `${s3Prefix}${newFolderName.trim()}/`, remoteNodeId)" @click="createFolder">{{ newFolderBusy ? 'Creating…' : 'Create' }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
