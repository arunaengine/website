<script setup lang="ts">
// The group's storage: per storage a table of its buckets and where new buckets go, then Aruna storage.
import Button from '@/components/ui/Button.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Badge from '@/components/ui/Badge.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import BucketJobLabel from '@/components/storage/BucketJobLabel.vue'
import BucketEditDialog from '@/components/groups/BucketEditDialog.vue'
import LinkBucketDialog from '@/components/groups/LinkBucketDialog.vue'
import NewBucketsDialog from '@/components/groups/NewBucketsDialog.vue'
import StorageBackendDialog from '@/components/groups/StorageBackendDialog.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { HardDrive, Plus, RefreshCw } from '@lucide/vue'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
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

type Row = { kind: 'link'; link: BackendImport; entry?: StorageBucket } | { kind: 'bucket'; entry: StorageBucket }

/** The rows of a storage, or of Aruna storage for null: listed buckets, then links not listed. */
function rowsOf(backendId: string | null): Row[] {
  const listed = firstBuckets.value ? [...firstBuckets.value, ...moreBuckets.value] : []
  const shown = new Set(listed.map((entry) => entry.import_id).filter(Boolean))
  const rows: Row[] = []
  for (const entry of listed) {
    if (entry.backend_id !== backendId) continue
    const link = entry.import_id ? links.value.find((candidate) => candidate.import_id === entry.import_id) : undefined
    rows.push(link ? { kind: 'link', link, entry } : { kind: 'bucket', entry })
  }
  if (backendId === null) return rows
  for (const link of links.value) {
    if (link.backend_id === backendId && !shown.has(link.import_id)) rows.push({ kind: 'link', link })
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
function newBucketsRow(backend: GroupBackendResponse): { where: string; names: string } {
  const template = routing.value?.bucket_template
  if (splitsBuckets(backend) && template) return { where: `${template} (one each)`, names: 'same as in Aruna' }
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

function openEdit(link: BackendImport) {
  editing.value = link
  editDialog.value = true
}

async function sync(link: BackendImport) {
  if (syncing.value) return
  const id = link.import_id
  const epoch = sessionEpoch.value
  // A group or session left meanwhile gets neither the result nor the end of this wait.
  const current = () => syncing.value === id && epoch === sessionEpoch.value
  actionError.value = null
  syncing.value = id
  try {
    await runBackendImport(props.groupId, id, client())
  } catch (err) {
    // 409: a sync is already running, which is what was asked for.
    if (current() && !(err instanceof ApiError && err.status === 409)) actionError.value = errorMessage(err)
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
// Columns on a wide screen; on a phone the bucket name stands above where it is stored.
const GRID =
  'max-sm:flex max-sm:flex-wrap sm:grid sm:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1.2fr)_minmax(0,1.4fr)_6rem_6rem] items-center gap-2'
const EDIT = 'h-7 px-2.5'
</script>

<template>
  <section>
    <SectionHeading title="Storage" :icon="HardDrive" info="Where the files of this group's buckets are kept.">
      <template v-if="canAdmin && !hidden" #actions>
        <Button size="sm" :disabled="writesDisabled" :title="offline" @click="openStorage(null)"><Plus class="size-3.5" /> Add storage</Button>
      </template>
    </SectionHeading>

    <EmptyState v-if="hidden" compact :icon="HardDrive" title="Only group admins see the storage" />
    <Skeleton v-else-if="loading && !backends" class="h-24" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <template v-else-if="backends">
      <section
        v-for="backend in backends"
        :key="backend.backend_id"
        class="surface mb-4 overflow-hidden"
        :data-testid="`storage-${backend.backend_id}`"
      >
        <div class="flex items-center gap-3 px-5 py-3">
          <IconTile :icon="HardDrive" size="sm" />
          <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-x-3">
              <span class="text-sm font-medium text-foreground">{{ backend.name }}</span>
              <span class="text-[13px] text-muted-foreground">{{ kindLabel(backend) }}</span>
              <Badge v-if="backend.disabled" state size="sm" variant="warn">Removed</Badge>
            </p>
            <p class="truncate type-secondary">{{ backend.public_config.endpoint ?? storeName(backend) }}</p>
          </div>
          <span class="flex-1" />
          <Button
            v-if="canAdmin"
            variant="outline"
            size="sm"
            :class="EDIT"
            :disabled="writesDisabled"
            :title="offline ?? 'Connection settings'"
            @click="openStorage(backend)"
          >
            Edit
          </Button>
        </div>

        <div class="border-t border-border-subtle px-5 pb-3 pt-1.5 text-[13px]">
          <div
            v-if="rowsOf(backend.backend_id).length || defaultId === backend.backend_id"
            :class="[GRID, 'border-b border-border-subtle py-1 text-xs text-muted-foreground max-sm:hidden']"
          >
            <span>Aruna bucket</span><span /><span>S3 bucket</span><span>Upload names</span><span>Synced</span><span />
          </div>
          <template v-for="row in rowsOf(backend.backend_id)" :key="row.kind === 'link' ? row.link.import_id : row.entry.bucket">
            <div v-if="row.kind === 'bucket'" :class="[GRID, 'border-b border-border-subtle py-2']" data-testid="bucket-row">
              <span class="flex min-w-0 items-center gap-2 max-sm:basis-full">
                <RouterLink :to="{ name: 'bucket', params: { bucketId: row.entry.bucket } }" class="truncate font-mono text-xs text-primary hover:underline">
                  {{ row.entry.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry.job" :job="row.entry.job" />
              </span>
              <span class="text-muted-foreground">→</span>
              <span class="truncate font-mono text-xs" :title="bucketPlace(row.entry)">{{ bucketPlace(row.entry) }}</span>
              <span class="truncate text-muted-foreground max-sm:hidden">Automatic</span>
              <span /><span />
            </div>
            <div
              v-else
              :class="[GRID, 'border-b border-border-subtle py-2']"
              data-testid="bucket-row"
            >
              <span class="flex min-w-0 items-center gap-2 max-sm:basis-full">
                <RouterLink
                  :to="{ name: 'bucket', params: { bucketId: row.link.bucket } }"
                  class="truncate font-mono text-xs text-primary hover:underline"
                >
                  {{ row.link.key_prefix ? `${row.link.bucket}/${row.link.key_prefix}` : row.link.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry?.job" :job="row.entry.job" />
              </span>
              <span class="text-muted-foreground">⇆</span>
              <span class="truncate font-mono text-xs" :title="place(row.link)">{{ place(row.link) }}</span>
              <span class="truncate max-sm:hidden" :class="namingChoice(row.link.write_pattern) === 'plain' ? '' : 'font-mono'">{{ namingChoice(row.link.write_pattern) === 'plain' ? 'As uploaded' : shownPattern(row.link.write_pattern) }}</span>
              <component
                :is="['warn', 'error'].includes(syncStatus(row.link.last_run, row.link.schedule).tone) ? 'button' : 'span'"
                class="truncate text-left"
                :class="{
                  'text-status-ok': syncStatus(row.link.last_run, row.link.schedule).tone === 'ok',
                  'text-status-warn hover:underline ': syncStatus(row.link.last_run, row.link.schedule).tone === 'warn',
                  'text-destructive hover:underline': syncStatus(row.link.last_run, row.link.schedule).tone === 'error',
                  'text-muted-foreground': syncStatus(row.link.last_run, row.link.schedule).tone === 'muted',
                }"
                :title="syncStatus(row.link.last_run, row.link.schedule).title"
                @click="['warn', 'error'].includes(syncStatus(row.link.last_run, row.link.schedule).tone) && showProblems(row.link)"
              >
                <span v-if="syncStatus(row.link.last_run, row.link.schedule).tone === 'ok'" class="sm:hidden">Synced </span>{{ syncStatus(row.link.last_run, row.link.schedule).text }}
              </component>
              <span v-if="canAdmin" class="flex justify-end gap-0.5 max-sm:ml-auto">
                <IconButton
                  label="Sync now"
                  :disabled="writesDisabled || syncing !== null || runActive(row.link.last_run)"
                  :aria-busy="syncing === row.link.import_id"
                  @click="sync(row.link)"
                >
                  <Spinner v-if="syncing === row.link.import_id" label="Starting the sync" class="text-current" />
                  <RefreshCw v-else class="size-3.5" />
                </IconButton>
                <Button variant="outline" size="sm" :class="EDIT" title="Settings and organize" @click="openEdit(row.link)">Edit</Button>
              </span>
              <span v-else />
              <div v-if="problems?.id === row.link.import_id" class="col-span-full py-1 max-sm:basis-full" data-testid="sync-problems">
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
          <div
            v-if="defaultId === backend.backend_id"
            :class="[GRID, 'border-b border-border-subtle py-2']"
            data-testid="new-buckets-row"
          >
            <span class="truncate text-muted-foreground max-sm:basis-full">New buckets</span>
            <span class="text-muted-foreground">→</span>
            <span class="truncate font-mono">{{ newBucketsRow(backend).where }}</span>
            <span class="truncate text-muted-foreground max-sm:hidden">{{ newBucketsRow(backend).names }}</span>
            <span />
            <span class="flex justify-end max-sm:ml-auto">
              <Button v-if="canAdmin" variant="outline" size="sm" :class="EDIT" title="Edit where new buckets are stored" aria-label="Edit where new buckets are stored" @click="newBucketsDialog = true">
                Edit
              </Button>
            </span>
          </div>
          <Button
            v-if="canAdmin && !backend.disabled"
            variant="ghost"
            size="sm"
            class="-ml-3 mt-1 text-muted-foreground"
            :disabled="writesDisabled"
            :title="offline"
            @click="openLink(backend)"
          >
            <Plus class="size-3.5" /> {{ backend.kind === 'fs' ? 'Link a folder' : 'Link S3 bucket' }}
          </Button>
        </div>
      </section>

      <section class="surface mb-4 overflow-hidden" data-testid="aruna-storage">
        <div class="flex items-center gap-3 px-5 py-3">
          <IconTile :icon="HardDrive" size="sm" />
          <p class="flex flex-wrap items-center gap-x-3">
            <span class="text-sm font-medium text-foreground">Aruna storage</span>
            <span class="text-[13px] text-muted-foreground">Built in</span>
            <span v-if="!defaultId" class="text-[13px] text-muted-foreground">Default</span>
          </p>
        </div>
        <div v-if="!defaultId || rowsOf(null).length" class="border-t border-border-subtle px-5 pb-3 pt-1.5 text-[13px]">
          <div :class="[GRID, 'border-b border-border-subtle py-1 text-xs text-muted-foreground max-sm:hidden']">
            <span>Aruna bucket</span><span /><span>Place</span><span>Upload names</span><span /><span />
          </div>
          <div
            v-for="row in rowsOf(null)"
            :key="row.kind === 'bucket' ? row.entry.bucket : row.link.import_id"
            :class="[GRID, 'border-b border-border-subtle py-2']"
            data-testid="bucket-row"
          >
            <template v-if="row.kind === 'bucket'">
              <span class="flex min-w-0 items-center gap-2 max-sm:basis-full">
                <RouterLink :to="{ name: 'bucket', params: { bucketId: row.entry.bucket } }" class="truncate font-mono text-xs text-primary hover:underline">
                  {{ row.entry.bucket }}
                </RouterLink>
                <BucketJobLabel v-if="row.entry.job" :job="row.entry.job" />
              </span>
              <span class="text-muted-foreground">→</span>
              <span class="truncate">On this node</span>
              <span class="truncate text-muted-foreground max-sm:hidden">Automatic</span>
              <span /><span />
            </template>
          </div>
          <div v-if="!defaultId" :class="[GRID, 'py-1.5']" data-testid="new-buckets-row">
            <span class="truncate text-muted-foreground max-sm:basis-full">New buckets</span>
            <span class="text-muted-foreground">→</span>
            <span class="truncate">On this node</span>
            <span class="truncate text-muted-foreground max-sm:hidden">Automatic</span>
            <span />
            <span class="flex justify-end max-sm:ml-auto">
              <Button v-if="canAdmin" variant="outline" size="sm" :class="EDIT" title="Edit where new buckets are stored" aria-label="Edit where new buckets are stored" @click="newBucketsDialog = true">
                Edit
              </Button>
            </span>
          </div>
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
      :place="place(editing)"
      @saved="reread"
    />
  </section>
</template>
