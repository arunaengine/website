<script setup lang="ts">
// Uploads a .zip or .eln RO-Crate and imports it as a new dataset. The import is
// a durable job, so progress and the report come from the shared job machinery.
import IconTile from '@/components/ui/IconTile.vue'
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import Input from '@/components/ui/Input.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Switch from '@/components/ui/Switch.vue'
import TransferJobStatus from '@/components/metadata/TransferJobStatus.vue'
import TransferReport from '@/components/metadata/TransferReport.vue'
import TransferTarget from '@/components/metadata/TransferTarget.vue'
import type { ApiClientOptions } from '@/lib/api'
import { useAruna } from '@/composables/useAruna'
import { useJobDetail } from '@/composables/useJobs'
import { useNotifications } from '@/composables/useNotifications'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { isTerminalJobState } from '@/lib/jobs'
import { errorMessage, formatBytes } from '@/lib/utils'
import { ARCHIVE_FILE_ACCEPT, archiveMediaType, importJobResult, submitImport, uploadArchive, uploadSpent } from '@/lib/rocrateArchive'
import { FolderOpen, Import, Upload } from '@lucide/vue'

// active: the panel is on screen, so its target pickers may load.
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const uid = useId()
const { apiBaseUrl, authToken, sessionEpoch } = useAruna()
const { bumpDashboard } = useNotifications()
function client() {
  return { baseUrl: apiBaseUrl.value, token: authToken.value }
}
const { nodeById, displayName } = useRealmNodes()
// The import runs on the node holding the target bucket: the archive is uploaded there too.
function targetClient() {
  if (!nodeId.value) return client()
  const baseUrl = nodeById(nodeId.value)?.apiBase
  if (!baseUrl) throw new Error(`${displayName(nodeId.value)} holds the target bucket but names no API address.`)
  return { baseUrl, token: authToken.value }
}

const file = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const dragActive = ref(false)
const groupId = ref('')
const documentPath = ref('')
const bucket = ref('')
const prefix = ref('')
const nodeId = ref<string | null>(null)
const isPublic = ref(false)

// One attempt = one uploaded archive and plan: keeping the key across a retried submit
// replays the first job instead of racing a second one for the same upload.
const attemptKey = ref('')
let attemptPlan = ''
const uploadId = ref<string | null>(null)
const uploadedBytes = ref(0)
const busy = ref<'' | 'uploading' | 'submitting'>('')
const submitError = ref<string | null>(null)
const activeJobId = ref<string | null>(null)
const jobClient = shallowRef<ApiClientOptions | null>(null)

const { job, loadState, loadError, lastPollError, load } = useJobDetail(() => activeJobId.value, {
  client: () => jobClient.value ?? client(),
})

const terminal = computed(() => Boolean(job.value && isTerminalJobState(job.value.state)))
const importResult = computed(() => importJobResult(job.value?.result))
const createdDocumentId = computed(() => importResult.value?.document_id ?? null)
const importDetails = computed<Detail[]>(() => {
  const r = importResult.value
  return r
    ? [
        { label: 'Entries', value: String(r.entries_total) },
        { label: 'Imported', value: String(r.imported) },
        { label: 'Unlisted', value: String(r.unlisted) },
        { label: 'Failed', value: String(r.failed) },
      ]
    : []
})

watch(terminal, (settled) => {
  // An import creates a document the notification stream only reports to
  // watchers, so tell the dashboard itself that its data moved.
  if (settled && createdDocumentId.value) bumpDashboard()
})

// A path the user typed stays; an automatic one follows the chosen file.
let autoPath = ''
function pickFile(next: File | null) {
  if (busy.value) return
  submitError.value = null
  if (!next) return
  if (!archiveMediaType(next.name)) {
    submitError.value = 'Use .zip or .eln'
    return
  }
  file.value = next
  // A different archive is a different attempt: drop the claimed upload and key.
  uploadId.value = null
  attemptKey.value = ''
  if (documentPath.value && documentPath.value !== autoPath) return
  autoPath = `datasets/${next.name.replace(/\.(zip|eln)$/i, '')}`
  documentPath.value = autoPath
}

// An upload sits on the node it went to; another target node needs the archive again.
watch(nodeId, () => {
  if (activeJobId.value) return
  uploadId.value = null
  attemptKey.value = ''
})

function onDrop(event: DragEvent) {
  dragActive.value = false
  pickFile(event.dataTransfer?.files?.[0] ?? null)
}

function onBrowse(event: Event) {
  const input = event.target as HTMLInputElement
  pickFile(input.files?.[0] ?? null)
  input.value = ''
}

const importReady = computed(
  () => Boolean(file.value && groupId.value && documentPath.value.trim() && bucket.value.trim()),
)

// Each press has its number; a newer press, a reset or another account ends an older one.
let importRun = 0
let uploadAbort: AbortController | null = null
function endImport() {
  importRun++
  uploadAbort?.abort()
  busy.value = ''
}

async function startImport() {
  const selected = file.value
  if (!selected || !importReady.value || busy.value) return
  submitError.value = null
  const run = ++importRun
  const epoch = sessionEpoch.value
  const current = () => run === importRun && epoch === sessionEpoch.value
  try {
    // The plan is read once, so an edit while the archive uploads never mixes into this import.
    const target = targetClient()
    const plan = {
      target: { bucket: bucket.value.trim(), prefix: prefix.value.trim() },
      metadata: { group_id: groupId.value, path: documentPath.value.trim(), public: isPublic.value },
    }
    // A changed plan is a new attempt: its key must not replay or clash with the earlier one.
    if (!attemptKey.value || attemptPlan !== JSON.stringify(plan)) {
      attemptKey.value = crypto.randomUUID()
      attemptPlan = JSON.stringify(plan)
    }
    const key = attemptKey.value
    let uploaded = uploadId.value
    if (!uploaded) {
      busy.value = 'uploading'
      uploadAbort = new AbortController()
      const upload = await uploadArchive(selected, target, { signal: uploadAbort.signal })
      if (!current()) return
      uploaded = upload.upload_id
      uploadId.value = upload.upload_id
      uploadedBytes.value = upload.size
    }
    busy.value = 'submitting'
    const submitted = await submitImport({ source: { kind: 'upload', upload_id: uploaded }, ...plan, idempotency_key: key }, target)
    if (!current()) return
    jobClient.value = target
    activeJobId.value = submitted.job_id
  } catch (err) {
    if (!current()) return
    submitError.value = errorMessage(err)
    // The next attempt sends the archive again, since this upload cannot start an import any more.
    if (uploadSpent(err)) uploadId.value = null
  } finally {
    if (run === importRun) busy.value = ''
  }
}

// An upload of another account is not this one's to import.
watch(sessionEpoch, () => {
  endImport()
  uploadId.value = null
  attemptKey.value = ''
})

function reset() {
  endImport()
  activeJobId.value = null
  jobClient.value = null
  submitError.value = null
  uploadId.value = null
  attemptKey.value = ''
  file.value = null
  documentPath.value = ''
  autoPath = ''
  isPublic.value = false
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-4">
    <div class="scrollbar-thin min-h-0 flex-1 space-y-4 overflow-y-auto">
      <fieldset v-if="!activeJobId" :disabled="Boolean(busy)" class="min-w-0 space-y-4">
        <div
          class="flex min-h-28 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-5 text-center transition-colors sm:flex-row sm:gap-4"
          :class="dragActive ? 'border-chosen-edge bg-chosen' : 'border-guide-edge bg-guide'"
          @dragover.prevent="dragActive = true"
          @dragleave="dragActive = false"
          @drop.prevent="onDrop"
        >
          <IconTile :icon="Upload" />
          <p v-if="file" class="min-w-0 break-all text-sm font-medium text-foreground">
            {{ file.name }} <span class="text-muted-foreground">({{ formatBytes(file.size) }})</span>
          </p>
          <p v-else class="type-card-title"><span class="max-sm:hidden">Drop</span><span class="sm:hidden">Upload</span> .zip or .eln</p>
          <input ref="fileInput" type="file" :accept="ARCHIVE_FILE_ACCEPT" class="hidden" @change="onBrowse" />
          <!-- The first step of the dialog leads until an archive is chosen. -->
          <Button :variant="file ? 'outline' : 'default'" size="sm" @click="fileInput?.click()"><FolderOpen class="size-3.5" /> Browse</Button>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <div class="sm:col-span-2">
            <label :for="`${uid}-path`" class="flex h-5 items-center text-xs font-medium text-foreground">Dataset path</label>
            <Input :id="`${uid}-path`" v-model="documentPath" placeholder="datasets/my-dataset" class="mt-1" />
          </div>
          <TransferTarget
            v-model:group-id="groupId"
            v-model:bucket="bucket"
            v-model:prefix="prefix"
            v-model:node-id="nodeId"
            :active="props.active"
          />
        </div>
        <div class="flex items-center gap-2">
          <Switch :checked="isPublic" aria-label="Publish the imported dataset" @update:checked="isPublic = $event" />
          <span class="text-xs text-foreground">Make dataset public</span>
        </div>
      </fieldset>

      <section v-else class="space-y-3">
        <TransferJobStatus :job="job" :load-state="loadState" :load-error="loadError" :last-poll-error="lastPollError" @retry="load" />
        <DetailList v-if="importResult" :items="importDetails" />
        <Button v-if="createdDocumentId" variant="outline" size="sm" as-child @click="emit('close')">
          <RouterLink :to="{ name: 'dataset', params: { id: createdDocumentId } }">Open dataset</RouterLink>
        </Button>
        <TransferReport :key="activeJobId" :job-id="activeJobId" :settled="terminal" :base-url="jobClient?.baseUrl" />
      </section>

      <p v-if="submitError" class="text-xs text-destructive">{{ submitError }}</p>
      <p v-if="uploadId && !activeJobId" class="text-xs text-muted-foreground">
        Uploaded {{ formatBytes(uploadedBytes) }}; the import has not started yet.
      </p>
    </div>

    <DialogFooter class="-bottom-5 -mx-5 -mb-5 border-t border-border-subtle px-5 py-3 shadow-none sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
      <!-- A running upload goes on behind the closed dialog, so nothing is canceled then. -->
      <Button variant="outline" @click="emit('close')">{{ activeJobId || busy ? 'Close' : 'Cancel' }}</Button>
      <Button v-if="activeJobId && terminal" variant="outline" @click="reset">Import another</Button>
      <Button v-if="!activeJobId" :disabled="!importReady || Boolean(busy)" @click="startImport">
        <Spinner v-if="busy" class="text-current" aria-hidden="true" />
        <Import v-else class="h-4 w-4" />
        {{ busy === 'uploading' ? 'Uploading…' : busy === 'submitting' ? 'Starting…' : 'Import' }}
      </Button>
    </DialogFooter>
  </div>
</template>
