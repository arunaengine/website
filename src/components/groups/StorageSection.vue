<script setup lang="ts">
// The group's storage: per storage a table of its buckets and where new buckets go, then Aruna storage.
import Button from '@/components/ui/Button.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Badge from '@/components/ui/Badge.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ActionMenu from '@/components/plugins/ActionMenu.vue'
import BucketJobLabel from '@/components/storage/BucketJobLabel.vue'
import BucketNamePattern from '@/components/storage/BucketNamePattern.vue'
import BucketEditDialog from '@/components/groups/BucketEditDialog.vue'
import LinkBucketDialog from '@/components/groups/LinkBucketDialog.vue'
import NewBucketsDialog from '@/components/groups/NewBucketsDialog.vue'
import StorageBackendDialog from '@/components/groups/StorageBackendDialog.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowDown, ArrowLeftRight, ArrowRight, HardDrive, Package, Pencil, Plus } from '@lucide/vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import {
  ApiError,
  getLinkStatus,
  listBackendImports,
  listStorageBuckets,
  runBackendImport,
  type BackendImport,
  type GroupBackendResponse,
  type GroupRoutingResponse,
  type StorageBucket,
} from '@/lib/api'
import { limitsText } from '@/lib/bucketLimits'
import { failedFiles, namingChoice, shownPattern, syncStatus } from '@/lib/bucketNaming'
import { storeName } from '@/lib/linkedFolders'
import { backendSchema } from '@/lib/storage'
import { defaultBucket, runActive, splitPath, splitsBuckets } from '@/lib/storageRules'
import { errorMessage, stableJson } from '@/lib/utils'

const props = defineProps<{
  groupId: string
  groupName: string
  canAdmin: boolean
  focusLink?: string | null
  /** The bucket of the dataset location below; its rules decide the storage that line names. */
  datasetBucket?: string | null
  /** The refresh in the page header reads the storages again. */
  revision?: number
}>()
const emit = defineEmits<{
  (e: 'count', count: number): void
  (e: 'backends', backends: GroupBackendResponse[]): void
}>()

const { apiBaseUrl, authToken, sessionEpoch, listGroupBackends, getGroupRouting, getBucketRouting } = useAruna()
const { writesDisabled } = useConnectivity()

const backends = ref<GroupBackendResponse[] | null>(null)
const links = ref<BackendImport[]>([])
const routing = ref<GroupRoutingResponse | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const hidden = ref(false)
const actionError = ref<string | null>(null)
const syncing = ref<string | null>(null)
// The files the last sync of one bucket did not add, shown under its row.
const problems = ref<{ id: string; files: { path: string; reason: string }[] | null } | null>(null)
// Only the newest request may fill the list.
let problemsRun = 0

const storageDialog = ref(false)
const editingStorage = ref<GroupBackendResponse | null>(null)
const newBucketsDialog = ref(false)
const linkDialog = ref(false)
const linkBackend = ref<GroupBackendResponse | null>(null)
const editDialog = ref(false)
const editing = ref<BackendImport | null>(null)
let focused: string | null = null
// The group's buckets with their storage, page by page; null on a node without the listing.
const BUCKET_PAGE = 200
const firstBuckets = ref<StorageBucket[] | null>(null)
const moreBuckets = ref<StorageBucket[]>([])
const bucketsNext = ref<string | null>(null)
const loadingMore = ref(false)
// A load or a context change ends every page request before it.
let pageRun = 0
// Pages shown, so a poll reads as many again and keeps them.
let shownPages = 1
// A read that found a page on its way holds back its data; one more follows the page.
let rereadLater = false

function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}

let pollTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false
function clearPoll() {
  if (pollTimer !== undefined) clearTimeout(pollTimer)
  pollTimer = undefined
}

// Reads again every few seconds while a sync runs or a step runs on any bucket shown.
function follow(imports: BackendImport[]) {
  const listed = [...(firstBuckets.value ?? []), ...moreBuckets.value]
  if (disposed || pollTimer !== undefined) return
  if (listed.some((entry) => entry.job) || imports.some((link) => runActive(link.last_run))) {
    pollTimer = setTimeout(() => void readAll(true), 3_000)
  }
}

// The rules of the dataset bucket as last read, only to notice a change.
let bucketRules: unknown = null
// Only the latest load for the current group and session writes state.
let loadSeq = 0
const load = () => readAll(false)
// Reads again and keeps the pages shown, for a change that adds or removes no bucket.
const reread = () => readAll(true)
async function readAll(poll: boolean) {
  const seq = ++loadSeq
  const epoch = sessionEpoch.value
  const current = () => seq === loadSeq && epoch === sessionEpoch.value
  loading.value = true
  loadError.value = null
  clearPoll()
  try {
    const [list, rules, imports, page, bucketRouting] = await Promise.all([
      listGroupBackends(props.groupId),
      getGroupRouting(props.groupId),
      // A node without linked buckets still shows its storages.
      listBackendImports(props.groupId, client()).catch((err) => {
        if (isUnsupportedEndpoint(err)) return []
        throw err
      }),
      // A node without the listing shows its linked buckets only.
      listStorageBuckets(props.groupId, { limit: BUCKET_PAGE }, client()).catch((err) => {
        if (isUnsupportedEndpoint(err)) return null
        throw err
      }),
      props.datasetBucket ? getBucketRouting(props.datasetBucket).catch(() => null) : null,
    ])
    if (!current()) return
    // A poll reads the pages shown again, one after the other from the first, and keeps them.
    let rest: StorageBucket[] = []
    let next = page?.next ?? null
    let read = 1
    while (poll && page && next && read < shownPages) {
      const more = await listStorageBuckets(props.groupId, { limit: BUCKET_PAGE, after: next }, client())
      if (!current()) return
      rest = [...rest, ...more.buckets]
      next = more.next ?? null
      read++
    }
    // A poll that only moves a step leaves the storages and rules as they were.
    const seen = [list.backends, rules, bucketRouting?.rules ?? null]
    // Key order is no change: the node sends connection settings as an unordered map.
    const changed = stableJson(seen) !== stableJson([backends.value, routing.value, bucketRules])
    bucketRules = seen[2]
    backends.value = list.backends
    routing.value = rules
    links.value = imports
    if (poll && loadingMore.value) rereadLater = true
    else {
      rereadLater = false
      firstBuckets.value = page?.buckets ?? null
      // A refresh starts the listing over, so later pages never mix with a newer first page.
      pageRun++
      loadingMore.value = false
      moreBuckets.value = rest
      bucketsNext.value = next
      shownPages = read
    }
    if (editing.value) editing.value = imports.find((link) => link.import_id === editing.value?.import_id) ?? editing.value
    emit('count', list.backends.length)
    // The dataset location below reads again only after a load or a storage change.
    if (!poll || changed) emit('backends', list.backends)
    follow(imports)
  } catch (err) {
    if (!current()) return
    if (err instanceof ApiError && (err.status === 403 || err.status === 401)) hidden.value = true
    else loadError.value = errorMessage(err)
  } finally {
    if (current()) loading.value = false
  }
}

watch(
  [() => props.groupId, sessionEpoch],
  () => {
    backends.value = null
    links.value = []
    routing.value = null
    hidden.value = false
    actionError.value = null
    syncing.value = null
    editDialog.value = false
    editing.value = null
    focused = null
    firstBuckets.value = null
    moreBuckets.value = []
    bucketsNext.value = null
    shownPages = 1
    rereadLater = false
    pageRun++
    loadingMore.value = false
    problemsRun++
    problems.value = null
    void load()
  },
  { immediate: true },
)
watch(() => props.revision, () => void load())
// Another dataset bucket drops the reads still on their way and takes its rules as the new baseline.
watch(
  () => props.datasetBucket,
  () => {
    bucketRules = null
    void reread()
  },
)
onBeforeUnmount(() => {
  disposed = true
  clearPoll()
})

// A link in the address, such as from a bucket page, opens that bucket's Edit once.
watch([() => props.focusLink, links], ([id]) => {
  if (!id || id === focused) return
  const link = links.value.find((entry) => entry.import_id === id)
  if (!link) return
  focused = id
  openEdit(link)
})

async function moreBucketsPage() {
  const after = bucketsNext.value
  if (!after || loadingMore.value) return
  const run = ++pageRun
  const epoch = sessionEpoch.value
  const current = () => run === pageRun && epoch === sessionEpoch.value
  loadingMore.value = true
  try {
    const page = await listStorageBuckets(props.groupId, { limit: BUCKET_PAGE, after }, client())
    if (!current()) return
    moreBuckets.value = [...moreBuckets.value, ...page.buckets]
    bucketsNext.value = page.next ?? null
    shownPages++
    follow(links.value)
  } catch (err) {
    if (current()) actionError.value = errorMessage(err)
  } finally {
    if (current()) {
      loadingMore.value = false
      if (rereadLater && !disposed) {
        rereadLater = false
        void readAll(true)
      }
    }
  }
}

/** `stores`: every S3 bucket of a bucket linked as a whole. `seen`: the link whose sync the row shows. */
type Row = { kind: 'link'; link: BackendImport; stores: BackendImport[]; seen: BackendImport; entry?: StorageBucket } | { kind: 'bucket'; entry: StorageBucket }

// A sync that runs comes first, then one with a problem, so none of them hides behind another.
const SYNC_RANK = { error: 1, warn: 2, ok: 3, muted: 3 }
const syncRank = (link: BackendImport) => (runActive(link.last_run) ? 0 : SYNC_RANK[syncStatus(link.last_run, link.schedule).tone])
const storesOf = (link: BackendImport) => (link.key_prefix ? [link] : links.value.filter((other) => other.bucket === link.bucket && !other.key_prefix))
function linkRow(link: BackendImport, entry?: StorageBucket): Row {
  const stores = storesOf(link)
  return { kind: 'link', link, stores, seen: stores.reduce((best, other) => (syncRank(other) < syncRank(best) ? other : best), link), entry }
}

/** The rows of a storage, or of Aruna storage for null: listed buckets, then links not listed. */
function rowsOf(backendId: string | null): Row[] {
  const listed = firstBuckets.value ? [...firstBuckets.value, ...moreBuckets.value] : []
  const shown = new Set(listed.map((entry) => entry.import_id).filter(Boolean))
  // The S3 buckets of one bucket are one row.
  const whole = new Set(links.value.filter((link) => shown.has(link.import_id) && !link.key_prefix).map((link) => link.bucket))
  const rows: Row[] = []
  for (const entry of listed) {
    if (entry.backend_id !== backendId) continue
    const link = entry.import_id ? links.value.find((candidate) => candidate.import_id === entry.import_id) : undefined
    rows.push(link ? linkRow(link, entry) : { kind: 'bucket', entry })
  }
  if (backendId === null) return rows
  for (const link of links.value) {
    if (link.backend_id !== backendId || shown.has(link.import_id) || (!link.key_prefix && whole.has(link.bucket))) continue
    if (!link.key_prefix) whole.add(link.bucket)
    rows.push(linkRow(link))
  }
  return rows
}

/** The S3 bucket of a listed bucket that is not linked. */
function bucketPlace(entry: StorageBucket): string {
  if (entry.backend_id === null) return 'on this node'
  // A storage with a fixed bucket or container names it in its connection.
  const backend = backends.value?.find((candidate) => candidate.backend_id === entry.backend_id)
  const fallback = backend ? (entry.shared ? defaultBucket(backend) : null) ?? storeName(backend) : null
  const where = [entry.provider_bucket ?? fallback, entry.folder?.replace(/\/+$/, '')].filter(Boolean).join('/')
  return entry.shared ? `${where} (shared)` : where
}

const defaultId = computed(() => routing.value?.default_target?.backend_id ?? null)

function backendOf(link: BackendImport): GroupBackendResponse | undefined {
  return backends.value?.find((backend) => backend.backend_id === link.backend_id)
}

/** The S3 bucket and folder of a link, such as "lab-raw/runs". */
function place(link: BackendImport): string {
  const backend = backendOf(link)
  if (!backend) return link.backend_prefix || '/'
  const { bucket, folder } = splitPath(backend, link.backend_prefix)
  const path = folder.replace(/\/+$/, '')
  return path ? `${bucket}/${path}` : bucket
}

/** Where new buckets go on a storage, and how their files are named. */
function newBucketsRow(backend: GroupBackendResponse): { where?: string; template?: string; names: string; limit?: string } {
  const template = routing.value?.bucket_template
  if (splitsBuckets(backend) && template) return { template, names: 'same as in Aruna', limit: routing.value?.bucket_limits ? limitsText(routing.value.bucket_limits) : undefined }
  const shared = routing.value?.bucket ?? defaultBucket(backend) ?? backend.name
  return { where: splitsBuckets(backend) ? `${shared} (shared)` : shared, names: 'Automatic' }
}

function kindLabel(backend: GroupBackendResponse): string {
  return backendSchema(backend.kind)?.label ?? backend.kind
}

function openStorage(backend: GroupBackendResponse | null) {
  editingStorage.value = backend
  storageDialog.value = true
}

function openLink(backend: GroupBackendResponse) {
  linkBackend.value = backend
  linkDialog.value = true
}

// The S3 buckets to choose from while one of several is edited; the listing names the one for new files.
const editStores = computed(() => {
  const stores = editing.value ? storesOf(editing.value) : []
  if (stores.length < 2) return undefined
  const listed = [...(firstBuckets.value ?? []), ...moreBuckets.value].find((entry) => entry.bucket === editing.value?.bucket)
  return stores.map((link) => ({ value: link.import_id, label: place(link), open: link.import_id === listed?.import_id }))
})

function openEdit(link: BackendImport) {
  editing.value = link
  editDialog.value = true
}

async function sync({ link, stores }: Extract<Row, { kind: 'link' }>) {
  if (syncing.value) return
  const id = link.import_id
  const epoch = sessionEpoch.value
  // A group or session left meanwhile gets neither the result nor the end of this wait.
  const current = () => syncing.value === id && epoch === sessionEpoch.value
  actionError.value = null
  syncing.value = id
  try {
    const answers = await Promise.allSettled(stores.map((store) => runBackendImport(props.groupId, store.import_id, client())))
    // 409: a sync is already running, which is what was asked for.
    const failed = answers.find((answer) => answer.status === 'rejected' && !(answer.reason instanceof ApiError && answer.reason.status === 409))
    if (current() && failed?.status === 'rejected') actionError.value = errorMessage(failed.reason)
  } finally {
    if (current()) {
      syncing.value = null
      await load()
    }
  }
}

async function showProblems(link: BackendImport) {
  if (problems.value?.id === link.import_id) {
    problemsRun++
    problems.value = null
    return
  }
  const id = link.import_id
  const asked = ++problemsRun
  const epoch = sessionEpoch.value
  problems.value = { id, files: null }
  // A node without the status route still has the errors of the run.
  const conflicts = await getLinkStatus(props.groupId, id, client())
    .then((status) => status.conflicts)
    .catch(() => [])
  if (asked === problemsRun && epoch === sessionEpoch.value) problems.value = { id, files: failedFiles(link.last_run, conflicts) }
}

function onLinked(runError?: string) {
  actionError.value = runError ?? null
  void load()
}

const offline = computed(() => (writesDisabled.value ? OFFLINE_WRITE_HINT : undefined))
// The built-in storage is the disk of the node that answers; it goes by name where that is known.
const { localNodeId, displayName } = useRealmNodes()
const here = computed(() => (localNodeId.value ? displayName(localNodeId.value) : 'This node'))
// The list names the buckets of the node that answers.
const hereName = computed(() => (localNodeId.value ? here.value : 'Not reported'))
// The first line of the node's hint is shown, the rest on demand; it names nodes by id.
function hint(backend: GroupBackendResponse) {
  const [line = '', ...more] = (backend.notice ?? '').replace(/\b[0-9a-f]{64}\b/g, (id) => displayName(id)).split('\n')
  return { line, more: more.join(' ') }
}
// Columns on a wide screen; on a phone a link is three lines: both ends, then its names and its last sync.
const GRID =
  'grid grid-cols-[1rem_minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1.2fr)_minmax(0,1.4fr)_6rem_6rem] items-center gap-x-2 gap-y-1 sm:gap-y-2'
const HEAD = 'border-b border-border-subtle py-1 text-xs text-muted-foreground max-sm:flex max-sm:gap-x-1.5'
const ROW = 'border-b border-border-subtle py-2.5 last:border-b-0 sm:min-h-[45px]'
const END = 'max-sm:col-span-2 min-w-0'
const ARROW = 'size-3.5 text-muted-foreground max-sm:col-start-1 max-sm:rotate-90'
// One gray line on a phone, two columns of the grid on a wide screen.
const NOTES = 'flex flex-wrap gap-x-3 max-sm:col-span-full sm:contents'
const FOOT = 'flex min-h-14 items-center gap-3 border-t border-border-subtle px-5 py-2.5'
</script>

<template>
  <section aria-label="Storage">
    <SectionBar name="storage">
      <template v-if="canAdmin && !hidden" #actions>
        <Button size="sm" :disabled="writesDisabled" :title="offline" @click="openStorage(null)"><Plus class="size-3.5" /> Add storage</Button>
      </template>
    </SectionBar>

    <EmptyState v-if="hidden" :icon="HardDrive" title="Only group admins see the storage" />
    <Skeleton v-else-if="loading && !backends" class="h-24" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <template v-else-if="backends">
      <section
        v-for="backend in backends"
        :key="backend.backend_id"
        class="surface mb-4 overflow-hidden"
        :data-testid="`storage-${backend.backend_id}`"
      >
        <div class="flex items-center gap-3 px-5 py-3 max-sm:flex-wrap">
          <IconTile :icon="HardDrive" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="flex flex-wrap items-center gap-x-3">
              <span class="text-sm font-medium text-foreground">{{ backend.name }}</span>
              <span class="text-[13px] text-muted-foreground">{{ kindLabel(backend) }}</span>
              <Badge v-if="backend.disabled" state size="sm" variant="warn">{{ backend.notice ? 'Switched off' : 'Removed' }}</Badge>
            </p>
            <p class="truncate type-secondary">{{ backend.public_config.endpoint ?? storeName(backend) }}</p>
            <p v-if="backend.notice" class="flex items-center gap-1.5 text-xs" :class="backend.disabled ? 'text-status-warn' : 'text-muted-foreground'" data-testid="storage-hint">
              {{ hint(backend).line }} <InfoHint v-if="hint(backend).more" :label="hint(backend).more" name="More about this" />
            </p>
          </div>
          <div v-if="canAdmin" class="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:pl-11">
            <Button v-if="!backend.disabled" variant="outline" size="sm" :disabled="writesDisabled" :title="offline" @click="openLink(backend)">
              <Plus class="size-3.5" /> {{ backend.kind === 'fs' ? 'Link a folder' : 'Link S3 bucket' }}
            </Button>
            <Button variant="outline" size="sm" :disabled="writesDisabled" :title="offline ?? 'Connection settings'" @click="openStorage(backend)">Edit</Button>
          </div>
        </div>

        <div v-if="rowsOf(backend.backend_id).length" class="border-t border-border-subtle px-5 py-1.5 text-[13px]">
          <div :class="[GRID, HEAD]">
            <span>Aruna bucket</span><span><ArrowDown class="size-3 sm:hidden" aria-hidden="true" /></span><span>{{ backend.kind === 'fs' ? 'Folder' : 'S3 bucket' }}</span><span class="max-sm:hidden">Upload names</span><span class="max-sm:hidden">Synced</span><span class="max-sm:hidden" />
          </div>
          <template v-for="row in rowsOf(backend.backend_id)" :key="row.kind === 'link' ? row.link.import_id : row.entry.bucket">
            <div v-if="row.kind === 'bucket'" :class="[GRID, ROW]" data-testid="bucket-row">
              <span class="flex flex-wrap items-center gap-x-2" :class="END">
                <RouterLink :to="{ name: 'bucket', params: { bucketId: row.entry.bucket } }" class="font-mono text-xs text-primary [overflow-wrap:anywhere] hover:underline">
                  {{ row.entry.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry.job" :job="row.entry.job" />
                <span class="block basis-full type-secondary">Node: {{ hereName }}</span>
              </span>
              <ArrowRight :class="ARROW" aria-label="Stored in" />
              <span class="font-mono text-xs [overflow-wrap:anywhere]" :class="END">{{ bucketPlace(row.entry) }}</span>
              <span :class="NOTES">
                <span class="truncate text-muted-foreground"><span class="sm:hidden">Names: </span>Automatic</span>
                <span class="text-muted-foreground" title="Not linked for syncing">No sync</span>
              </span>
              <span class="max-sm:hidden" />
            </div>
            <div
              v-else
              :class="[GRID, ROW]"
              data-testid="bucket-row"
            >
              <span class="flex flex-wrap items-center gap-x-2" :class="END">
                <RouterLink
                  :to="{ name: 'bucket', params: { bucketId: row.link.bucket } }"
                  class="font-mono text-xs text-primary [overflow-wrap:anywhere] hover:underline"
                >
                  {{ row.link.key_prefix ? `${row.link.bucket}/${row.link.key_prefix}` : row.link.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry?.job" :job="row.entry.job" />
                <span class="block basis-full type-secondary">Node: {{ hereName }}</span>
              </span>
              <ArrowLeftRight :class="ARROW" aria-label="Synced with" />
              <RouterLink v-if="row.stores.length > 1" :to="{ name: 'bucket-storage', params: { bucketId: row.link.bucket }, query: { group: groupId, tab: 'storage' } }" class="text-primary hover:underline" :class="END">{{ row.stores.length }} S3 buckets</RouterLink>
              <span v-else class="font-mono text-xs [overflow-wrap:anywhere]" :class="END">{{ place(row.link) }}</span>
              <span :class="NOTES">
                <span class="truncate" :class="namingChoice(row.link.write_pattern) === 'plain' ? 'text-muted-foreground' : 'font-mono text-xs'"><span class="font-sans text-[13px] text-muted-foreground sm:hidden">Names: </span>{{ namingChoice(row.link.write_pattern) === 'plain' ? 'As uploaded' : shownPattern(row.link.write_pattern) }}</span>
                <component
                  :is="['warn', 'error'].includes(syncStatus(row.seen.last_run, row.seen.schedule).tone) ? 'button' : 'span'"
                  class="truncate text-left"
                  :class="{
                    'text-status-warn hover:underline ': syncStatus(row.seen.last_run, row.seen.schedule).tone === 'warn',
                    'text-destructive hover:underline': syncStatus(row.seen.last_run, row.seen.schedule).tone === 'error',
                    'text-muted-foreground': ['ok', 'muted'].includes(syncStatus(row.seen.last_run, row.seen.schedule).tone),
                  }"
                  :title="syncStatus(row.seen.last_run, row.seen.schedule).title"
                  @click="['warn', 'error'].includes(syncStatus(row.seen.last_run, row.seen.schedule).tone) && showProblems(row.seen)"
                >
                  <span v-if="syncStatus(row.seen.last_run, row.seen.schedule).tone === 'ok'" class="sm:hidden">Synced </span>{{ syncStatus(row.seen.last_run, row.seen.schedule).text }}
                </component>
              </span>
              <span v-if="canAdmin" class="flex justify-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1 max-sm:-my-1.5 max-sm:-mr-2">
                <IconButton
                  label="Sync now"
                  :disabled="writesDisabled || syncing !== null || runActive(row.seen.last_run)"
                  :aria-busy="syncing === row.link.import_id"
                  @click="sync(row)"
                >
                  <Spinner v-if="syncing === row.link.import_id" label="Starting the sync" class="text-current" />
                  <ArrowLeftRight v-else class="size-3.5" />
                </IconButton>
                <ActionMenu :name="row.link.bucket" :groups="[[{ key: 'edit', label: 'Settings and organize', icon: Pencil }]]" @pick="openEdit(row.link)" />
              </span>
              <span v-else class="max-sm:hidden" />
              <div v-if="problems?.id === row.seen.import_id" class="col-span-full py-1" data-testid="sync-problems">
                <p v-if="!problems.files" class="text-muted-foreground">Loading…</p>
                <p v-else-if="!problems.files.length" class="text-muted-foreground">The node lists no files for this sync.</p>
                <ul v-else class="space-y-0.5 text-xs">
                  <li v-for="(file, at) in problems.files.slice(0, 20)" :key="`${at}\n${file.path}`" class="break-all">
                    <span class="font-mono">{{ file.path }}</span>: <span class="text-destructive">{{ file.reason }}</span>
                  </li>
                  <li v-if="problems.files.length > 20" class="text-muted-foreground">and {{ problems.files.length - 20 }} more</li>
                </ul>
              </div>
            </div>
          </template>
        </div>
        <div v-if="defaultId === backend.backend_id" :class="FOOT" data-testid="new-buckets-row">
          <IconTile :icon="Package" size="sm" />
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium text-foreground">New buckets</span>
            <span class="flex flex-wrap gap-x-4 type-secondary"><span v-if="newBucketsRow(backend).template">Own S3 bucket each: <BucketNamePattern class="text-xs" :template="newBucketsRow(backend).template!" :group="groupName" /></span><span v-else class="font-mono text-xs leading-[18px] [overflow-wrap:anywhere]">{{ newBucketsRow(backend).where }}</span><span>Upload names: {{ newBucketsRow(backend).names }}</span><span v-if="newBucketsRow(backend).limit">Another one opens at about {{ newBucketsRow(backend).limit }}</span></span>
          </span>
          <Button v-if="canAdmin" variant="outline" size="sm" title="Change where new buckets are stored" aria-label="Change where new buckets are stored" @click="newBucketsDialog = true">Change</Button>
        </div>
      </section>

      <section class="surface mb-4 overflow-hidden" data-testid="aruna-storage">
        <div class="flex items-center gap-3 px-5 py-3">
          <IconTile :icon="HardDrive" size="sm" />
          <p class="flex flex-wrap items-center gap-x-3">
            <span class="text-sm font-medium text-foreground">Aruna storage</span>
            <span class="text-[13px] text-muted-foreground">Built-in</span>
          </p>
        </div>
        <div v-if="rowsOf(null).length" class="border-t border-border-subtle px-5 py-1.5 text-[13px]">
          <div :class="[GRID, HEAD]">
            <span>Aruna bucket</span><span /><span class="max-sm:hidden">Node</span><span class="max-sm:hidden">Upload names</span><span /><span />
          </div>
          <div
            v-for="row in rowsOf(null)"
            :key="row.kind === 'bucket' ? row.entry.bucket : row.link.import_id"
            :class="[GRID, ROW]"
            data-testid="bucket-row"
          >
            <template v-if="row.kind === 'bucket'">
              <span class="flex flex-wrap items-center gap-x-2" :class="END">
                <RouterLink :to="{ name: 'bucket', params: { bucketId: row.entry.bucket } }" class="font-mono text-xs text-primary [overflow-wrap:anywhere] hover:underline">
                  {{ row.entry.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry.job" :job="row.entry.job" />
              </span>
              <span class="max-sm:hidden" />
              <span class="min-w-0 max-sm:hidden">{{ hereName }}</span>
              <span :class="NOTES">
                <span class="truncate text-muted-foreground"><span class="sm:hidden">Names: </span>Automatic</span>
                <span class="text-muted-foreground sm:hidden">Node: {{ hereName }}</span>
              </span>
              <span class="max-sm:hidden" /><span class="max-sm:hidden" />
            </template>
          </div>
        </div>
        <div v-if="!defaultId" :class="FOOT" data-testid="new-buckets-row">
          <IconTile :icon="Package" size="sm" />
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium text-foreground">New buckets</span><span class="block type-secondary">Stored on {{ here }}</span></span>
          <Button v-if="canAdmin" variant="outline" size="sm" title="Change where new buckets are stored" aria-label="Change where new buckets are stored" @click="newBucketsDialog = true">Change</Button>
        </div>
      </section>
      <Button v-if="bucketsNext" variant="outline" size="sm" class="mt-2" :disabled="loadingMore" @click="moreBucketsPage">
        {{ loadingMore ? 'Loading…' : 'Show more buckets' }}
      </Button>
      <p v-if="actionError" class="mt-2 text-xs text-destructive">{{ actionError }}</p>
    </template>

    <StorageBackendDialog v-model:open="storageDialog" :group-id="groupId" :backend="editingStorage" @saved="load" />
    <NewBucketsDialog
      v-model:open="newBucketsDialog"
      :group-id="groupId"
      :group-name="groupName"
      :backends="backends ?? []"
      :routing="routing"
      :links="links"
      @saved="load"
    />
    <LinkBucketDialog
      v-model:open="linkDialog"
      :group-id="groupId"
      :backend="linkBackend"
      :backends="backends ?? []"
      :links="links"
      :rule="linkBackend && defaultId === linkBackend.backend_id ? routing?.bucket_template : null"
      @saved="onLinked"
    />
    <!-- One instance per bucket, gone when closed, so no job or poll outlives it. -->
    <BucketEditDialog
      v-if="editing && editDialog"
      :key="`${groupId}\n${editing.import_id}`"
      v-model:open="editDialog"
      :group-id="groupId"
      :link="editing"
      :storage="backendOf(editing)?.name ?? 'Storage'"
      :node="hereName"
      :place="place(editing)"
      :stores="editStores"
      @pick="(id: string) => (editing = links.find((link) => link.import_id === id) ?? editing)"
      @saved="reread"
    />
  </section>
</template>
