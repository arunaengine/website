<script setup lang="ts">
// One read-only SQL statement over a bucket, run by the bucket's node with Apache DataFusion.
// Each table name stands for an Iceberg table of a table bucket, one file, or every file below
// a folder. The answer shows inline, downloads as a file, is stored as one file in a bucket, or
// is written by a compute job.
import { computed, effectScope, onBeforeUnmount, ref, toRef, watch, type EffectScope } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import ResultGrid from '@/components/tables/ResultGrid.vue'
import AskAiButton from '@/components/assistant/AskAiButton.vue'
import { sqlBridge } from '@/components/tables/sqlBridge'
import { provideSqlBridge } from '@/composables/useAssistantSql'
import { featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { sessionEpoch } from '@/composables/aruna/state'
import { saveBlob } from '@/composables/useKeyedRead'
import { useS3 } from '@/composables/useS3'
import { useSqlQuery } from '@/composables/useSqlQuery'
import { useNodeBuckets } from '@/composables/useNodeBuckets'
import { EXPORT_CHOICES } from '@/composables/useTableDownload'
import type { TableRef } from '@/composables/useTableExplorer'
import type { InlineFormat, StoredFormat, TableSource } from '@/lib/api/tables'
import { formatCount } from '@/lib/formatCount'
import { SOURCE_FORMATS, aliasProblem, entryOf, jobReadable, located, pinNote, sourceOf, type SourceEntry, type SqlSeed } from '@/lib/sqlSources'
import { formatBytes, formatDateTime } from '@/lib/utils'
import { ChevronDown, Database, Plus, X } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  bucket: string
  nodeId: string | null
  groupId: string | null
  /** The bucket holds Iceberg tables, which a name may then stand for. */
  tableBucket?: boolean
  /** The bucket's tables, offered for a name. */
  tables?: TableRef[]
  /** What the statement starts with, such as the file or table it was opened for. */
  seed?: SqlSeed | null
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const KINDS = computed(() => [
  ...(props.tableBucket ? [{ value: 'table', label: 'Iceberg table' }] : []),
  { value: 'key', label: 'One file' },
  { value: 'prefix', label: 'Files below a folder' },
])
const STORED = [{ value: 'parquet', label: 'Parquet' }, { value: 'csv', label: 'CSV' }, { value: 'tsv', label: 'TSV' }, { value: 'xlsx', label: 'Excel (.xlsx)' }, { value: 'arrow_ipc', label: 'Arrow IPC' }]
// A download takes every format a table export takes.
const DOWNLOADS: { format: Exclude<InlineFormat, 'json'>; label: string }[] = EXPORT_CHOICES

const query = useSqlQuery(toRef(props, 'bucket'), toRef(props, 'nodeId'))
const entries = ref<SourceEntry[]>([])
const sql = ref('')
const mode = ref<'inline' | 'stored' | 'job'>('inline')
const outputBucket = ref('')
const outputKey = ref('')
const outputFormat = ref<StoredFormat>('parquet')
const outputPrefix = ref('')
const needsBuckets = computed(() => props.open && mode.value !== 'inline')
const buckets = useNodeBuckets(toRef(props, 'groupId'), toRef(props, 'nodeId'), needsBuckets)
const bucketOptions = computed(() => (buckets.names.value ?? []).map((name) => ({ value: name, label: name })))
const tableOptions = computed(() => (props.tables ?? []).map((table) => ({ value: `${table.namespace}.${table.table}`, label: `${table.namespace}.${table.table}` })))

// A job reads only Parquet files and Iceberg tables, and needs WRITE on the group's data root
// and runs in effect for the group whose bucket takes its result; only then is it offered.
const s3 = useS3()
watch(() => [props.open, props.groupId, props.nodeId], () => {
  if (props.open && props.groupId) void loadFeatures(props.groupId, props.nodeId)
}, { immediate: true })
const jobs = computed(() => jobReadable(entries.value) && s3.canWriteGroup(props.groupId, props.nodeId)
  && featureInEffect('runs', props.groupId, props.nodeId) === 'on')
const MODES = computed(() => [
  { value: 'inline', label: 'Show the rows' },
  { value: 'stored', label: 'Store the result as a file' },
  ...(jobs.value ? [{ value: 'job', label: 'Run as a job' }] : []),
])
watch(jobs, (offered) => {
  if (!offered && mode.value === 'job') mode.value = 'inline'
})

function addEntry() {
  entries.value = [...entries.value, { alias: `t${entries.value.length + 1}`, kind: props.tableBucket ? 'table' : 'prefix', value: '', format: 'parquet' }]
}

const namesProblem = computed(() => aliasProblem(entries.value))
const sources = computed<Record<string, TableSource>>(() => Object.fromEntries(entries.value.map((entry) => [entry.alias, sourceOf(entry)])))
const ready = computed(() =>
  Boolean(sql.value.trim()) && !query.running.value && !namesProblem.value && entries.value.every(located)
  && (mode.value === 'inline' || Boolean(outputBucket.value)))

// An answer shows only while the form still says what was sent.
const formKey = computed(() => JSON.stringify([sql.value, sources.value, mode.value, outputBucket.value, outputKey.value, outputFormat.value, outputPrefix.value]))
const sentKey = ref<string | null>(null)
const current = computed(() => sentKey.value === formKey.value)

// The result bucket is named again by the node right before the request names it.
const confirming = ref(false)
const confirmError = ref<string | null>(null)
// Bumped on every open, close, change of bucket and unmount: a run that started in another
// lifetime of the dialog, or for another account, sends nothing.
let lifetime = 0
onBeforeUnmount(() => lifetime++)
async function run() {
  if (!ready.value || confirming.value) return
  confirmError.value = null
  const sent = formKey.value
  const [ticket, epoch] = [lifetime, sessionEpoch.value]
  if (mode.value !== 'inline') {
    confirming.value = true
    const refusal = await buckets.confirm(outputBucket.value).finally(() => (confirming.value = false))
    if (ticket !== lifetime || epoch !== sessionEpoch.value || !props.open || sent !== formKey.value) return
    if (refusal) return void (confirmError.value = refusal)
  }
  sentKey.value = sent
  if (mode.value === 'job') {
    const prefix = outputPrefix.value
    return void query.submit({ sql: sql.value, tables: sources.value, output_bucket: outputBucket.value, ...(prefix ? { output_prefix: prefix } : {}) })
  }
  const key = outputKey.value
  const output = mode.value === 'stored' ? { output: { bucket: outputBucket.value, format: outputFormat.value, ...(key ? { key } : {}) } } : {}
  void query.run({ sql: sql.value, tables: sources.value, ...output })
}

// The whole answer as a file to save, for the dialog lifetime and account that asked for it.
async function downloadAs(format: Exclude<InlineFormat, 'json'>) {
  if (!ready.value || mode.value !== 'inline') return
  const [ticket, epoch] = [lifetime, sessionEpoch.value]
  sentKey.value = null
  const file = await query.download({ sql: sql.value, tables: sources.value }, format)
  if (file && ticket === lifetime && epoch === sessionEpoch.value) saveBlob(file.blob, file.filename)
}

// Another bucket, node or group closes the dialog, so no statement goes to a bucket left behind.
watch(() => [props.bucket, props.nodeId, props.groupId, sessionEpoch.value], () => {
  lifetime++
  if (props.open) emit('update:open', false)
})

// Closing drops every answer and request on its way, so a reopened dialog starts empty.
watch(() => props.open, (open) => {
  lifetime++
  query.reset()
  sentKey.value = null
  confirmError.value = null
  if (!open) return
  entries.value = props.seed ? [entryOf(props.seed)] : []
  if (!entries.value.length) addEntry()
  sql.value = `SELECT * FROM ${entries.value[0].alias} LIMIT 100`
  mode.value = 'inline'
  outputBucket.value = ''
  outputKey.value = ''
  outputPrefix.value = ''
}, { immediate: true })

// While the dialog is open, the assistant reads its form, changes it and runs a read-only preview.
async function preview() {
  if (!props.open) return 'The SQL query dialog is closed.'
  const problem = !sql.value.trim() ? 'The statement is empty.' : namesProblem.value ?? (entries.value.every(located) ? null : 'Every table name needs its file or table.')
  if (problem) return problem
  if (query.running.value || confirming.value) return 'A statement runs already. Wait for its answer.'
  mode.value = 'inline'
  const [ticket, sent] = [lifetime, formKey.value]
  sentKey.value = sent
  await query.run({ sql: sql.value, tables: sources.value })
  if (ticket !== lifetime || sent !== formKey.value) return 'The dialog or the statement changed while it ran.'
  return query.rows.value ?? query.error.value ?? (query.canceled.value ? 'The run was canceled.' : 'The node sent no rows.')
}
const bridge = sqlBridge({
  bucket: () => props.bucket,
  node: () => props.nodeId,
  tableBucket: () => Boolean(props.tableBucket),
  tables: () => props.tables ?? [],
  entries,
  sql,
  mode,
  problems: () => [namesProblem.value, entries.value.every(located) ? null : 'Every table name needs its file or table.'].filter((entry): entry is string => Boolean(entry)),
  last: () => (!current.value ? null : query.rows.value ?? (query.error.value ? { error: query.error.value } : null)),
  run: preview,
})
let lent: EffectScope | null = null
watch(() => props.open, (open) => {
  lent?.stop()
  lent = null
  if (!open) return
  lent = effectScope()
  lent.run(() => provideSqlBridge(bridge))
}, { immediate: true })
onBeforeUnmount(() => lent?.stop())
const askPrompt = computed(() => `Help me with a SQL query over ${props.bucket}: `)

const elapsed = computed(() => (query.elapsedMs.value === null ? '' : `${(query.elapsedMs.value / 1000).toFixed(1)} s`))
const storedItems = computed(() => {
  const stored = query.stored.value
  if (!stored) return []
  return [
    { label: 'File', value: `${stored.bucket}/${stored.key}`, mono: true },
    { label: 'Rows', value: formatCount(stored.row_count) },
    { label: 'Size', value: formatBytes(stored.bytes) },
    { label: 'Kept until', value: stored.expires_at_ms ? formatDateTime(stored.expires_at_ms) : 'Kept' },
  ]
})
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-5xl">
      <DialogHeader>
        <div class="flex items-center justify-between gap-2 pr-8">
          <DialogTitle :icon="Database">SQL query</DialogTitle>
          <AskAiButton :prompt="askPrompt" :subject="`SQL over ${bucket}`" />
        </div>
        <DialogDescription>One read-only statement over <span class="font-mono">{{ bucket }}</span>, run by the node that holds it.</DialogDescription>
      </DialogHeader>

      <section class="space-y-2">
        <h3 class="type-label">Tables</h3>
        <div v-if="entries.length" class="hidden gap-2 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[10rem_12rem_minmax(0,1fr)_auto]" aria-hidden="true">
          <span>Name</span><span>Source</span><span>Location and format</span>
        </div>
        <div v-for="(entry, index) in entries" :key="index" class="grid items-start gap-2 sm:grid-cols-[10rem_12rem_minmax(0,1fr)_auto]">
          <Input v-model="entry.alias" class="font-mono text-xs" :aria-label="`Name of table ${index + 1}`" />
          <Select v-model="entry.kind" :options="KINDS" :aria-label="`Source of table ${index + 1}`" />
          <div class="flex min-w-0 gap-2">
            <SearchableSelect v-if="entry.kind === 'table' && tableOptions.length" v-model="entry.value" :options="tableOptions" placeholder="Pick a table" :aria-label="`Iceberg table ${index + 1}`" class="min-w-0 flex-1" />
            <Input v-else v-model="entry.value" class="min-w-0 flex-1 font-mono text-xs" :placeholder="entry.kind === 'table' ? 'namespace.table' : entry.kind === 'key' ? 'runs/samples.parquet' : 'runs/2026/'" :aria-label="`Location of table ${index + 1}`" />
            <Select v-if="entry.kind === 'prefix'" v-model="entry.format" :options="SOURCE_FORMATS" :aria-label="`Format of table ${index + 1}`" class="w-32 shrink-0" />
          </div>
          <IconButton v-if="entries.length > 1" :label="`Remove ${entry.alias}`" @click="entries.splice(index, 1)"><X class="h-4 w-4" /></IconButton>
          <p v-if="pinNote(entry)" class="text-xs text-muted-foreground sm:col-start-3">Reads <span class="font-mono">{{ pinNote(entry) }}</span></p>
        </div>
        <p v-if="namesProblem" class="text-xs text-destructive">{{ namesProblem }}</p>
        <Button variant="outline" size="sm" @click="addEntry"><Plus class="size-3.5" /> Add table</Button>
      </section>

      <label class="block">
        <span class="type-label">Statement</span>
        <Textarea v-model="sql" class="mt-1 min-h-28 text-xs" aria-label="SQL statement" spellcheck="false" />
      </label>

      <div class="flex flex-wrap items-end gap-2">
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Answer</span>
          <Select v-model="mode" :options="MODES" aria-label="Answer" class="mt-1 w-60" />
        </label>
        <template v-if="mode !== 'inline'">
          <div class="block">
            <span class="text-xs font-medium text-muted-foreground">Into bucket</span>
            <SearchableSelect v-model="outputBucket" :options="bucketOptions" placeholder="Pick a bucket" aria-label="Into bucket" class="mt-1 w-52" />
          </div>
          <label v-if="mode === 'stored'" class="block">
            <span class="text-xs font-medium text-muted-foreground">Key</span>
            <Input v-model="outputKey" class="mt-1 w-56 font-mono text-xs" placeholder="Chosen by the node" aria-label="Result key" />
          </label>
          <label v-if="mode === 'stored'" class="block">
            <span class="text-xs font-medium text-muted-foreground">Format</span>
            <Select v-model="outputFormat" :options="STORED" aria-label="Result format" class="mt-1 w-32" />
          </label>
          <label v-if="mode === 'job'" class="block">
            <span class="text-xs font-medium text-muted-foreground">Folder</span>
            <Input v-model="outputPrefix" class="mt-1 w-56 font-mono text-xs" placeholder="_query_results/…" aria-label="Result folder" />
          </label>
        </template>
        <div class="ml-auto flex gap-2">
          <Button v-if="query.running.value && mode !== 'job'" variant="outline" @click="query.cancel()">Cancel</Button>
          <DropdownMenu v-if="mode === 'inline'">
            <DropdownMenuTrigger as-child>
              <Button variant="outline" :disabled="!ready">Download<ChevronDown class="h-3.5 w-3.5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem v-for="choice in DOWNLOADS" :key="choice.format" @click="downloadAs(choice.format)">{{ choice.label }}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button :disabled="!ready || confirming" @click="run">
            {{ query.running.value || confirming ? (mode === 'job' ? 'Submitting…' : 'Running…') : mode === 'job' ? 'Submit job' : 'Run' }}
          </Button>
        </div>
      </div>
      <Spinner v-if="mode !== 'inline' && buckets.names.value === null && !buckets.error.value" show-label label="Reading the group's buckets on this node…" />
      <RefusalNote v-else-if="mode !== 'inline' && buckets.error.value" :message="buckets.error.value" />
      <Notice v-else-if="mode !== 'inline' && !bucketOptions.length" tone="warning">The group has no ordinary bucket on this node for the result.</Notice>

      <RefusalNote v-if="confirmError" :message="confirmError" />
      <RefusalNote v-if="query.error.value" :message="query.error.value" />
      <Notice v-if="query.canceled.value">Canceled. The node may still finish the statement.</Notice>
      <Notice v-if="sentKey && !current && (query.rows.value || query.stored.value || query.job.value)">The statement changed since it ran. Run it again for its answer.</Notice>
      <template v-if="query.rows.value && current">
        <p class="text-xs tabular-nums text-muted-foreground">{{ formatCount(query.rows.value.row_count) }}&nbsp;{{ query.rows.value.row_count === 1 ? 'row' : 'rows' }} in {{ elapsed }}</p>
        <Notice v-if="query.rows.value.truncated" tone="warning">The answer was cut at the inline limit. Store the result as a file for every row.</Notice>
        <ResultGrid :columns="query.rows.value.columns" :rows="query.rows.value.rows" label="Result" />
      </template>
      <DetailList v-if="query.stored.value && current" :items="storedItems" />
      <template v-if="query.job.value && current">
        <Notice tone="success">The job is {{ query.job.value.state }}. Its files land in <span class="font-mono">{{ query.job.value.output_bucket }}/{{ query.job.value.output_prefix }}</span>.</Notice>
        <RouterLink :to="{ name: 'task', params: { taskId: query.job.value.job_id } }" class="text-sm text-primary hover:underline">Open the run</RouterLink>
      </template>
    </DialogContent>
  </Dialog>
</template>
