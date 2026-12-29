<script setup lang="ts">
// One surface for a file: the details, the version history, and the rules and
// copies of the chosen version, plus a preview mode that fills the same frame.
// A folder shows the same general details; it has no versions, copies or preview.
// The open tab lives in the route (`?object=&tab=`), so a details view is a
// link a person can share or reload; `tab=preview` is that mode.
import { useLockedBucket } from '@/composables/useLockedBucket'
import Notice from '@/components/ui/Notice.vue'
import KeyedReadNotice from '@/components/storage/KeyedReadNotice.vue'
import Badge from '@/components/ui/Badge.vue'
import PageTile from '@/components/ui/PageTile.vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import FileOrigin from '@/components/data/FileOrigin.vue'
import ObjectMetadata from '@/components/data/ObjectMetadata.vue'
import FilePartOf from '@/components/data/FilePartOf.vue'
import LinkedDatasets from '@/components/data/LinkedDatasets.vue'
import ObjectLocationsPanel from '@/components/data/ObjectLocationsPanel.vue'
import ReferencedBy from '@/components/data/ReferencedBy.vue'
import ObjectVersionsPanel from '@/components/data/ObjectVersionsPanel.vue'
import PublicAccessDialog from '@/components/data/PublicAccessDialog.vue'
import ObjectRulesEditor from '@/components/storage/ObjectRulesEditor.vue'
import PolicyColumn from '@/components/storage/PolicyColumn.vue'
import PreviewBody from '@/components/preview/PreviewBody.vue'
import FileInspect from '@/components/tables/FileInspect.vue'
import { endpointForNode, localNodeId, nodeApiBaseReady } from '@/composables/s3/endpoints'
import { useAruna } from '@/composables/useAruna'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useBacklinks } from '@/composables/useBacklinks'
import type { SyncRow } from '@/composables/useBucketSyncs'
import { usePublicAccess, type PublicAccess } from '@/composables/usePublicAccess'
import { useS3, s3ErrorMessage } from '@/composables/useS3'
import { useAssistantObject } from '@/composables/useAssistantObject'
import { ApiError, apiRequest, type OriginResponse } from '@/lib/api'
import { exactFileBacklinkPreflight } from '@/lib/backlinks'
import { fileChecksums, type FileChecksum } from '@/lib/checksums'
import { identifierUrl } from '@/lib/databases'
import { tabularFormat, type BucketKind } from '@/lib/api/tables'
import { versionObjectId, type DrsObjectResponse } from '@/lib/contentIdentity'
import { publicUrl, type PublicTarget } from '@/lib/publicAccess'
import { arnLocationLabel, parseArunaArn } from '@/lib/sync'
import type { DeleteRequest } from '@/lib/deletion/request'
import { featureEnabled } from '@/lib/config'
import { isNotebookKey } from '@/lib/notebook/document'
import { stateVariant } from '@/lib/stateBadge'
import { cn, formatBinary, formatDateTime, relativeTime, urlSegments } from '@/lib/utils'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowLeftRight, CalendarDays, Download, Eye, FileText, FolderOpen, Globe, HardDrive, History as HistoryIcon, ListTree, NotebookPen, Table2, Info, Users } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  tab: string
  bucket: string
  objectKey: string
  name: string
  size?: number
  lastModified?: Date
  nodeId?: string | null
  groupId: string | null
  referencedFrom?: {
    label: string
    connectorId?: string | null
    groupId?: string | null
    originNodeId?: string | null
  } | null
  probeReference?: boolean
  /** Bumped by the view after a deletion so the panels reload. */
  revision?: number
  /** Set where the dialog is not the data browser, so leaving is a choice. */
  browseHref?: string
  /** Set when it opens from the assistant, which floats above the modal layer. */
  raised?: boolean
  /** The exact version to show first, as a run's captured output names one. */
  versionId?: string | null
  /** The key is a folder prefix; only the general details apply. */
  folder?: boolean
  /** The view's shared public access state, so its list badges follow a change here. */
  access?: PublicAccess
  /** The sync relationships that cover this key. */
  syncs?: SyncRow[]
  /** The bucket's kind where the view knows it; null while its node has not named it. */
  bucketKind?: BucketKind | null
  /** The bucket is known to be stored on several nodes. */
  distributed?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'update:tab', value: string): void
  (e: 'delete', request: DeleteRequest): void
  (e: 'changed'): void
}>()

const s3 = useS3()
const { currentUser, apiBaseUrl, authToken, nodeInfo, getFileOrigin } = useAruna()
const { shown } = usePortalFeatures()
const { displayName: nodeName } = useRealmNodes()
const { leave } = useAssistantObject()
const head = ref<{ contentType?: string; versionId?: string; lastModified?: Date; metadata?: Record<string, string> } | null>(null)
const headError = ref<string | null>(null)
const headBusy = ref(false)
// A version chosen in the Versions tab; the Preview and Storage tabs follow it.
const pinnedVersion = ref<string | null>(null)
const pinnedSize = ref<number | undefined>(undefined)
let headSeq = 0

const remote = computed(() => Boolean(props.nodeId))
// The name stands above, so the line below it names the folder that holds the file.
const parentPath = computed(() => `${props.bucket}/${props.objectKey.replace(/[^/]*\/?$/, '')}`)
// The same download as a row of the data browser: through the caller's key when the bucket is locked.
const downloadError = ref<string | null>(null)
const downloadTarget = computed(() => ({ key: props.objectKey, name: props.name || props.objectKey.split('/').pop() || props.objectKey, size: props.size }))
async function plainDownload(object: { key: string; name: string }) {
  downloadError.value = null
  try {
    const url = await s3.downloadUrl(props.bucket, object.key, props.nodeId ?? null, undefined, object.name)
    const link = document.createElement('a')
    link.href = url
    link.download = object.name
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
  } catch (err) {
    downloadError.value = s3ErrorMessage(err)
  }
}
const locked = useLockedBucket(computed(() => (props.open && !props.folder ? props.bucket : '')), computed(() => props.nodeId ?? null), computed(() => props.groupId), plainDownload)
const shownSize = computed(() => pinnedSize.value ?? props.size)
const shownModified = computed(() => (pinnedVersion.value ? head.value?.lastModified : props.lastModified))
const currentVersion = computed(() => pinnedVersion.value ?? head.value?.versionId ?? null)
// Preview is a mode of this dialog, not a tab: it fills the frame under the
// same header, and the tabs are one click away.
const previewMode = computed(() => props.tab === 'preview' && !props.folder)
// A Parquet, Arrow IPC, CSV, TSV or JSON Lines file shows its schema and rows in its own tab.
const tabular = computed(() => !props.folder && tabularFormat(props.objectKey) !== null)
const detailsTab = computed(() => (previewMode.value || (props.tab === 'table' && !tabular.value) ? 'general' : props.tab))
const notebookLink = computed(() => !remote.value && !pinnedVersion.value && props.groupId &&
  isNotebookKey(props.objectKey) && featureEnabled('tes') && shown('notebooks')
  ? { name: 'notebook', params: { bucketId: props.bucket, key: props.objectKey }, query: { group: props.groupId } }
  : null)

async function loadHead() {
  // A deep link opens before the bucket's node is known; that node's answer replaces this one.
  const seq = ++headSeq
  headError.value = null
  headBusy.value = false
  if (!props.objectKey) return
  // A folder may have a marker object that carries metadata, such as a folder row of a list import.
  if (props.folder) {
    const marker = props.objectKey.endsWith('/') ? props.objectKey : `${props.objectKey}/`
    const response = await s3.headObject(props.bucket, marker, props.nodeId ?? null).catch(() => null)
    if (seq === headSeq) head.value = response ? { metadata: response.metadata } : null
    return
  }
  headBusy.value = true
  try {
    const response = await s3.headObject(props.bucket, props.objectKey, props.nodeId ?? null, pinnedVersion.value ?? undefined)
    if (seq !== headSeq) return
    head.value = { contentType: response.contentType, versionId: response.versionId, lastModified: response.lastModified, metadata: response.metadata }
  } catch (err) {
    if (seq !== headSeq) return
    head.value = null
    headError.value = s3ErrorMessage(err)
  } finally {
    if (seq === headSeq) headBusy.value = false
  }
}

// The stored checksums of the shown version, from the node that holds the file.
const checksums = ref<FileChecksum[]>([])
// One checksum is shown; the others open on request.
const allChecksums = ref(false)
const shownChecksums = computed(() => (allChecksums.value ? checksums.value : checksums.value.slice(0, 1)))
let checksumSeq = 0
async function loadChecksums() {
  const seq = ++checksumSeq
  checksums.value = []
  allChecksums.value = false
  const version = currentVersion.value
  const nodeId = props.nodeId ?? localNodeId()
  // A referenced file stays at its source, so the node holds no checksum record for it.
  if (!props.open || props.folder || props.referencedFrom || !version || !nodeId) return
  // A link opened on a fresh load names another node before the realm does.
  const baseUrl = await nodeApiBaseReady(nodeId)
  const realmId = nodeInfo.value?.node.realm_id
  if (seq !== checksumSeq || !baseUrl || !realmId) return
  const lookup = (id: string) =>
    apiRequest<DrsObjectResponse>(`/ga4gh/drs/v1/objects/${encodeURIComponent(id)}`, {}, { baseUrl, token: authToken.value ?? undefined })
  try {
    let object: DrsObjectResponse
    try {
      object = await lookup(versionObjectId(realmId, nodeId, props.bucket, props.objectKey, version))
    } catch (error) {
      // A node ARN of a bucket stored on more nodes answers 409 where this member holds no bytes:
      // the version is then asked for by its global id, which any node resolves.
      if (!(error instanceof ApiError) || error.status !== 409 || props.nodeId) throw error
      const globalId = (await getFileOrigin(props.bucket, { key: props.objectKey, version_id: version })).global_id
      if (!globalId) throw error
      object = await lookup(globalId)
    }
    if (seq === checksumSeq) checksums.value = fileChecksums(object)
  } catch {
    // Checksums are extra details; the dialog stays useful without them.
  }
}
watch(() => [props.open, currentVersion.value], () => void loadChecksums(), { immediate: true })

// Everyone's read access to this key, through the group's "public" role.
const access = props.access ?? usePublicAccess(computed(() => props.groupId))
const fileTarget = computed<PublicTarget>(() => ({
  kind: props.folder ? 'folder' : 'file',
  bucket: props.bucket,
  key: props.objectKey,
}))
// The source of a referenced file links its connector, or the node it came from.
const sourceLink = computed(() => {
  const from = props.referencedFrom
  if (from?.connectorId && from.groupId) return { name: 'group', params: { id: from.groupId }, query: { tab: 'sources', connector: from.connectorId } }
  return from?.originNodeId ? { name: 'status', query: { node: from.originNodeId } } : null
})
const filePublic = computed(() => access.isPublic(props.nodeId ?? null, fileTarget.value))
// Without the group's roles the state is unknown, never group only.
const accessKnown = computed(() => Boolean(access.detail.value))
const publicOpen = ref(false)
const fileUrl = computed(() => {
  const endpoint = filePublic.value ? endpointForNode(props.nodeId ?? null) : null
  return endpoint ? publicUrl(endpoint, fileTarget.value) : null
})

const syncRows = computed(() =>
  (props.syncs ?? []).map(({ relationship, direction }) => {
    const other = direction === 'outgoing' ? relationship.target : relationship.source
    return {
      key: `${relationship.id}:${direction}`,
      direction: direction === 'outgoing' ? 'To' : 'From',
      node: nodeName(parseArunaArn(other)?.nodeId),
      location: arnLocationLabel(other),
      state: relationship.state,
    }
  }),
)
const syncsLink = computed(() => ({
  name: 'bucket-storage',
  params: { bucketId: props.bucket },
  query: {
    tab: 'transfers',
    ...(props.nodeId ? { node: props.nodeId } : {}),
    ...(props.groupId ? { group: props.groupId } : {}),
  },
}))

// The datasets that reference this key, asked of the node that holds the bucket.
const {
  result: referenceResult,
  error: referencesError,
  busy: referencesBusy,
  load: loadReferenceLookup,
  reset: resetReferences,
} = useBacklinks()
const fileReferences = computed(() =>
  referenceResult.value
    ? exactFileBacklinkPreflight(referenceResult.value, props.bucket, props.objectKey)
    : null,
)

let referenceSeq = 0
// The node's address is still being resolved; the earlier file's lookup is already dropped.
const referencesResolving = ref(false)
async function loadReferences() {
  const seq = ++referenceSeq
  resetReferences()
  referencesResolving.value = Boolean(props.nodeId)
  const apiBase = props.nodeId ? await nodeApiBaseReady(props.nodeId) : apiBaseUrl.value
  if (seq !== referenceSeq) return
  referencesResolving.value = false
  if (!currentUser.value || !apiBase || props.folder) {
    resetReferences()
    return
  }
  void loadReferenceLookup(
    { target: { kind: 'bucket_prefix', bucket: props.bucket, prefix: props.objectKey } },
    apiBase,
  )
}

watch(
  () => [props.open, props.bucket, props.objectKey, props.nodeId, props.revision, props.versionId],
  () => {
    if (pinnedVersion.value !== (props.versionId ?? null)) head.value = null
    pinnedVersion.value = props.versionId ?? null
    pinnedSize.value = undefined
    if (props.open) {
      void loadHead()
      void loadReferences()
    } else {
      head.value = null
      referenceSeq++
      referencesResolving.value = false
      resetReferences()
    }
  },
  { immediate: true },
)

// A deep link opens the dialog before the browser holds an S3 session, so the
// first head lookup fails; the session's arrival repeats it.
watch(
  () => [s3.hasActiveKey.value, s3.activeContext?.value] as const,
  ([ready]) => {
    if (ready && props.open && !head.value) void loadHead()
  },
)

// The details of the version shown before are dropped until those of this one are read.
function pinVersion(versionId: string | null, size?: number) {
  pinnedVersion.value = versionId
  pinnedSize.value = size
  head.value = null
  void loadHead()
}

function previewVersion(versionId: string, size?: number) {
  pinVersion(versionId, size)
  emit('update:tab', 'preview')
}

// Leaving for the data browser closes this view and takes the chat along
// where a surface asks for it.
function openBrowser() {
  leave()
  emit('update:open', false)
}

const details = computed(() => props.folder ? [
  { label: 'Bucket', value: props.bucket },
  { label: 'Folder', value: props.objectKey },
  { label: 'Node', value: nodeName(props.nodeId) },
] : [
  { label: 'Size', icon: HardDrive, value: shownSize.value === undefined ? '' : formatBinary(shownSize.value) },
  { label: 'Content type', icon: FileText, value: head.value?.contentType || '' },
  { key: 'modified', label: 'Last modified', icon: CalendarDays, value: shownModified.value ? formatDateTime(shownModified.value) : '' },
])
// The origin answer of the shown version, read by the origin section below the details.
const origin = ref<OriginResponse | null>(null)
watch(() => [props.open, props.bucket, props.objectKey], () => (origin.value = null))
// Identifiers of the file, of its record by the bucket's rules, and of the dataset the bucket is.
type Identifier = { name: string; value: string; url: string | null }
const identifierRows = computed(() => {
  const answer = origin.value
  const entries = (items: { name: string; value: string; url?: string | null }[]): Identifier[] =>
    items.map((item) => ({ name: item.name, value: item.value, url: identifierUrl(item) }))
  const bucket = answer?.bucket_metadata
  return [
    { key: 'file-ids', label: 'Identifiers', entries: entries(answer?.content_id ? [{ name: 'Content id', value: answer.content_id, url: answer.content_id }] : []), dataset: null },
    { key: 'record-ids', label: 'Record', entries: entries(answer?.identifiers ?? []), dataset: null },
    { key: 'dataset-ids', label: 'Dataset', entries: entries(answer?.description?.identifiers ?? []), dataset: bucket?.dataset ?? null },
  ].filter((row) => row.entries.length || row.dataset)
})
// Label above value; a fact the node did not give is left out, never shown as unknown.
const generalItems = computed<Detail[]>(() => [
  ...details.value.filter((detail) => detail.value),
  ...identifierRows.value.map((row) => ({ key: row.key, label: row.label, value: '' })),
  ...(!props.folder && pinnedVersion.value ? [{ key: 'version', label: pinnedVersion.value ? 'Selected version' : 'Current version', value: currentVersion.value ?? '' }] : []),
  ...(props.groupId ? [{ key: 'access', label: 'Access', value: '', icon: accessKnown.value && filePublic.value ? Globe : Users }] : []),
])
</script>

<template>
  <DetailDialog
    :open="props.open"
    :fit="!previewMode"
    :content-class="cn(!previewMode && detailsTab !== 'table' && 'sm:max-w-4xl', props.raised && 'z-[var(--z-assistant-modal)]')"
    @update:open="(value: boolean) => emit('update:open', value)"
  >
    <template #header>
      <div class="flex items-center gap-3">
      <PageTile class="sm:size-10!"><ObjectIcon :name="props.name" :folder="props.folder" class="size-5" /></PageTile>
      <div class="min-w-0">
      <DialogTitle class="truncate" :title="props.name">
        {{ props.name || props.objectKey || 'File' }}
      </DialogTitle>
      <p class="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
        <span class="font-mono text-xs [overflow-wrap:anywhere]"><template v-for="(part, index) in urlSegments(parentPath)" :key="index"><wbr v-if="index" />{{ part }}</template></span><span>Node: {{ nodeName(props.nodeId ?? localNodeId()) }}</span>
      </p>
      </div>
      </div>
    </template>
    <template #actions>
      <Button v-if="props.browseHref" variant="outline" size="sm" as-child>
        <RouterLink :to="props.browseHref" @click="openBrowser"><FolderOpen class="h-4 w-4" /> Open in Data</RouterLink>
      </Button>
      <Button v-if="notebookLink && !previewMode" variant="outline" size="sm" as-child>
        <RouterLink :to="notebookLink" @click="leave"><NotebookPen class="h-4 w-4" /> Open notebook</RouterLink>
      </Button>
      <Button
        v-if="!props.folder"
        variant="outline"
        size="sm"
        @click="emit('update:tab', previewMode ? 'general' : 'preview')"
      >
        <component :is="previewMode ? ListTree : Eye" class="h-4 w-4" />
        {{ previewMode ? 'Details' : 'Preview' }}
      </Button>
      <Button v-if="!props.folder && !pinnedVersion" size="sm" :disabled="Boolean(locked.wait.value)" @click="locked.download(downloadTarget)"><Download class="h-4 w-4" /> Download</Button>
    </template>

    <KeyedReadNotice v-if="locked.wait.value" :wait="locked.wait.value" action="download" class="mb-4" @cancel="locked.cancel()" />
    <Notice v-if="downloadError" tone="error" class="mb-4">{{ downloadError }}</Notice>
    <div v-if="previewMode" class="flex h-full min-h-[60dvh] flex-col gap-3">
      <p v-if="pinnedVersion" class="text-xs text-muted-foreground">
        Showing version <span class="hash break-all">{{ pinnedVersion }}</span>.
        <button type="button" class="underline" @click="pinVersion(null)">Show the current version</button>
      </p>
      <PreviewBody
        class="flex-1"
        :active="props.open"
        :bucket="props.bucket"
        :object-key="props.objectKey"
        :name="props.name"
        :size="shownSize"
        :content-type="head?.contentType"
        :node-id="props.nodeId"
        :version-id="pinnedVersion"
        :referenced-from="props.referencedFrom"
        :probe-reference="props.probeReference"
      >
        <template #actions>
          <Button v-if="notebookLink" variant="outline" size="sm" as-child>
            <RouterLink :to="notebookLink" @click="leave"><NotebookPen class="h-4 w-4" /> Open notebook</RouterLink>
          </Button>
        </template>
      </PreviewBody>
    </div>

    <Tabs
      v-else
      :model-value="detailsTab"
      @update:model-value="(value: string) => emit('update:tab', value)"
    >
      <TabsList v-if="!props.folder" aria-label="File sections" class="max-sm:[&_.tab-icon]:hidden">
        <TabsTrigger value="general" :icon="Info">General</TabsTrigger>
        <TabsTrigger value="versions" :icon="HistoryIcon">Versions</TabsTrigger>
        <TabsTrigger value="storage" :icon="HardDrive">Storage</TabsTrigger>
        <TabsTrigger v-if="tabular" value="table" :icon="Table2">Table</TabsTrigger>
      </TabsList>

      <TabsContent value="general" class="mt-5">
        <div class="surface p-5">
        <DetailList :items="generalItems" class="grid-cols-2 max-sm:[&>:has(button,time)]:col-span-2">
          <template #version>
            <span class="flex min-w-0 items-center gap-1">
              <Spinner v-if="headBusy" label="Loading the file details" />
              <template v-else-if="currentVersion">
                <span class="hash min-w-0 break-all">{{ currentVersion }}</span>
                <CopyButton :value="currentVersion" label="Copy version id" />
                <Badge v-if="pinnedVersion" :variant="stateVariant('older')" size="sm">Pinned</Badge>
              </template>
            </span>
          </template>
          <template v-for="row in identifierRows" :key="row.key" #[row.key]>
            <span class="flex flex-col gap-1">
              <span v-for="item in row.entries" :key="`${item.name}:${item.value}`" class="flex min-w-0 items-center gap-1.5">
                <span class="shrink-0 text-muted-foreground">{{ item.name }}</span>
                <ExternalLink v-if="item.url" :href="item.url" :label="item.value" class="min-w-0 font-mono text-xs">
                  <span class="min-w-0 [overflow-wrap:anywhere]"><template v-for="(part, index) in urlSegments(item.value)" :key="index"><wbr v-if="index" />{{ part }}</template></span>
                </ExternalLink>
                <template v-else>
                  <span class="min-w-0 break-all font-mono text-xs">{{ item.value }}</span>
                  <CopyButton :value="item.value" :label="`Copy the ${item.name}`" />
                </template>
              </span>
              <RouterLink v-if="row.dataset" :to="{ name: 'dataset', params: { id: row.dataset } }" class="text-primary hover:underline">Open the dataset</RouterLink>
            </span>
          </template>
          <template #modified="{ item }"><time class="whitespace-nowrap">{{ item.value }}</time></template>
          <!-- The button stands on the line of its value, so both cards keep the same columns. -->
          <template #access>
            <span class="flex items-center justify-between gap-4">
              <Spinner v-if="!accessKnown && access.loading.value" label="Checking public access" />
              <span v-else>{{ accessKnown ? (filePublic ? 'Public' : 'Group only') : 'Unknown' }}</span>
              <Button variant="outline" size="sm" class="-my-1.5" @click="publicOpen = true"><Users class="h-3.5 w-3.5" /> Manage access</Button>
            </span>
            <span v-if="fileUrl" class="mt-1 flex min-w-0 items-center gap-1">
              <a :href="fileUrl" target="_blank" rel="noopener noreferrer" class="min-w-0 truncate font-mono text-xs text-primary hover:underline" :title="fileUrl">{{ fileUrl }}</a>
              <CopyButton :value="fileUrl" label="Copy the public link" />
            </span>
          </template>
        </DetailList>
        </div>
        <div v-if="syncRows.length" class="mt-4 border-t border-border-subtle pt-3 text-xs">
          <div class="flex items-center gap-2">
            <ArrowLeftRight class="h-4 w-4 text-primary" aria-hidden="true" />
            <span class="font-medium text-foreground">Sync</span>
            <RouterLink :to="syncsLink" class="ml-auto text-primary hover:underline">Manage syncs</RouterLink>
          </div>
          <ul class="mt-2 divide-y divide-border-subtle rounded-md border border-border/60">
            <li v-for="row in syncRows" :key="row.key" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
              <span class="shrink-0 text-muted-foreground">{{ row.direction }}</span>
              <span class="min-w-0 truncate font-mono max-sm:basis-full" :title="row.location">{{ row.location }}</span>
              <span class="shrink-0 text-muted-foreground">on {{ row.node }}</span>
              <Badge :variant="stateVariant(row.state)" size="sm" class="ml-auto shrink-0">{{ row.state }}</Badge>
            </li>
          </ul>
        </div>
        <ObjectMetadata v-if="head?.metadata" class="mt-4" :metadata="head.metadata" />
        <FileOrigin
          v-if="props.open && !props.folder"
          class="mt-4"
          :target="{ bucket: props.bucket, key: props.objectKey, versionId: pinnedVersion, node: props.nodeId ?? null }"
          :modified="shownModified"
          @origin="(value) => (origin = value)"
        >
          <template v-if="checksums.length || currentVersion" #technical>
            <div v-if="currentVersion && !pinnedVersion" class="text-xs">
              <p class="type-label">Current version</p>
              <span class="mt-1 flex min-w-0 items-center gap-1"><span class="hash min-w-0 break-all">{{ currentVersion }}</span><CopyButton :value="currentVersion" label="Copy version id" /></span>
            </div>
          <div v-if="checksums.length" class="text-xs">
            <p class="type-label">Checksums</p>
            <div class="mt-1 space-y-1">
              <div v-for="checksum in shownChecksums" :key="checksum.label" class="flex items-baseline gap-4">
                <span class="w-16 shrink-0 text-muted-foreground">{{ checksum.label }}</span>
                <span class="flex min-w-0 items-center gap-1">
                  <span class="hash min-w-0 break-all">{{ checksum.value }}</span>
                  <CopyButton :value="checksum.value" :label="`Copy the ${checksum.label} checksum`" />
                </span>
              </div>
              <button v-if="checksums.length > 1" type="button" class="text-primary hover:underline" @click="allChecksums = !allChecksums">
                {{ allChecksums ? 'Show fewer' : `Show all ${checksums.length}` }}
              </button>
            </div>
          </div>
          </template>
        </FileOrigin>
        <FilePartOf
          v-if="props.open && !props.folder"
          class="mt-4"
          :target="{ bucket: props.bucket, key: props.objectKey, node: props.nodeId ?? null }"
        />
        <LinkedDatasets
          v-if="props.open && !remote && props.folder"
          class="mt-4"
          quiet-empty
          heading="Linked by datasets"
          :target="{ bucket: props.bucket, key: props.objectKey, folder: true, node: null }"
        />
        <p v-if="props.referencedFrom" class="mt-3 text-xs text-muted-foreground">
          Referenced from
          <RouterLink v-if="sourceLink" :to="sourceLink" class="text-primary hover:underline">{{ props.referencedFrom.label }}</RouterLink>
          <template v-else>{{ props.referencedFrom.label }}</template>.
        </p>
        <p v-if="headError" class="mt-3 text-xs text-muted-foreground">{{ headError }}</p>
        <p v-if="props.folder" class="mt-3 text-xs text-muted-foreground">
          A public folder rule covers every file below it, including files added later.
        </p>
        <ReferencedBy
          v-if="currentUser && !props.folder"
          class="mt-4 border-t border-border-subtle pt-3"
          quiet-empty
          :preflight="fileReferences"
          :busy="referencesBusy || referencesResolving"
          :error="referencesError"
          @retry="loadReferences"
        />
      </TabsContent>

      <TabsContent value="versions" class="surface p-4">
        <ObjectVersionsPanel
          :active="props.open && props.tab === 'versions'"
          :bucket="props.bucket"
          :object-key="props.objectKey"
          :node-id="props.nodeId"
          :revision="props.revision"
          :bucket-kind="props.bucketKind"
          :distributed="props.distributed"
          @delete="(request: DeleteRequest) => emit('delete', request)"
          @preview="previewVersion"
          @changed="emit('changed')"
        />
      </TabsContent>

      <TabsContent v-if="tabular" value="table" class="surface p-4">
        <FileInspect
          :active="props.open && props.tab === 'table'"
          :bucket="props.bucket"
          :object-key="props.objectKey"
          :node-id="props.nodeId"
          :group-id="props.groupId"
          :version-id="currentVersion"
        />
      </TabsContent>

      <TabsContent value="storage">
        <div class="grid gap-4 lg:grid-cols-2">
          <div class="surface space-y-3 p-4">
            <PolicyColumn
              :key="props.revision"
              :bucket="props.bucket"
              :object-key="props.objectKey"
              :node-id="props.nodeId ?? null"
            />
            <ObjectRulesEditor
              v-if="shown('placement')"
              :bucket="props.bucket"
              :object-key="props.objectKey"
              :version-id="currentVersion"
              :group-id="props.groupId"
              :node-id="props.nodeId"
              @saved="emit('changed')"
            />
          </div>
          <ObjectLocationsPanel
            :key="props.revision"
            class="surface p-4"
            :active="props.open && props.tab === 'storage'"
            :bucket="props.bucket"
            :object-key="props.objectKey"
            :version-id="pinnedVersion"
            :node-id="props.nodeId"
            :group-id="props.groupId"
          />
        </div>
      </TabsContent>
    </Tabs>
  </DetailDialog>
  <PublicAccessDialog
    v-if="props.groupId"
    v-model:open="publicOpen"
    :access="access"
    :node-id="props.nodeId ?? null"
    :targets="[fileTarget]"
    :raised="props.raised"
  />
</template>
