<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Dialog from '@/components/ui/Dialog.vue'
import Notice from '@/components/ui/Notice.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import Switch from '@/components/ui/Switch.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import ObjectBrowserPanel from '@/components/data/ObjectBrowserPanel.vue'
import CreateCredentialDialog from '@/components/data/CreateCredentialDialog.vue'
import DatabasesTab from '@/components/data/add/DatabasesTab.vue'
import BucketSearchBox from '@/components/data/BucketSearchBox.vue'
import RemoteObjectPicker, { type RemotePick } from '@/components/compute/RemoteObjectPicker.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import { useS3, type FolderEntry, type ObjectEntry } from '@/composables/useS3'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { errorMessage } from '@/lib/utils'
import { ApiError, type BucketSearchHit } from '@/lib/api'
import { fromStatus, keyHolder } from '@/lib/distribution'
import {
  listedVersions,
  normalizeContainerDir,
  pickedEntries,
  validContainerDir,
  type TesDataRefEntry,
} from '@/lib/tes'
import { Database, KeyRound, LogIn, Plus, ShieldAlert } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    mode: 'input'
    /** Default container directory the picks mount under. */
    mountDefault?: string
    /** Where the caller puts the picks itself; hides the mount directory. */
    destination?: string
    /** Shown as a toggle when set: copy the picks instead of linking them. */
    copy?: boolean
  }>(),
  { mountDefault: '/inputs/', destination: undefined, copy: undefined },
)
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'update:copy', value: boolean): void
  (e: 'add', entry: TesDataRefEntry): void
}>()

const s3 = useS3()
const { currentUser, myGroups, getBucketDistribution, listBucketObjects, nodeInfo, searchBuckets, sessionEpoch } = useAruna()
const { isLocalNode, isTarget, localNodeId } = useRealmNodes()
const credentialDialogOpen = ref(false)

// Inputs come from a bucket of this group on this node, a database, or any other bucket the user
// may read, also of other groups and nodes. Those are listed by their own node and pinned.
type Source = 'buckets' | 'databases' | 'other'
const SOURCES = [
  { value: 'buckets', label: 'My buckets' },
  { value: 'databases', label: 'Databases' },
  { value: 'other', label: 'Other buckets' },
]
const source = ref<Source>('buckets')
const database = ref<{ bucket: string; nodeId: string } | null>(null)

function chooseDatabase(bucket: string, nodeId: string) {
  pendingSelection.value = null
  database.value = { bucket, nodeId }
}

const chooseBucket = (hit: BucketSearchHit) => chooseDatabase(hit.bucket, hit.node_id)

// The own groups' buckets on other nodes are searched there; this node's are browsed above them.
// False once one whole page shows this node holds none of my buckets: the picker then opens on the others.
const localHeld = ref<boolean | null>(null)
let probeRun = 0
async function probeLocal() {
  const run = ++probeRun
  const epoch = sessionEpoch.value
  localHeld.value = null
  const groups = new Set(myGroups.value.map((group) => group.id))
  const page = await searchBuckets('', { limit: 50 }).catch(() => null)
  if (run !== probeRun || epoch !== sessionEpoch.value || !page || page.next_cursor || page.nodes_failed) return
  localHeld.value = page.hits.some((hit) => groups.has(hit.group_id) && isTarget(hit.node_id) && isLocalNode(hit.node_id))
}
const remoteMine = (hit: BucketSearchHit) => myGroups.value.some((group) => group.id === hit.group_id) && !isLocalNode(hit.node_id)
watch(sessionEpoch, () => {
  probeRun++
  localHeld.value = null
  if (props.open && currentUser.value) void probeLocal()
})

function showSource(next: Source) {
  source.value = next
  database.value = null
  pendingSelection.value = null
}

const folderBusy = ref(false)
const folderError = ref<string | null>(null)

// "Mount under": the container directory every pick is staged below. Folders
// keep their name as a subdirectory of it.
const mountDir = ref(props.mountDefault)
const mountDirValid = computed(() => Boolean(props.destination) || validContainerDir(mountDir.value))
const mountDirNormalized = computed(() => props.destination ?? normalizeContainerDir(mountDir.value))

/** `nodeId` is the node the browser listed; null is the connected node. */
type Selection = { bucket: string; objects: ObjectEntry[]; folders: FolderEntry[]; nodeId?: string | null }
const pendingSelection = ref<Selection | null>(null)

// Directly selected objects that also sit under a selected folder ride along
// with the folder entry instead of doubling up.
function coveredByFolder(key: string, folders: FolderEntry[]): boolean {
  return folders.some((folder) => key.startsWith(folder.prefix))
}

const PREVIEW_LIMIT = 6
// Live preview of the container paths the current selection resolves to.
const previewPaths = computed<string[]>(() => {
  const selection = pendingSelection.value
  if (!selection || !mountDirValid.value) return []
  const mount = mountDirNormalized.value
  const lines: string[] = []
  for (const folder of selection.folders) lines.push(`${mount}${folder.name}/ (all files below)`)
  for (const object of selection.objects) {
    if (!coveredByFolder(object.key, selection.folders)) lines.push(`${mount}${object.name}`)
  }
  return lines
})

async function addSelection(selection: Selection) {
  if (!selection.bucket || folderBusy.value) return
  if (!mountDirValid.value) {
    folderError.value = 'Enter a valid absolute mount directory first, for example /work/in/.'
    return
  }
  folderBusy.value = true
  folderError.value = null
  try {
    const mount = mountDirNormalized.value
    // The run reads each pick on this node, though another node has a bucket of the same name.
    const nodeId = selection.nodeId ?? localNodeId.value ?? undefined
    const entries: TesDataRefEntry[] = []
    for (const object of selection.objects) {
      if (coveredByFolder(object.key, selection.folders)) continue
      entries.push({
        kind: 'file',
        url: `s3://${selection.bucket}/${object.key}`,
        path: `${mount}${object.name}`,
        name: object.name,
        nodeId,
      })
    }
    // A folder is one DIRECTORY input; the node pins every file below it when it accepts the run.
    for (const folder of selection.folders) {
      entries.push({ kind: 'folder', bucket: selection.bucket, prefix: folder.prefix, name: folder.name, basePath: `${mount}${folder.name}/`, files: [], directory: true, nodeId })
    }
    if (!entries.length) {
      folderError.value = 'The selection contains no files.'
      return
    }
    for (const entry of entries) emit('add', entry)
    emit('update:open', false)
  } catch (err) {
    folderError.value = errorMessage(err)
  } finally {
    folderBusy.value = false
  }
}

// Every file below a folder of another node, with its version, read page by page.
async function folderFiles(bucket: string, nodeId: string | null, prefix: string) {
  const listed = await listedVersions((cursor) => listBucketObjects(bucket, { prefix, cursor, limit: 1000 }, nodeId))
  // A copy that lags may miss recent files, so the folder is not taken as complete.
  if (listed.stale) throw new Error(`Part of ${bucket}/${prefix} is listed from a copy that may miss recent files. Try again later, or pick its files.`)
  return listed.files
}

// Each remote pick has its number; closing or reopening the picker or a newer pick ends an older one.
let pickRun = 0
async function addRemote(pick: RemotePick) {
  const place = database.value
  const realmId = nodeInfo.value?.node.realm_id
  if (!place || !realmId || folderBusy.value) return
  if (!mountDirValid.value) {
    folderError.value = 'Enter a valid absolute mount directory first, for example /work/in/.'
    return
  }
  const run = ++pickRun
  const epoch = sessionEpoch.value
  const mount = mountDirNormalized.value
  const current = () => run === pickRun && props.open && epoch === sessionEpoch.value && database.value === place && mount === mountDirNormalized.value
  folderBusy.value = true
  folderError.value = null
  try {
    // Each key of a distributed bucket is pinned on the node that holds its range.
    const node = isLocalNode(place.nodeId) ? null : place.nodeId
    const status = await getBucketDistribution(place.bucket, undefined, node).catch((cause) => {
      if (cause instanceof ApiError && cause.status === 404) return null
      throw cause
    })
    if (!current()) return
    const view = status && fromStatus(status)
    const holder = view ? (key: string) => keyHolder(view, key) ?? place.nodeId : undefined
    const local = !node && !view
    const folders = local
      ? pick.folders
      : await Promise.all(pick.folders.map(async (folder) => ({ ...folder, files: await folderFiles(place.bucket, node, folder.prefix) })))
    if (!current()) return
    const entries = pickedEntries({ realmId, nodeId: place.nodeId, bucket: place.bucket, local, holder }, pick.files, folders, mount)
    if (!entries.length) {
      folderError.value = 'The selection contains no files.'
      return
    }
    for (const entry of entries) emit('add', entry)
    emit('update:open', false)
  } catch (err) {
    if (current()) folderError.value = errorMessage(err)
  } finally {
    if (run === pickRun) folderBusy.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    pickRun++
    if (!open) return
    folderBusy.value = false
    folderError.value = null
    mountDir.value = props.mountDefault
    pendingSelection.value = null
    showSource('buckets')
    if (currentUser.value) void probeLocal()
  },
  { immediate: true },
)
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent data-tutorial="input-picker" class="max-w-xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <Database class="h-4 w-4 text-primary" /> Add input reference
        </DialogTitle>
        <DialogDescription>
          Select files and folders. A folder includes all files below it. Files from databases and other buckets keep their exact version.
        </DialogDescription>
      </DialogHeader>

      <div v-if="!destination" data-tutorial="input-mount" class="max-w-sm">
        <label class="text-xs font-medium text-foreground">Mount under</label>
        <Input
          v-model="mountDir"
          class="mt-1 h-8 font-mono text-xs"
          placeholder="/work/in/"
          aria-label="Container mount directory"
          :invalid="!mountDirValid ? 'error' : undefined"
        />
        <p v-if="!mountDirValid" class="mt-1 text-xs text-destructive">
          Use an absolute directory path such as /work/in/.
        </p>
        <p v-else class="mt-1 text-xs text-muted-foreground">
          Selected files are staged below this container directory; folders keep their name as a subdirectory.
        </p>
      </div>
      <OptionToggle :model-value="source" :options="SOURCES" aria-label="Inputs from" @update:model-value="(value: string) => showSource(value as Source)" />
      <!-- Only the own buckets are browsed through an S3 session; the others use the REST listing. -->
      <template v-if="database">
        <div class="flex items-center gap-2 text-xs">
          <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ database.bucket }}</span>
          <Button variant="ghost" size="sm" @click="showSource(source)">Choose another bucket</Button>
        </div>
        <RemoteObjectPicker :bucket="database.bucket" :node-id="database.nodeId" :busy="folderBusy" @add="addRemote" />
      </template>
      <template v-else-if="source === 'buckets'">
        <template v-if="localHeld === false" />
        <Notice v-else-if="!s3.endpoint.value" tone="warning" class="flex items-start gap-2" :icon="false">
          <ShieldAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>This node does not advertise an S3 endpoint, so its data cannot be browsed or referenced here.</span>
        </Notice>
        <!-- The browser opens the session of its node and group itself, once it lists. -->
        <div v-else-if="!s3.hasActiveKey.value && !currentUser" class="space-y-2 rounded-md border border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
          <p class="flex items-center gap-2 font-medium text-foreground"><KeyRound class="h-3.5 w-3.5" /> S3 credentials are required to browse node data.</p>
          <Button v-if="currentUser" variant="outline" size="sm" @click="credentialDialogOpen = true">
            <Plus class="size-3.5" /> Create credentials
          </Button>
          <p v-else class="flex items-center gap-2"><LogIn class="h-3.5 w-3.5" /> Sign in first to create credentials.</p>
        </div>
        <ObjectBrowserPanel v-else selectable @add="addSelection" @selection-change="pendingSelection = $event" />
        <div v-if="currentUser" class="space-y-1">
          <p class="text-xs font-medium text-foreground">{{ localHeld === false ? 'Your buckets' : 'On other nodes' }}</p>
          <BucketChooser :keep="remoteMine" @choose="(found) => chooseDatabase(found.bucket, found.nodeId)" />
        </div>
      </template>
      <DatabasesTab v-else-if="source === 'databases'" bucket="" @choose="chooseDatabase" />
      <BucketSearchBox v-else mode="picker" placeholder="Find a bucket you may read…" @select="chooseBucket" />
      <div v-if="previewPaths.length" class="rounded-md border border-border bg-muted/20 px-3 py-2">
        <p class="text-xs font-medium text-foreground">Will be staged as</p>
        <ul class="mt-1 space-y-0.5 font-mono text-xs text-muted-foreground">
          <li v-for="line in previewPaths.slice(0, PREVIEW_LIMIT)" :key="line" class="truncate" :title="line">{{ line }}</li>
          <li v-if="previewPaths.length > PREVIEW_LIMIT" class="font-sans">and {{ previewPaths.length - PREVIEW_LIMIT }} more</li>
        </ul>
      </div>
      <p v-if="folderBusy" class="mt-2 text-xs text-muted-foreground">Expanding selected folders…</p>
      <p v-if="folderError" class="mt-2 text-xs text-destructive">{{ folderError }}</p>

      <p class="text-xs text-muted-foreground">
        External sources (S3, HTTP, WebDAV, FTP) are referenced into a bucket first: in the
        <RouterLink :to="{ name: 'buckets' }" class="font-medium text-primary hover:underline">Data view</RouterLink>,
        open a bucket, choose Upload, then Add from…, and use From connector with the Reference strategy. Then pick the referenced objects here.
      </p>

      <DialogFooter>
        <label v-if="props.copy !== undefined" class="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
          <Switch :checked="props.copy" aria-label="Copy into the workspace" @update:checked="(value: boolean) => emit('update:copy', value)" />
          <span>{{ props.copy ? 'Copies the bytes into the workspace' : 'Links only: reads stream from the source' }}</span>
        </label>
        <DialogClose as-child><Button variant="outline">Close</Button></DialogClose>
      </DialogFooter>

      <CreateCredentialDialog v-model:open="credentialDialogOpen" />
    </DialogContent>
  </Dialog>
</template>
