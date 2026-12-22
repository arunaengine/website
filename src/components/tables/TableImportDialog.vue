<script setup lang="ts">
// Creates an Iceberg table from one file, appends a file's rows to a table, or creates an empty
// table from a column list. The node reads the file (at most 32 MiB) and commits once; an empty
// table goes through the same create path as a header-only CSV file with the chosen columns.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ResultGrid from '@/components/tables/ResultGrid.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { stepFailure, type TableRef } from '@/composables/useTableExplorer'
import { IMPORT_LIMIT_BYTES, importTableFile, previewTableImport, type ImportOptions, type ImportPreview, type TableImportResponse } from '@/lib/api/tables'
import { failureText } from '@/lib/api/client'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'
import { ChevronDown, Plus, Table2, X } from '@lucide/vue'

const props = defineProps<{ open: boolean; mode: 'file' | 'empty'; bucket: string; nodeId: string | null; namespaces: string[]; tables: TableRef[] }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'done'): void }>()

const ICEBERG_TYPES = ['string', 'long', 'int', 'double', 'float', 'boolean', 'date', 'timestamp', 'timestamptz', 'uuid', 'binary']
const typeOptions = (detected?: string) =>
  [...(detected && !ICEBERG_TYPES.includes(detected) ? [detected] : []), ...ICEBERG_TYPES].map((value) => ({ value, label: value }))
const NAME = /^[a-z0-9_]{1,255}$/
const NEW_NAMESPACE = '\u0000new'
const ACCEPT = '.csv,.tsv,.tab,.xlsx,.parquet,.jsonl,.ndjson,.arrow,.arrows,.gz,.zst'
const STARTS = [{ value: 'file', label: 'Import file' }, { value: 'empty', label: 'New empty table' }]

const start = ref<'file' | 'empty'>('file')
const target = ref<'create' | 'append'>('create')
const namespacePick = ref('')
const newNamespace = ref('')
const tableName = ref('')
const appendTo = ref('')
const picked = ref<File | null>(null)
const sheet = ref('')
const hasHeader = ref(true)
const sortBy = ref('')
const lookup = ref('')
const preview = ref<ImportPreview | null>(null)
const previewError = ref<string | null>(null)
const previewing = ref(false)
const columns = ref<{ name: string; arrowType: string; type: string; required: boolean }[]>([])
const schema = ref<{ name: string; type: string; required: boolean }[]>([])
const busy = ref(false)
const error = ref<string | null>(null)
const result = ref<TableImportResponse | null>(null)

const targets = computed(() => [
  { value: 'create', label: 'Create new table' },
  ...(props.tables.length ? [{ value: 'append', label: 'Append to existing table' }] : []),
])
const namespaceOptions = computed(() => [
  ...props.namespaces.map((name) => ({ value: name, label: name })),
  { value: NEW_NAMESPACE, label: 'New namespace…' },
])
const tableOptions = computed(() => props.tables.map((table) => ({ value: `${table.namespace}.${table.table}`, label: `${table.namespace}.${table.table}` })))
const creating = computed(() => start.value === 'empty' || target.value === 'create')
const namespace = computed(() => (namespacePick.value === NEW_NAMESPACE ? newNamespace.value.trim() : namespacePick.value))
const tooLarge = computed(() => (picked.value?.size ?? 0) > IMPORT_LIMIT_BYTES)
const headerChoice = computed(() => ['csv', 'tsv', 'xlsx'].includes(preview.value?.format ?? ''))

const namespaceProblem = computed(() => (namespacePick.value === NEW_NAMESPACE && newNamespace.value.trim() && !NAME.test(newNamespace.value.trim()) ? 'Lowercase letters, digits and "_" only.' : null))
const tableProblem = computed(() => {
  const name = tableName.value.trim()
  if (name && !NAME.test(name)) return 'Lowercase letters, digits and "_" only.'
  return props.tables.some((table) => table.namespace === namespace.value && table.table === name) ? 'This table exists. Append to it instead.' : null
})
const schemaProblem = computed(() => {
  const names = schema.value.map((column) => column.name.trim())
  if (names.some((name) => !name)) return 'Every column needs a name.'
  return new Set(names).size === names.length ? null : 'Each column name is used once.'
})

// The node appends no file without data rows; a header-only file still creates a new table.
const noRows = computed(() => preview.value?.row_count === 0)

const ready = computed(() => {
  if (busy.value || result.value) return false
  const named = Boolean(namespace.value && tableName.value.trim()) && !namespaceProblem.value && !tableProblem.value
  if (start.value === 'empty') return named && schema.value.length > 0 && !schemaProblem.value
  if (!picked.value || !preview.value || previewing.value || tooLarge.value) return false
  return target.value === 'append' ? Boolean(appendTo.value) && !noRows.value : named
})

// Bumped on every open, close and unmount: a preview or import of another lifetime is dropped.
let lifetime = 0
let previewRun = 0
onBeforeUnmount(() => lifetime++)
const scopeKey = () => `${props.bucket}|${props.nodeId ?? ''}|${sessionEpoch.value}`

/** Reads the picked file's columns and first rows again, for the chosen sheet and header. */
async function readPreview() {
  const run = ++previewRun
  preview.value = null
  previewError.value = null
  columns.value = []
  const file = picked.value
  if (!file || tooLarge.value || !props.open) return
  const [ticket, scope] = [lifetime, scopeKey()]
  const current = () => run === previewRun && ticket === lifetime && scope === scopeKey() && picked.value === file
  previewing.value = true
  try {
    const client = await nodeClientReady(props.nodeId)
    if (!current()) return
    const answer = await previewTableImport(props.bucket, { file, sheet: sheet.value || undefined, hasHeader: hasHeader.value }, client)
    if (!current()) return
    preview.value = answer
    sheet.value = answer.selected_sheet ?? ''
    columns.value = answer.columns.map((column) => ({ name: column.name, arrowType: column.arrow_type, type: column.iceberg_type, required: !column.nullable }))
  } catch (cause) {
    if (current()) previewError.value = failureText(cause)
  } finally {
    if (current()) previewing.value = false
  }
}

function pick(event: Event) {
  const input = event.target as HTMLInputElement
  picked.value = input.files?.[0] ?? null
  sheet.value = ''
  hasHeader.value = true
  result.value = null
  error.value = null
  if (picked.value && !tableName.value) tableName.value = picked.value.name.toLowerCase().replace(/\..*$/, '').replace(/[^a-z0-9_]/g, '_').slice(0, 255)
  void readPreview()
}
function pickSheet(value: string) {
  sheet.value = value
  void readPreview()
}
const checked = (event: Event) => (event.target as HTMLInputElement).checked
function toggleHeader(event: Event) {
  hasHeader.value = checked(event)
  void readPreview()
}

const list = (text: string) => text.split(',').map((name) => name.trim()).filter(Boolean)
// A header-only CSV file names the columns of an empty table; a name with a comma or quote is quoted.
const csvName = (name: string) => (/[",\r\n]/.test(name) ? `"${name.replace(/"/g, '""')}"` : name)

function request(): { namespace: string; table: string; file: Blob; options: ImportOptions } {
  if (start.value === 'empty') {
    const names = schema.value.map((column) => column.name.trim())
    const columnsSent = schema.value.map((column, index) => ({ name: names[index], iceberg_type: column.type, nullable: !column.required }))
    const table = tableName.value.trim()
    const file = new Blob([`${names.map(csvName).join(',')}\n`], { type: 'text/csv' })
    const options: ImportOptions = { mode: 'create', create_namespace: namespacePick.value === NEW_NAMESPACE, filename: `${table}.csv`, format: 'csv', has_header: true, columns: columnsSent }
    return { namespace: namespace.value, table, file, options }
  }
  const file = picked.value as File
  const shared: ImportOptions = {
    ...(sheet.value ? { sheet: sheet.value } : {}),
    has_header: hasHeader.value,
    ...(list(sortBy.value).length ? { sort_by: list(sortBy.value) } : {}),
    ...(list(lookup.value).length ? { lookup: list(lookup.value) } : {}),
  }
  if (target.value === 'append') {
    const [space, ...rest] = appendTo.value.split('.')
    return { namespace: space, table: rest.join('.'), file, options: { mode: 'append', ...shared } }
  }
  const columnsSent = columns.value.map((column) => ({ name: column.name, iceberg_type: column.type, nullable: !column.required }))
  const options: ImportOptions = { mode: 'create', create_namespace: namespacePick.value === NEW_NAMESPACE, ...shared, columns: columnsSent }
  return { namespace: namespace.value, table: tableName.value.trim(), file, options }
}

/** Sends the import once; an answer that never came may have committed, so it is not sent again. */
async function submit() {
  if (!ready.value) return
  const [ticket, scope] = [lifetime, scopeKey()]
  const sameScope = () => scope === scopeKey()
  const current = () => ticket === lifetime && sameScope() && props.open
  const sent = request()
  busy.value = true
  error.value = null
  try {
    const client = await nodeClientReady(props.nodeId)
    if (!current()) return
    const answer = await importTableFile(props.bucket, sent.namespace, sent.table, sent.file, sent.options, client)
    // The table changed also when the dialog closed meanwhile, so the list is read again.
    if (sameScope()) emit('done')
    if (current()) result.value = answer
  } catch (cause) {
    if (current()) error.value = stepFailure(cause, 'Check the table before you import again.')
  } finally {
    if (current()) busy.value = false
  }
}

function addColumn() {
  schema.value = [...schema.value, { name: '', type: 'string', required: false }]
}

// Another bucket, node or account closes the dialog, so nothing is sent to a bucket left behind.
watch(() => [props.bucket, props.nodeId, sessionEpoch.value], () => {
  if (props.open) emit('update:open', false)
})
watch(() => props.open, (open) => {
  lifetime++
  previewRun++
  if (!open) return
  start.value = props.mode
  target.value = 'create'
  namespacePick.value = props.namespaces[0] ?? NEW_NAMESPACE
  newNamespace.value = ''
  tableName.value = ''
  appendTo.value = ''
  picked.value = null
  sheet.value = ''
  hasHeader.value = true
  sortBy.value = ''
  lookup.value = ''
  preview.value = null
  previewError.value = null
  previewing.value = false
  columns.value = []
  schema.value = [{ name: '', type: 'string', required: false }]
  busy.value = false
  error.value = null
  result.value = null
}, { immediate: true })

const summary = computed(() => (preview.value ? [
  { label: 'Format', value: preview.value.format },
  { label: 'Compression', value: preview.value.compression },
  { label: 'Rows', value: formatCount(preview.value.row_count) },
] : []))
const sampleColumns = computed(() => (preview.value?.columns ?? []).map((column) => ({ name: column.name, data_type: column.arrow_type, nullable: column.nullable })))
const outcome = computed(() => {
  const done = result.value
  if (!done) return ''
  if (!done.created_table) return 'The rows were appended.'
  return done.created_namespace ? 'The namespace and the table were created.' : 'The table was created.'
})
const resultItems = computed(() => (result.value ? [
  { label: 'Table', value: `${result.value.namespace}.${result.value.table}`, mono: true },
  { label: 'Rows imported', value: formatCount(result.value.row_count) },
  { label: 'Snapshot', value: result.value.snapshot_id ?? 'None, the table is empty', mono: Boolean(result.value.snapshot_id) },
  { label: 'Size', value: formatBytes(result.value.bytes) },
] : []))
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-4xl">
      <DialogHeader>
        <DialogTitle :icon="Table2">{{ start === 'empty' ? 'New empty table' : 'Import file' }}</DialogTitle>
        <DialogDescription>An Iceberg table in <span class="font-mono">{{ bucket }}</span>, committed once by the node that holds it.</DialogDescription>
      </DialogHeader>

      <div v-if="!result" class="space-y-4">
        <OptionToggle v-model="start" :options="STARTS" aria-label="Start from" />

        <template v-if="start === 'file'">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">File</span>
            <input
              type="file"
              :accept="ACCEPT"
              aria-label="File to import"
              class="mt-1 block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-xs"
              @change="pick"
            />
          </label>
          <Notice v-if="tooLarge" tone="warning">The file is larger than 32&nbsp;MiB. Upload it to an ordinary bucket and use Ingest files from the table menu.</Notice>
          <Spinner v-if="previewing" show-label label="Reading the file…" />
          <RefusalNote v-if="previewError" :message="previewError" />

          <template v-if="preview">
            <DetailList :items="summary" class="sm:grid-cols-3" />
            <div class="flex flex-wrap items-end gap-4">
              <label v-if="preview.sheets.length > 1" class="block">
                <span class="text-xs font-medium text-muted-foreground">Sheet</span>
                <Select :model-value="sheet" :options="preview.sheets.map((name) => ({ value: name, label: name }))" aria-label="Sheet" class="mt-1 w-56" @update:model-value="pickSheet" />
              </label>
              <label v-if="headerChoice" class="flex items-center gap-2 text-sm">
                <input type="checkbox" class="accent-primary" :checked="hasHeader" aria-label="First row is header" @change="toggleHeader" />
                First row is header
              </label>
            </div>
            <OptionToggle v-model="target" :options="targets" aria-label="Target" />
          </template>
        </template>

        <template v-if="creating && (start === 'empty' || preview)">
          <div class="grid gap-2 sm:grid-cols-3">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Namespace</span>
              <Select v-model="namespacePick" :options="namespaceOptions" aria-label="Namespace" class="mt-1" />
            </label>
            <label v-if="namespacePick === NEW_NAMESPACE" class="block">
              <span class="text-xs font-medium text-muted-foreground">New namespace</span>
              <Input v-model="newNamespace" class="mt-1 font-mono text-xs" placeholder="lab" aria-label="New namespace" :invalid="namespaceProblem ? 'error' : undefined" />
              <span v-if="namespaceProblem" class="mt-1 block text-xs text-destructive">{{ namespaceProblem }}</span>
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Table name</span>
              <Input v-model="tableName" class="mt-1 font-mono text-xs" placeholder="samples" aria-label="Table name" :invalid="tableProblem ? 'error' : undefined" />
              <span v-if="tableProblem" class="mt-1 block text-xs text-destructive">{{ tableProblem }}</span>
            </label>
          </div>
        </template>

        <div v-if="start === 'file' && preview && target === 'append'" class="block">
          <span class="text-xs font-medium text-muted-foreground">Table</span>
          <SearchableSelect v-model="appendTo" :options="tableOptions" placeholder="Pick a table" aria-label="Append to table" class="mt-1" />
          <span v-if="noRows" class="mt-1 block text-xs text-muted-foreground">The file holds no data rows, so there is nothing to append.</span>
        </div>

        <section v-if="start === 'file' && preview && target === 'create'" class="min-w-0">
          <h3 class="type-label mb-1.5">Columns</h3>
          <div class="overflow-x-auto rounded-md border border-border">
            <table class="w-full text-left text-xs" aria-label="Columns">
              <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
                <tr>
                  <th scope="col" class="px-3 py-2 font-medium">Name</th>
                  <th scope="col" class="px-3 py-2 font-medium">Read as</th>
                  <th scope="col" class="px-3 py-2 font-medium">Iceberg type</th>
                  <th scope="col" class="px-3 py-2 font-medium">Required</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="column in columns" :key="column.name" class="border-b border-border-subtle last:border-0">
                  <td class="px-3 py-1.5 font-mono text-foreground">{{ column.name }}</td>
                  <td class="px-3 py-1.5 font-mono">{{ column.arrowType }}</td>
                  <td class="px-3 py-1"><Select v-model="column.type" :options="typeOptions(column.type)" :aria-label="`Type of ${column.name}`" class="h-8 w-40" /></td>
                  <td class="px-3 py-1.5"><input type="checkbox" class="accent-primary" :checked="column.required" :aria-label="`${column.name} is required`" @change="column.required = checked($event)" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="start === 'file' && preview" class="min-w-0 space-y-1.5">
          <h3 class="type-label">Sample rows</h3>
          <ResultGrid :columns="sampleColumns" :rows="preview.sample_rows" label="Sample rows" />
        </section>

        <details v-if="start === 'file' && preview" class="group/more rounded-md border border-border px-3 py-2">
          <summary class="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground">Sorting and lookup columns <ChevronDown class="size-4 shrink-0 transition-transform group-open/more:rotate-180" aria-hidden="true" /></summary>
          <div class="mt-2 grid gap-2 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Sort by columns</span>
              <Input v-model="sortBy" class="mt-1 font-mono text-xs" placeholder="sensor_id, time" aria-label="Sort by columns" />
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Lookup columns</span>
              <Input v-model="lookup" class="mt-1 font-mono text-xs" placeholder="sensor_id" aria-label="Lookup columns" />
            </label>
          </div>
        </details>

        <section v-if="start === 'empty'" class="min-w-0 space-y-2">
          <h3 class="type-label">Columns</h3>
          <div v-for="(column, index) in schema" :key="index" class="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto_auto]">
            <Input v-model="column.name" class="font-mono text-xs" placeholder="sample_id" :aria-label="`Name of column ${index + 1}`" />
            <Select v-model="column.type" :options="typeOptions()" :aria-label="`Type of column ${index + 1}`" />
            <label class="flex items-center gap-2 text-sm">
              <input type="checkbox" class="accent-primary" :checked="column.required" :aria-label="`Column ${index + 1} is required`" @change="column.required = checked($event)" />
              Required
            </label>
            <IconButton v-if="schema.length > 1" :label="`Remove column ${index + 1}`" @click="schema.splice(index, 1)"><X class="h-4 w-4" /></IconButton>
          </div>
          <p v-if="schemaProblem" class="text-xs text-destructive">{{ schemaProblem }}</p>
          <Button variant="outline" size="sm" @click="addColumn"><Plus class="size-3.5" /> Add column</Button>
        </section>

        <RefusalNote v-if="error" :message="error" />
      </div>

      <div v-else class="space-y-3">
        <Notice tone="success">{{ outcome }}</Notice>
        <DetailList :items="resultItems" />
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">{{ result ? 'Close' : 'Cancel' }}</Button></DialogClose>
        <Button v-if="!result" :disabled="!ready" @click="submit">
          {{ busy ? 'Importing…' : start === 'empty' ? 'Create table' : target === 'append' ? 'Append rows' : 'Create table' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
