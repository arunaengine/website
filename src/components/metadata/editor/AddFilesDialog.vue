<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Progress from '@/components/ui/Progress.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Select from '@/components/ui/Select.vue'
import ObjectBrowserPanel from '@/components/data/ObjectBrowserPanel.vue'
import UploadTab from '@/components/data/add/UploadTab.vue'
import DatabasesTab from '@/components/data/add/DatabasesTab.vue'
import SubcratePickerDialog from '@/components/metadata/SubcratePickerDialog.vue'
import { useAruna } from '@/composables/useAruna'
import { exactBuckets } from '@/composables/useBucketCount'
import { isHiddenBucket } from '@/lib/workspaces'
import BucketField from '@/components/compute/workflows/BucketField.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3, s3ErrorMessage, type FolderEntry, type ObjectEntry, type S3SessionReference } from '@/composables/useS3'
import { UPLOAD_FINISHING_MESSAGE, useUploadQueue } from '@/composables/useUploadQueue'
import {
  ARUNA_CONTENT_W3ID_PREFIX,
  externalContentReference,
  versionObjectId,
  type ContentIdentityOptions,
} from '@/lib/contentIdentity'
import { dataEntityIdentity, objectLocation } from '@/lib/crate/dataIdentity'
import {
  addFilePart,
  addSubcratePart,
  entityIdFor,
  linkReference,
  type FilePart,
  type ReferenceTarget,
} from '@/lib/crate/references'
import {
  displayName,
  findEntity,
  orderedEntities,
  rootId,
  typeLabel,
  typeName,
  type CrateDraft,
  type DraftEntity,
} from '@/lib/crate/editor'
import { isAbsoluteUri } from '@/lib/profiles/uri'
import { isDataEntity } from '@/lib/dataEntities'
import { ApiError, getStorageLocation, type MetadataDocumentListItem, type StorageLocation } from '@/lib/api'
import { isNodeArn, partId } from '@/lib/linkedPart'
import { formatBytes } from '@/lib/utils'
import { FileJson2, FilePlus } from '@lucide/vue'

// The data entity picker: every source that can become a part, writing into
// the one property that asked for it.
const props = defineProps<{
  open: boolean
  draft: CrateDraft
  target: ReferenceTarget
  groupId?: string
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'update', draft: CrateDraft): void
}>()

const { apiBaseUrl, authToken, nodeInfo, getGroup, getFileOrigin, getFilePartOf, getBucketDistribution, getPartTarget, searchBuckets } = useAruna()
const s3 = useS3()
const queue = useUploadQueue()
const { isLocalNode, isTarget } = useRealmNodes()

const FORMATS: Readonly<Record<string, string>> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  jsonld: 'application/ld+json',
  txt: 'text/plain',
  md: 'text/markdown',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip',
  gz: 'application/gzip',
  parquet: 'application/vnd.apache.parquet',
}

const tab = ref('bucket')
const SOURCES = [
  { value: 'bucket', label: 'From a bucket' },
  { value: 'database', label: 'From a database' },
  { value: 'upload', label: 'Upload to a bucket' },
  { value: 'dataset', label: 'Another dataset' },
  { value: 'crate', label: 'Already in this dataset' },
  { value: 'url', label: 'External URL' },
]
const bucket = ref('')
const prefix = ref('')
// The node of the upload bucket; null is the connected node.
const bucketNode = ref<string | null>(null)
const bucketError = ref('')
// The storage location's bucket when no node holds it for this account.
const missingBucket = ref('')
const uploading = ref<number[]>([])
const linked = ref(new Set<number>())
const datasetsOpen = ref(false)
const query = ref('')
const url = ref('')
const urlName = ref('')
// A database picked in its tab: its bucket, on its own node (null for this node) and group.
const database = ref<{ bucket: string; nodeId: string | null; groupId: string } | null>(null)

const uploads = computed(() => queue.items.value.filter((item) => uploading.value.includes(item.id)))
// Files still on their way into the draft. Closing drops this dialog and them with it, so it asks first.
const working = ref(0)
const busy = computed(() => working.value > 0
  || uploads.value.some((item) => item.state === 'queued' || item.state === 'uploading' || item.pausedForSession))
const leaving = ref(false)
watch(busy, () => (leaving.value = false))
const targetEntity = computed(() => findEntity(props.draft, props.target.entityId))
const targetName = computed(() =>
  (props.target.entityId === rootId(props.draft) ? '' : displayName(targetEntity.value)))
const held = computed(() => new Set((targetEntity.value?.properties[props.target.property] ?? [])
  .filter((value) => value.kind === 'reference')
  .map((value) => value.value)))

// File attachment offers only data types; contextual references use the entity picker.
const listed = computed(() => {
  const text = query.value.trim().toLowerCase()
  const candidates = orderedEntities(props.draft).filter((entity) => {
    if (entity.id === props.target.entityId || entity.id === rootId(props.draft)) return false
    if (!isDataEntity(entity.types)) return false
    if (held.value.has(entity.id)) return false
    if (!text) return true
    return `${displayName(entity)} ${entity.id} ${entity.types.join(' ')}`.toLowerCase().includes(text)
  })
  return candidates
})
// Files added in one step get their origin and datasets looked up, up to this many.
const LOOKUP_LIMIT = 100
const notes = ref<string[]>([])
function note(text: string) {
  if (!notes.value.includes(text)) notes.value = [...notes.value, text]
}
// Other datasets a file is part of are only suggested: naming them could show a private dataset
// to the readers of this one, so the user adds them.
const suggested = ref<Array<{ part: FilePart; partOf: string[] }>>([])
// A copy or sync source names a node, bucket and key. Like a private dataset, it is only suggested.
const sources = ref<Array<{ part: FilePart; ids: string[] }>>([])
const urlInvalid = computed(() => Boolean(url.value.trim()) && !isAbsoluteUri(url.value.trim()))

watch(() => props.open, (open) => {
  if (!open) return
  tab.value = 'bucket'
  prefix.value = ''
  query.value = ''
  url.value = ''
  urlName.value = ''
  uploading.value = []
  linked.value = new Set()
  notes.value = []
  suggested.value = []
  sources.value = []
  database.value = null
  void loadBuckets()
}, { immediate: true })

// The storage location's bucket is looked up by name on the nodes, the connected node first.
async function loadBuckets() {
  bucketError.value = ''
  missingBucket.value = ''
  bucket.value = ''
  bucketNode.value = null
  try {
    const stored = await storageLocation()
    if (!stored) return
    const hits = await exactBuckets(searchBuckets, stored.bucket, { groupId: uploadGroup() ?? undefined, keep: (hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id) })
    const hit = hits.find((entry) => isLocalNode(entry.node_id)) ?? hits[0]
    // Never another bucket: without the storage location the user picks one.
    if (!hit) return void (missingBucket.value = stored.bucket)
    bucket.value = hit.bucket
    bucketNode.value = isLocalNode(hit.node_id) ? null : hit.node_id
    if (!prefix.value) prefix.value = stored.prefix
  } catch (error) {
    bucketError.value = s3ErrorMessage(error)
  }
}

function chooseUpload(choice: { bucket: string; nodeId: string }) {
  bucketNode.value = isLocalNode(choice.nodeId) ? null : choice.nodeId
}

// The dataset's storage location, or the group default for a new dataset; null when unknown.
async function storageLocation(): Promise<StorageLocation | null> {
  try {
    if (props.draft.documentId)
      return await getStorageLocation(props.draft.documentId, { baseUrl: apiBaseUrl.value, token: authToken.value })
    if (props.groupId) return (await getGroup(props.groupId)).dataset_location ?? null
  } catch {
    // Unknown: the first listed bucket is picked.
  }
  return null
}

function formatOf(name: string): string | undefined {
  return FORMATS[name.split('.').pop()?.toLowerCase() ?? '']
}

// What the node needs to answer with a content identity; without it the
// location stays the identity. The version is read once, before.
function identityOptions(versionId: string | null, nodeId: string | null): ContentIdentityOptions {
  return {
    realmId: nodeInfo.value?.node.realm_id ?? null,
    nodeId: nodeId ?? nodeInfo.value?.node.peer_id ?? null,
    apiBaseUrl: apiBaseUrl.value,
    authToken: authToken.value ?? null,
    getVersionId: async () => versionId,
  }
}

// A 404 means the node recorded nothing; any other failure is said, never read as "nothing".
function failed(result: PromiseSettledResult<unknown>): boolean {
  return result.status === 'rejected' && !(result.reason instanceof ApiError && result.reason.status === 404)
}

// What the node lets a dataset say about one version of a file: where it came from. The datasets
// it is part of come back apart, as a suggestion. A version that is not known gets no origin.
async function origins(bucketName: string, key: string, versionId: string | null) {
  const [origin, parts] = await Promise.allSettled([
    versionId ? getFileOrigin(bucketName, { key, version_id: versionId }) : Promise.resolve(null),
    getFilePartOf(bucketName, key),
  ])
  const projection = origin.status === 'fulfilled' ? origin.value?.projection ?? [] : []
  const based = projection.flatMap((item) => (item.property === 'isBasedOn' ? [item.id] : []))
  const basedOn = based.filter((id) => !isNodeArn(id))
  const sourceIds = based.filter(isNodeArn)
  const createdBy = projection.flatMap((item) => (item.property === 'CreateAction' ? [item.run_id] : []))
  const partOf = parts.status === 'fulfilled'
    ? parts.value.datasets.filter((dataset) => dataset.document_id !== props.draft.documentId).map((dataset) => dataset.graph_iri)
    : []
  if (parts.status === 'fulfilled' && (parts.value.more || !parts.value.complete)) {
    note('Some files may be part of more datasets than listed. Open the file in Data to see them all.')
  }
  if (failed(origin) || failed(parts)) note('The origin or the datasets of some files could not be read. They were added without them.')
  const answer = origin.status === 'fulfilled' ? origin.value : null
  const identifiers = (answer?.identifiers ?? []).map(({ name, value, url }) => ({ name, value, url }))
  const found = {
    ...(basedOn.length ? { basedOn } : {}),
    ...(createdBy.length ? { createdBy } : {}),
    ...(identifiers.length ? { identifiers } : {}),
  }
  return { found, partOf, sourceIds, globalId: answer?.global_id ?? null }
}

// The exact version: the global id of a bucket on more nodes, else this node's versioned id.
function exactVersion(bucketName: string, key: string, versionId: string | null, nodeId: string | null, globalId: string | null) {
  if (globalId) return globalId
  const realm = nodeInfo.value?.node.realm_id
  const node = nodeId ?? nodeInfo.value?.node.peer_id
  return versionId && realm && node ? `${ARUNA_CONTENT_W3ID_PREFIX}${versionObjectId(realm, node, bucketName, key, versionId)}` : null
}

// A file of a bucket on another node (`nodeId`) keeps that node in its identity. This node cannot
// read its origin, so it gets none.
async function filePart(bucketName: string, key: string, name: string, size?: number, lookup = true, nodeId: string | null = null, session?: S3SessionReference | null): Promise<FilePart> {
  // One version names both the content and the origin, so both describe the same bytes.
  const versionId = await s3.headObject(bucketName, key, nodeId, undefined, session ?? undefined).then((head) => head.versionId ?? null, () => null)
  const identity = await dataEntityIdentity(bucketName, key, identityOptions(versionId, nodeId), versionId)
  if (lookup && nodeId) note('Files of a bucket on another node were added without their origin and datasets.')
  const looked = lookup && !nodeId ? await origins(bucketName, key, versionId) : null
  const version = exactVersion(bucketName, key, versionId, nodeId, looked?.globalId ?? null)
  const part: FilePart = {
    id: identity.id,
    name,
    contentUrl: identity.contentUrl,
    ...(version ? { version } : {}),
    ...looked?.found,
    ...(formatOf(name) ? { encodingFormat: formatOf(name) } : {}),
    ...(size === undefined ? {} : { contentSize: String(size) }),
  }
  if (looked?.partOf.length) suggested.value = [...suggested.value, { part, partOf: looked.partOf }]
  if (looked?.sourceIds.length) sources.value = [...sources.value, { part, ids: looked.sourceIds }]
  return part
}

function apply(parts: FilePart[]) {
  let next = props.draft
  for (const part of parts) next = addFilePart(next, part, props.target)
  emit('update', next)
}

// The user confirmed: each suggested file names the other datasets it is part of.
function addMemberships() {
  let next = props.draft
  for (const { part, partOf } of suggested.value) {
    const id = entityIdFor(next, part)
    for (const iri of partOf) next = linkReference(next, id, 'isPartOf', iri)
  }
  suggested.value = []
  emit('update', next)
}

// The user confirmed: each file names the source it was copied or synced from.
function addSources() {
  let next = props.draft
  for (const { part, ids } of sources.value) {
    const id = entityIdFor(next, part)
    for (const source of ids) next = linkReference(next, id, 'isBasedOn', source)
  }
  sources.value = []
  emit('update', next)
}

// A folder is a linked part: it is named by its bucket and prefix, and every file under it is part
// of the dataset. A 404 may also mean a set whose record is not here yet, so the node confirms
// that the bucket is ordinary. Without that the folder keeps its location as the name, and says so.
async function folderPart(bucketName: string, folder: FolderEntry, remote: string | null = null): Promise<FilePart> {
  const location = objectLocation(bucketName, folder.prefix)
  const realmId = nodeInfo.value?.node.realm_id
  const nodeId = nodeInfo.value?.node.peer_id
  let id = location
  // A database on another node is an ordinary bucket of that node.
  if (realmId && remote) id = partId({ realmId, nodeId: remote, bucket: bucketName, prefix: folder.prefix, setId: null })
  else if (realmId && nodeId) {
    const where = { realmId, nodeId, bucket: bucketName, prefix: folder.prefix }
    try {
      id = partId({ ...where, setId: (await getBucketDistribution(bucketName)).set_id })
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        const ordinary = partId({ ...where, setId: null })
        const target = await getPartTarget(ordinary).catch(() => null)
        if (target?.held_here) id = ordinary
      }
    }
  }
  if (id === location) note('Some folders keep their location as their name: the node could not say which bucket holds them.')
  return { id, name: folder.name, type: 'Dataset', contentUrl: location }
}

async function addObjects(selection: { bucket: string; objects: ObjectEntry[]; folders: FolderEntry[]; nodeId?: string | null }, nodeId = selection.nodeId ?? null) {
  const parts: FilePart[] = []
  notes.value = []
  for (const [index, object] of selection.objects.entries()) {
    parts.push(await filePart(selection.bucket, object.key, object.name, object.size, index < LOOKUP_LIMIT, nodeId))
  }
  if (selection.objects.length > LOOKUP_LIMIT) {
    note(`The origin and the datasets were looked up for the first ${LOOKUP_LIMIT} files only.`)
  }
  for (const folder of selection.folders) parts.push(await folderPart(selection.bucket, folder, nodeId))
  apply(parts)
}

async function track(work: Promise<void>) {
  working.value++
  try {
    await work
  } finally {
    working.value--
  }
}

function close() {
  if (busy.value) leaving.value = true
  else emit('update:open', false)
}

function chooseDatabase(bucket: string, nodeId: string, groupId: string) {
  database.value = { bucket, nodeId: isLocalNode(nodeId) ? null : nodeId, groupId }
}

function uploadGroup(): string | null {
  return props.groupId ?? s3.activeContext.value?.groupId ?? null
}

async function upload(files: File[]) {
  if (!bucket.value) return
  const name = bucket.value
  const groupId = uploadGroup()
  const nodeId = bucketNode.value
  // The queue uploads through the bucket node's own session, opened here when there is none.
  if (groupId) {
    try {
      await s3.referenceForNode(nodeId, groupId)
    } catch (error) {
      bucketError.value = s3ErrorMessage(error)
      return
    }
  }
  const known = new Set(queue.items.value.map((item) => item.id))
  const target = prefix.value.trim() ? `${prefix.value.trim().replace(/\/+$/, '')}/` : ''
  queue.enqueue(files, {
    bucket: name,
    prefix: target,
    groupId,
    ...(nodeId ? { nodeId } : {}),
  })
  uploading.value = [
    ...uploading.value,
    ...queue.items.value.filter((item) => !known.has(item.id)).map((item) => item.id),
  ]
}

// An upload becomes a part only once the object exists on the node.
watch(uploads, (items) => void track(linkUploads(items)), { deep: true })

async function linkUploads(items: Array<{ id: number; bucket: string; key: string; name: string; size: number; state: string; nodeId?: string | null; session?: S3SessionReference | null }>) {
  const ready = items.filter((item) => item.state === 'done' && !linked.value.has(item.id))
  if (!ready.length) return
  const parts: FilePart[] = []
  for (const item of ready) {
    linked.value.add(item.id)
    // Asked with the session of the upload: the page can be browsing another group's buckets.
    parts.push(await filePart(item.bucket, item.key, item.name, item.size, true, item.nodeId ?? null, item.session))
  }
  apply(parts)
}

function addDatasets(items: MetadataDocumentListItem[]) {
  let next = props.draft
  for (const item of items) {
    if (!item.graph_iri) continue
    next = addSubcratePart(next, {
      iri: item.graph_iri,
      name: item.document_path,
      identifier: item.document_id,
      subjectOf: `${apiBaseUrl.value.replace(/\/+$/, '')}/metadata/${encodeURIComponent(item.document_id)}/rocrate`,
    }, props.target)
  }
  datasetsOpen.value = false
  emit('update', next)
}

function linkExisting(entity: DraftEntity) {
  if (!isDataEntity(findEntity(props.draft, entity.id)?.types ?? [])) return
  emit('update', linkReference(props.draft, props.target.entityId, props.target.property, entity.id))
}

function addUrl() {
  const value = url.value.trim()
  if (!value || urlInvalid.value) return
  const reference = externalContentReference(value)
  const name = urlName.value.trim() || value
  url.value = ''
  urlName.value = ''
  apply([{ id: reference.id, name }])
}
</script>

<template>
  <Dialog :open="open" @update:open="close">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="FilePlus">Add files</DialogTitle>
        <DialogDescription>
          Added to {{ targetName ? targetName : 'this dataset' }}
        </DialogDescription>
      </DialogHeader>

      <Notice v-for="text in notes" :key="text" tone="info">{{ text }}</Notice>
      <Notice v-if="suggested.length" tone="info" title="Also part of other datasets">
        {{ suggested.length }} added {{ suggested.length === 1 ? 'file is' : 'files are' }} part of other datasets.
        Name them here only if the readers of this dataset may see them.
        <Button size="sm" variant="outline" class="mt-2" @click="addMemberships">Name the other datasets</Button>
      </Notice>
      <Notice v-if="sources.length" tone="info" title="Copied from other files">
        {{ sources.length }} added {{ sources.length === 1 ? 'file was' : 'files were' }} copied from files in other buckets.
        Name the sources here only if the readers of this dataset may see where those files are stored.
        <Button size="sm" variant="outline" class="mt-2" @click="addSources">Name the sources</Button>
      </Notice>
      <Spinner v-if="busy" label="Adding files…" show-label />
      <label class="block text-xs font-medium text-foreground sm:w-64">
        Source
        <Select v-model="tab" :options="SOURCES" class="mt-1" aria-label="Source" />
      </label>

      <div v-if="tab === 'bucket'" class="space-y-2">
        <ObjectBrowserPanel selectable all-nodes @add="(selection) => track(addObjects(selection))" />
        <p class="text-xs text-muted-foreground">A folder is added as one part with everything in it.</p>
      </div>

      <div v-else-if="tab === 'database'" class="space-y-3">
        <template v-if="database">
          <div class="flex items-center gap-2 text-xs">
            <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ database.bucket }}</span>
            <Button variant="ghost" size="sm" @click="database = null">Choose another database</Button>
          </div>
          <ObjectBrowserPanel
            :key="`${database.nodeId ?? 'local'}/${database.groupId}/${database.bucket}`"
            selectable
            :bucket="database.bucket"
            :node-id="database.nodeId"
            :group-id="database.groupId"
            @add="(selection: { bucket: string; objects: ObjectEntry[]; folders: FolderEntry[] }) => track(addObjects(selection, database?.nodeId ?? null))"
          />
        </template>
        <DatabasesTab v-else bucket="" @choose="chooseDatabase" />
      </div>

      <div v-else-if="tab === 'upload'" class="space-y-3">
        <Notice v-if="bucketError" tone="warning">{{ bucketError }}</Notice>
        <div class="grid gap-3 sm:grid-cols-2">
          <BucketField v-model="bucket" label="Upload bucket" :node-id="bucketNode" :group-id="uploadGroup() ?? undefined" @choose="chooseUpload" />
          <div>
            <label class="text-xs font-medium text-foreground">Folder</label>
            <Input v-model="prefix" class="mt-1" aria-label="Upload folder" placeholder="raw/reads" />
          </div>
        </div>
        <Notice v-if="missingBucket">
          The storage location bucket {{ missingBucket }} is not on any node you may read. Choose a bucket to upload to.
        </Notice>
        <UploadTab v-if="bucket" @add="(files) => track(upload(files))" @collecting="track" />
        <p v-else-if="!missingBucket" class="text-xs text-muted-foreground">Choose a bucket to upload to.</p>
        <ul v-if="uploads.length" class="divide-y divide-border-subtle rounded-md border border-border">
          <li v-for="item in uploads" :key="item.id" class="space-y-1 px-3 py-2">
            <div class="flex items-center gap-2 text-xs">
              <span class="min-w-0 flex-1 truncate text-foreground">{{ item.name }}</span>
              <span class="text-muted-foreground">{{ formatBytes(item.size) }}</span>
              <span class="text-muted-foreground">{{ item.state }}</span>
            </div>
            <Progress v-if="item.state === 'uploading'" :value="item.progress" />
            <Spinner
              v-if="item.state === 'uploading' && item.finishing"
              :label="UPLOAD_FINISHING_MESSAGE"
              show-label
              class="text-xs"
            />
            <p v-if="item.error" class="text-xs text-destructive">{{ item.error }}</p>
          </li>
        </ul>
      </div>

      <div v-else-if="tab === 'dataset'" class="space-y-3">
        <p class="text-xs text-muted-foreground">
          A linked dataset is referenced as its own RO-Crate, not copied into this one.
        </p>
        <Button variant="outline" size="sm" @click="datasetsOpen = true">
          <FileJson2 class="h-3.5 w-3.5" /> Choose a dataset
        </Button>
      </div>

      <div v-else-if="tab === 'crate'" class="space-y-2">
        <Input v-model="query" aria-label="Search this dataset" placeholder="Search this dataset" />
        <ul v-if="listed.length" class="max-h-64 divide-y divide-border-subtle overflow-y-auto rounded-md border border-border">
          <li v-for="entity in listed" :key="entity.id">
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted/40"
              @click="linkExisting(entity)"
            >
              <span class="min-w-0 flex-1 truncate font-medium text-foreground">{{ displayName(entity) }}</span>
              <span class="shrink-0 text-muted-foreground" :title="entity.types.map(typeLabel).join(', ')">{{ entity.types.map(typeName).join(', ') }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="px-1 py-2 text-xs text-muted-foreground">
          No other eligible items
        </p>
      </div>

      <div v-else class="space-y-3">
        <p class="text-xs text-muted-foreground">
          A file that lives outside this node stays where it is; only its address is recorded.
        </p>
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="text-xs font-medium text-foreground">Address</label>
            <Input
              v-model="url"
              class="mt-1"
              aria-label="External URL"
              placeholder="https://example.org/reads.fastq.gz"
              :invalid="urlInvalid ? 'error' : undefined"
              @keydown.enter="addUrl"
            />
          </div>
          <div>
            <label class="text-xs font-medium text-foreground">Name</label>
            <Input v-model="urlName" class="mt-1" aria-label="External file name" placeholder="Optional" />
          </div>
        </div>
        <p v-if="urlInvalid" class="text-xs text-destructive">That is not an absolute URL.</p>
        <Button size="sm" :disabled="!url.trim() || urlInvalid" @click="addUrl">Add file</Button>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="close">Done</Button>
      </DialogFooter>

      <ConfirmDialog
        v-model:open="leaving"
        title="Files are still being added"
        description="Files not added yet will be missing here."
        confirm-label="Close anyway"
        @confirm="emit('update:open', false)"
      />

      <SubcratePickerDialog
        v-model:open="datasetsOpen"
        :excluded-iris="[...held]"
        @select="addDatasets"
      />
    </DialogContent>
  </Dialog>
</template>
