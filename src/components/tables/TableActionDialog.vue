<script setup lang="ts">
// One maintenance step on an Iceberg table, sent once to the table's node: ingest tabular files,
// compact the current snapshot, collect unreferenced files or publish a release. Ingest and
// compact run as jobs whose files wait in an ordinary bucket of the group on the same node.
import { computed, onBeforeUnmount, ref, toRef, watch, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { useNodeBuckets } from '@/composables/useNodeBuckets'
import { runTableAction, stepFailure, type TableAction, type TableActionAnswer, type TableActionKind, type TableRef } from '@/composables/useTableExplorer'
import type { QueryJobAccepted, SourceFormat, TableCollectReport, TableReleaseResponse } from '@/lib/api/tables'
import { SOURCE_FORMATS } from '@/lib/sqlSources'
import { formatCount } from '@/lib/formatCount'
import { Eraser, FileInput, Shrink, Tag } from '@lucide/vue'

const props = defineProps<{ open: boolean; kind: TableActionKind; bucket: string; nodeId: string | null; groupId: string | null; target: TableRef | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done'): void }>()

const ICONS: Record<TableActionKind, Component> = { ingest: FileInput, compact: Shrink, collect: Eraser, release: Tag }
const TITLES: Record<TableActionKind, string> = {
  ingest: 'Ingest files',
  compact: 'Compact the table',
  collect: 'Collect unreferenced files',
  release: 'Publish a release',
}
const LINES: Record<TableActionKind, string> = {
  ingest: 'Appends the rows of tabular files in one snapshot, through a job on the table\'s node.',
  compact: 'Rewrites the current snapshot into files of about the chosen size, through a job.',
  collect: 'Expires old snapshots and permanently deletes the file versions nothing reaches any more.',
  release: 'Pins every current file of the table, so this snapshot stays readable by its label.',
}

const usesBuckets = computed(() => props.open && (props.kind === 'ingest' || props.kind === 'compact'))
const buckets = useNodeBuckets(toRef(props, 'groupId'), toRef(props, 'nodeId'), usesBuckets)
const bucketOptions = computed(() => (buckets.names.value ?? []).map((name) => ({ value: name, label: name })))

const sourceBucket = ref('')
const sourceKind = ref<'key' | 'prefix'>('prefix')
const sourcePath = ref('')
const sourceFormat = ref<SourceFormat>('parquet')
const sortBy = ref('')
const lookup = ref('')
const fileMiB = ref('')
const workspace = ref('')
const graceHours = ref('72')
const expireHours = ref('')
const label = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const answer = ref<TableActionAnswer | null>(null)
const SOURCE_KINDS = [
  { value: 'prefix', label: 'Every file below a folder' },
  { value: 'key', label: 'One file' },
]

const columns = (text: string) => text.split(',').map((name) => name.trim()).filter(Boolean)
const positive = (text: string) => (text.trim() ? Number(text) : null)
const sizeProblem = computed(() => {
  const size = positive(fileMiB.value)
  return size !== null && !(Number.isInteger(size) && size > 0) ? 'A whole number of MiB above 0.' : null
})
const graceProblem = computed(() => {
  const grace = positive(graceHours.value)
  return grace !== null && !(Number.isInteger(grace) && grace >= 1) ? 'At least 1 hour.' : null
})
const expireProblem = computed(() => {
  const hours = positive(expireHours.value)
  return hours !== null && !(Number.isInteger(hours) && hours >= 0) ? 'A whole number of hours.' : null
})
// The node's rule (releases.rs valid_label): one plain path segment of 1 to 128 ASCII bytes.
const labelProblem = computed(() => (label.value && !/^(?!\.)[A-Za-z0-9._-]{1,128}$/.test(label.value) ? 'Up to 128 letters, digits, ".", "_" and "-", not starting with ".".' : null))

const ready = computed(() => {
  if (busy.value || answer.value || !props.target) return false
  switch (props.kind) {
    case 'ingest':
      return Boolean(sourceBucket.value && workspace.value && (sourceKind.value === 'prefix' || sourcePath.value.trim())) && !sizeProblem.value
    case 'compact':
      return Boolean(workspace.value) && !sizeProblem.value
    case 'collect':
      return !graceProblem.value && !expireProblem.value
    case 'release':
      return Boolean(label.value) && !labelProblem.value
  }
  return false
})

function action(): TableAction {
  const targetBytes = positive(fileMiB.value)
  const sized = targetBytes ? { target_bytes: targetBytes * 1024 * 1024 } : {}
  switch (props.kind) {
    case 'ingest': {
      const path = sourcePath.value.trim()
      const source = sourceKind.value === 'key' ? { key: path } : { prefix: path, format: sourceFormat.value }
      return { kind: 'ingest', body: { source_bucket: sourceBucket.value, source, sort_by: columns(sortBy.value), lookup: columns(lookup.value), workspace: workspace.value, ...sized } }
    }
    case 'compact':
      return { kind: 'compact', body: { workspace: workspace.value, ...sized } }
    case 'collect': {
      const grace = positive(graceHours.value)
      const expire = positive(expireHours.value)
      return { kind: 'collect', body: { ...(grace !== null ? { grace_hours: grace } : {}), ...(expire !== null ? { expire_after_hours: expire } : {}) } }
    }
    case 'release':
      return { kind: 'release', label: label.value }
  }
}

// Bumped on every open and close, so an answer for a closed dialog is never shown.
let generation = 0
onBeforeUnmount(() => generation++)
// What a step is sent for; any change of it closes the dialog, so a form never targets another.
const scopeKey = () => `${props.bucket}|${props.nodeId ?? ''}|${props.groupId ?? ''}|${props.target?.namespace}|${props.target?.table}`
async function submit() {
  if (!ready.value || !props.target) return
  const run = ++generation
  const epoch = sessionEpoch.value
  const scope = scopeKey()
  const sent = { bucket: props.bucket, nodeId: props.nodeId }
  const table = props.target
  const step = action()
  const current = () => run === generation && epoch === sessionEpoch.value && scope === scopeKey() && props.open
  busy.value = true
  error.value = null
  try {
    // The chosen buckets are named again by the node right before the step is sent.
    const named = props.kind === 'ingest' ? [sourceBucket.value, workspace.value] : props.kind === 'compact' ? [workspace.value] : []
    for (const name of new Set(named)) {
      const refusal = await buckets.confirm(name)
      if (!current()) return
      if (refusal) return void (error.value = refusal)
    }
    const result = await runTableAction(sent, table, step, current)
    if (!current()) return
    answer.value = result
    emit('done')
  } catch (cause) {
    if (!current()) return
    // Without the node's refusal the step may have run, so it is not sent again by itself.
    // A collect may have expired snapshots before it stopped, so even a refusal asks to check.
    error.value = stepFailure(cause, 'Check the table before you send it again.', props.kind === 'collect')
  } finally {
    if (run === generation) busy.value = false
  }
}

// Another table or account closes an open dialog, but opening it on a table changes no scope.
watch([scopeKey, () => sessionEpoch.value, () => props.open], ([scope, epoch, open], [oldScope, oldEpoch, wasOpen]) => {
  if (scope === oldScope && epoch === oldEpoch) return
  generation++
  if (open && wasOpen) emit('update:open', false)
})

watch(() => props.open, (open) => {
  generation++
  if (!open) return
  sourceBucket.value = ''
  sourceKind.value = 'prefix'
  sourcePath.value = ''
  sourceFormat.value = 'parquet'
  sortBy.value = ''
  lookup.value = ''
  fileMiB.value = ''
  workspace.value = ''
  graceHours.value = '72'
  expireHours.value = ''
  label.value = ''
  busy.value = false
  error.value = null
  answer.value = null
}, { immediate: true })

const job = computed(() => (answer.value && 'job_id' in answer.value ? (answer.value as QueryJobAccepted) : null))
const report = computed(() => (answer.value && 'purged' in answer.value ? (answer.value as TableCollectReport) : null))
const released = computed(() => (answer.value && 'version_id' in answer.value ? (answer.value as TableReleaseResponse) : null))
const reportItems = computed(() => (report.value ? [
  { label: 'Expired snapshots', value: formatCount(report.value.expired_snapshots) },
  { label: 'Deleted versions', value: formatCount(report.value.purged) },
  { label: 'Pinned by a release', value: formatCount(report.value.pinned) },
  { label: 'Still reachable', value: formatCount(report.value.retained) },
] : []))
const releaseItems = computed(() => (released.value ? [
  { label: 'Release file', value: released.value.key, mono: true },
  { label: 'Version', value: released.value.version_id, mono: true },
  { label: 'Pinned files', value: formatCount(released.value.files) },
  { label: 'Snapshot', value: released.value.snapshot_id ?? 'None', mono: Boolean(released.value.snapshot_id) },
] : []))
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="ICONS[kind]" :danger="kind === 'collect'">{{ TITLES[kind] }}</DialogTitle>
        <DialogDescription>
          <span class="font-mono">{{ target ? `${target.namespace}.${target.table}` : '' }}</span>. {{ LINES[kind] }}
        </DialogDescription>
      </DialogHeader>

      <div v-if="!answer" class="space-y-4">
        <template v-if="kind === 'ingest' || kind === 'compact'">
          <Spinner v-if="buckets.names.value === null && !buckets.error.value" show-label label="Reading the group's buckets on this node…" />
          <RefusalNote v-else-if="buckets.error.value" :message="buckets.error.value" />
          <Notice v-else-if="!bucketOptions.length" tone="warning">The group has no ordinary bucket on this node to work in.</Notice>
        </template>

        <template v-if="kind === 'ingest' && bucketOptions.length">
          <div class="block">
            <span class="text-xs font-medium text-muted-foreground">Source bucket</span>
            <SearchableSelect v-model="sourceBucket" :options="bucketOptions" placeholder="Pick a bucket" aria-label="Source bucket" class="mt-1" />
          </div>
          <div class="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Files</span>
              <Select v-model="sourceKind" :options="SOURCE_KINDS" aria-label="Files" class="mt-1" />
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">{{ sourceKind === 'key' ? 'File key' : 'Folder' }}</span>
              <Input v-model="sourcePath" class="mt-1 font-mono text-xs" :placeholder="sourceKind === 'key' ? 'readings/2026-11.parquet' : 'readings/2026-11/'" :aria-label="sourceKind === 'key' ? 'File key' : 'Folder'" />
              <span v-if="sourceKind === 'prefix' && !sourcePath.trim()" class="mt-1 block text-xs text-muted-foreground">Left empty, every file of the bucket is read.</span>
            </label>
          </div>
          <label v-if="sourceKind === 'prefix'" class="block">
            <span class="text-xs font-medium text-muted-foreground">Format</span>
            <Select v-model="sourceFormat" :options="SOURCE_FORMATS" aria-label="File format" class="mt-1" />
          </label>
          <div class="grid gap-2 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Sort by columns</span>
              <Input v-model="sortBy" class="mt-1 font-mono text-xs" placeholder="sensor_id, time" aria-label="Sort by columns" />
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Lookup columns</span>
              <Input v-model="lookup" class="mt-1 font-mono text-xs" placeholder="sensor_id" aria-label="Lookup columns" />
            </label>
          </div>
        </template>

        <template v-if="(kind === 'ingest' || kind === 'compact') && bucketOptions.length">
          <div class="grid gap-2 sm:grid-cols-2">
            <div class="block">
              <span class="text-xs font-medium text-muted-foreground">Workspace bucket</span>
              <SearchableSelect v-model="workspace" :options="bucketOptions" placeholder="Pick a bucket" aria-label="Workspace bucket" class="mt-1" />
            </div>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">File size in MiB</span>
              <Input v-model="fileMiB" class="mt-1" inputmode="numeric" placeholder="128" aria-label="File size in MiB" :invalid="sizeProblem ? 'error' : undefined" />
              <span v-if="sizeProblem" class="mt-1 block text-xs text-destructive">{{ sizeProblem }}</span>
            </label>
          </div>
        </template>

        <div v-if="kind === 'collect'" class="grid gap-2 sm:grid-cols-2">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Keep replaced files for hours</span>
            <Input v-model="graceHours" class="mt-1" inputmode="numeric" aria-label="Keep replaced files for hours" :invalid="graceProblem ? 'error' : undefined" />
            <span v-if="graceProblem" class="mt-1 block text-xs text-destructive">{{ graceProblem }}</span>
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Expire snapshots older than hours</span>
            <Input v-model="expireHours" class="mt-1" inputmode="numeric" placeholder="Keep all" aria-label="Expire snapshots older than hours" :invalid="expireProblem ? 'error' : undefined" />
            <span v-if="expireProblem" class="mt-1 block text-xs text-destructive">{{ expireProblem }}</span>
          </label>
        </div>
        <Notice v-if="kind === 'collect'" tone="warning">Deleted versions cannot be restored. Files a release pins stay.</Notice>

        <label v-if="kind === 'release'" class="block">
          <span class="text-xs font-medium text-muted-foreground">Label</span>
          <Input v-model="label" class="mt-1 font-mono" placeholder="2026-11" aria-label="Release label" :invalid="labelProblem ? 'error' : undefined" @keyup.enter="submit" />
          <span v-if="labelProblem" class="mt-1 block text-xs text-destructive">{{ labelProblem }}</span>
        </label>

        <RefusalNote v-if="error" :message="error" />
      </div>

      <div v-else class="space-y-3">
        <template v-if="job">
          <Notice tone="success">The job is {{ job.state }}. Its files wait in <span class="font-mono">{{ job.output_bucket }}/{{ job.output_prefix }}</span> until it commits.</Notice>
          <RouterLink :to="{ name: 'task', params: { taskId: job.job_id } }" class="text-sm text-primary hover:underline">Open the run</RouterLink>
        </template>
        <DetailList v-else-if="report" :items="reportItems" />
        <template v-else-if="released">
          <Notice v-if="released.replayed" tone="info">This release was already published unchanged.</Notice>
          <DetailList :items="releaseItems" />
        </template>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">{{ answer ? 'Close' : 'Cancel' }}</Button></DialogClose>
        <Button v-if="!answer" :variant="kind === 'collect' ? 'destructive' : 'default'" :disabled="!ready" @click="submit">
          {{ busy ? 'Sending…' : TITLES[kind] }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
