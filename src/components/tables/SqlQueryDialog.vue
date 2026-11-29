<script setup lang="ts">
// One read-only SQL statement over a bucket, run by the bucket's node with Apache DataFusion.
// Each table name stands for an Iceberg table of a table bucket, one file, or every file below
// a folder. The answer shows inline, is stored as one file, or is written by a compute job.
import { computed, ref, toRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import ResultGrid from '@/components/tables/ResultGrid.vue'
import { useSqlQuery, type SqlSeed } from '@/composables/useSqlQuery'
import { useNodeBuckets } from '@/composables/useNodeBuckets'
import type { TableRef } from '@/composables/useTableExplorer'
import type { SourceFormat, StoredFormat, TableSource } from '@/lib/api/tables'
import { formatCount } from '@/lib/formatCount'
import { formatBytes, formatDateTime } from '@/lib/utils'
import { Play, Plus, Square, X } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  bucket: string
  nodeId: string | null
  groupId: string | null
  /** The bucket holds Iceberg tables, which a name may then stand for. */
  tableBucket?: boolean
  /** The bucket's tables, offered for a name. */
  tables?: TableRef[]
  /** What the statement starts with, such as the table it was opened for. */
  seed?: SqlSeed | null
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

type Kind = 'table' | 'key' | 'prefix'
interface Entry { alias: string; kind: Kind; value: string; format: SourceFormat }
const KINDS = computed(() => [
  ...(props.tableBucket ? [{ value: 'table', label: 'Iceberg table' }] : []),
  { value: 'key', label: 'One file' },
  { value: 'prefix', label: 'Files below a folder' },
])
const FORMATS = (['parquet', 'csv', 'tsv', 'json_lines', 'arrow_ipc'] as const).map((value) => ({ value, label: { parquet: 'Parquet', csv: 'CSV', tsv: 'TSV', json_lines: 'JSON Lines', arrow_ipc: 'Arrow IPC' }[value] }))
const MODES = [
  { value: 'inline', label: 'Show the rows' },
  { value: 'stored', label: 'Store the result as a file' },
  { value: 'job', label: 'Run as a job' },
]
const STORED = [{ value: 'parquet', label: 'Parquet' }, { value: 'csv', label: 'CSV' }, { value: 'arrow_ipc', label: 'Arrow IPC' }]

const query = useSqlQuery(toRef(props, 'bucket'), toRef(props, 'nodeId'))
const entries = ref<Entry[]>([])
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

function entryOf(seed: SqlSeed): Entry {
  const source = seed.source
  if ('table' in source) return { alias: seed.alias, kind: 'table', value: source.table, format: 'parquet' }
  if ('key' in source) return { alias: seed.alias, kind: 'key', value: source.key, format: 'parquet' }
  return { alias: seed.alias, kind: 'prefix', value: source.prefix, format: source.format }
}
function addEntry() {
  entries.value = [...entries.value, { alias: `t${entries.value.length + 1}`, kind: props.tableBucket ? 'table' : 'prefix', value: '', format: 'parquet' }]
}

// A name is a plain SQL identifier; the statement uses it as written.
const aliasProblem = computed(() => {
  const names = entries.value.map((entry) => entry.alias.trim())
  if (names.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))) return 'Table names are letters, digits and "_", not starting with a digit.'
  return new Set(names).size === names.length ? null : 'Each table name is used once.'
})
const sources = computed<Record<string, TableSource>>(() => Object.fromEntries(entries.value.map((entry) => {
  const value = entry.value.trim()
  const source: TableSource = entry.kind === 'table' ? { table: value } : entry.kind === 'key' ? { key: value } : { prefix: value, format: entry.format }
  return [entry.alias.trim(), source]
})))
const ready = computed(() =>
  Boolean(sql.value.trim()) && !query.running.value && !aliasProblem.value
  && entries.value.every((entry) => entry.kind === 'prefix' || entry.value.trim())
  && (mode.value === 'inline' || Boolean(outputBucket.value)))

// The result bucket is named again by the node right before the request names it.
const confirming = ref(false)
const confirmError = ref<string | null>(null)
async function run() {
  if (!ready.value || confirming.value) return
  confirmError.value = null
  if (mode.value !== 'inline') {
    confirming.value = true
    const refusal = await buckets.confirm(outputBucket.value).finally(() => (confirming.value = false))
    if (refusal) return void (confirmError.value = refusal)
  }
  if (mode.value === 'job') {
    const prefix = outputPrefix.value.trim()
    return void query.submit({ sql: sql.value, tables: sources.value, output_bucket: outputBucket.value, ...(prefix ? { output_prefix: prefix } : {}) })
  }
  const key = outputKey.value.trim()
  const output = mode.value === 'stored' ? { output: { bucket: outputBucket.value, format: outputFormat.value, ...(key ? { key } : {}) } } : {}
  void query.run({ sql: sql.value, tables: sources.value, ...output })
}

// Another bucket, node or group closes the dialog, so no statement goes to a bucket left behind.
watch(() => [props.bucket, props.nodeId, props.groupId], () => {
  if (props.open) emit('update:open', false)
})

watch(() => props.open, (open) => {
  if (!open) return query.cancel()
  entries.value = props.seed ? [entryOf(props.seed)] : []
  if (!entries.value.length) addEntry()
  sql.value = `SELECT * FROM ${entries.value[0].alias} LIMIT 100`
  mode.value = 'inline'
  outputBucket.value = ''
  outputKey.value = ''
  outputPrefix.value = ''
}, { immediate: true })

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
        <DialogTitle>SQL query</DialogTitle>
        <DialogDescription>One read-only statement over <span class="font-mono">{{ bucket }}</span>, run by the node that holds it.</DialogDescription>
      </DialogHeader>

      <section class="space-y-2">
        <h3 class="type-label">Tables</h3>
        <div v-for="(entry, index) in entries" :key="index" class="grid items-start gap-2 sm:grid-cols-[10rem_12rem_minmax(0,1fr)_auto]">
          <Input v-model="entry.alias" class="font-mono text-xs" :aria-label="`Name of table ${index + 1}`" />
          <Select v-model="entry.kind" :options="KINDS" :aria-label="`Source of table ${index + 1}`" />
          <div class="flex min-w-0 gap-2">
            <Select v-if="entry.kind === 'table' && tableOptions.length" v-model="entry.value" :options="tableOptions" placeholder="Pick a table" :aria-label="`Iceberg table ${index + 1}`" class="min-w-0 flex-1" />
            <Input v-else v-model="entry.value" class="min-w-0 flex-1 font-mono text-xs" :placeholder="entry.kind === 'table' ? 'namespace.table' : entry.kind === 'key' ? 'runs/samples.parquet' : 'runs/2026/'" :aria-label="`Location of table ${index + 1}`" />
            <Select v-if="entry.kind === 'prefix'" v-model="entry.format" :options="FORMATS" :aria-label="`Format of table ${index + 1}`" class="w-32 shrink-0" />
          </div>
          <IconButton v-if="entries.length > 1" :label="`Remove ${entry.alias}`" @click="entries.splice(index, 1)"><X class="h-4 w-4" /></IconButton>
        </div>
        <p v-if="aliasProblem" class="text-xs text-destructive">{{ aliasProblem }}</p>
        <Button variant="outline" size="sm" @click="addEntry"><Plus class="h-4 w-4" /> Add a table</Button>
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
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Into bucket</span>
            <Select v-model="outputBucket" :options="bucketOptions" placeholder="Pick a bucket" aria-label="Into bucket" class="mt-1 w-52" />
          </label>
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
          <Button v-if="query.running.value && mode !== 'job'" variant="outline" @click="query.cancel()"><Square class="h-4 w-4" /> Cancel</Button>
          <Button :disabled="!ready" @click="run">
            <Spinner v-if="query.running.value" label="Running…" />
            <Play v-else class="h-4 w-4" />
            {{ mode === 'job' ? 'Submit job' : 'Run' }}
          </Button>
        </div>
      </div>
      <Spinner v-if="mode !== 'inline' && buckets.names.value === null && !buckets.error.value" show-label label="Reading the group's buckets on this node…" />
      <RefusalNote v-else-if="mode !== 'inline' && buckets.error.value" :message="buckets.error.value" />
      <Notice v-else-if="mode !== 'inline' && !bucketOptions.length" tone="warning">The group has no ordinary bucket on this node for the result.</Notice>

      <RefusalNote v-if="confirmError" :message="confirmError" />
      <RefusalNote v-if="query.error.value" :message="query.error.value" />
      <Notice v-if="query.canceled.value">Canceled. The node may still finish the statement.</Notice>
      <template v-if="query.rows.value">
        <p class="text-xs tabular-nums text-muted-foreground">{{ formatCount(query.rows.value.row_count) }}&nbsp;rows in {{ elapsed }}</p>
        <Notice v-if="query.rows.value.truncated" tone="warning">The answer was cut at the inline limit. Store the result as a file for every row.</Notice>
        <ResultGrid :columns="query.rows.value.columns" :rows="query.rows.value.rows" label="Result" />
      </template>
      <DetailList v-if="query.stored.value" :items="storedItems" />
      <template v-if="query.job.value">
        <Notice tone="success">The job is {{ query.job.value.state }}. Its files land in <span class="font-mono">{{ query.job.value.output_bucket }}/{{ query.job.value.output_prefix }}</span>.</Notice>
        <RouterLink :to="{ name: 'task', params: { taskId: query.job.value.job_id } }" class="text-sm text-primary hover:underline">Open the run</RouterLink>
      </template>
    </DialogContent>
  </Dialog>
</template>
