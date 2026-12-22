<script setup lang="ts">
// A sample sheet from picked FASTQ files: the mates pair into rows, the user checks names and the
// other columns, and the sheet is written next to the first read on the node that holds it. The
// written version is pinned and bound with the reads it names. A person who may only read in the
// group sees the paired files as a preview, with nothing to edit or write.
import { Table2 } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useS3 } from '@/composables/useS3'
import type { PinnedInput } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { errorMessage } from '@/lib/utils'
import { cellText, checkSheet, delimiterOf, pairReads, sheetColumns, sheetFiles, sheetText, type SheetProblem, type SheetRow } from '@/lib/workflows/sampleSheet'
import { plainName, type FormField } from '@/lib/workflows/schemaForm'

const props = defineProps<{
  open: boolean
  field: FormField
  files: PinnedInput[]
  /** The group whose session writes the sheet. */
  groupId: string
  /** The node the run reads the sheet on, when known; reads held elsewhere name their node. */
  targetNode?: string | null
}>()
const emit = defineEmits<{
  (e: 'update:open', open: boolean): void
  (e: 'bind', sheet: PinnedInput, files: PinnedInput[]): void
}>()

const { sessionEpoch } = useAruna()
const s3 = useS3()
// Groups not known yet claim nothing, as on the launch page.
const roles = useWorkflowGroups()
const group = computed(() => roles.groups.value.find((entry) => entry.group_id === props.groupId) ?? null)
const readOnly = computed(() => Boolean(group.value) && !roles.canWrite(props.groupId))

const columns = computed(() => sheetColumns(props.field.sheetSchema))
const extraColumns = computed(() => columns.value.filter((column) => column.role === 'text'))
const rows = ref<SheetRow[]>([])
const fills = ref<Record<string, string>>({})
const skipped = ref(0)
const path = ref('')
// Until the person changes a cell or leaves a required one blank, blanks get one neutral line.
const edited = ref(false)
const saveError = ref<string | null>(null)
const first = computed(() => rows.value[0]?.first ?? null)

function stamp(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}

// Each opening starts from the picked files again; edits of an earlier opening are not kept.
watch(() => [props.open, props.files] as const, ([open]) => {
  if (!open) return
  const paired = pairReads(props.files)
  rows.value = paired.rows
  fills.value = {}
  edited.value = false
  skipped.value = paired.skipped.length
  const key = paired.rows[0]?.first.key ?? ''
  path.value = `${key.slice(0, key.lastIndexOf('/') + 1)}samplesheet-${stamp()}.csv`
  saveError.value = null
}, { immediate: true })

const { page, pageSize, shown, total, paged } = usePagedList(rows)
const problems = computed(() => checkSheet(rows.value, columns.value))
const blank = (problem: SheetProblem) => problem.row !== null && extraColumns.value.some((column) => column.name === problem.column && column.required && !cellText(rows.value[problem.row!]!, column).trim())
const shownProblems = computed(() => (edited.value ? problems.value : problems.value.filter((problem) => !blank(problem))))
const gaps = computed(() => (edited.value ? [] : [...new Set(problems.value.filter(blank).map((problem) => plainName(problem.column!)))]))
const gapText = computed(() => (gaps.value.length < 2 ? gaps.value.join('') : `${gaps.value.slice(0, -1).join(', ')} and ${gaps.value.at(-1)}`))
const rowNumber = (row: SheetRow) => rows.value.indexOf(row)

function setSample(row: SheetRow, value: string | number) {
  edited.value = true
  row.sample = String(value).trim().replace(/\s+/g, '_')
}
function setCell(row: SheetRow, name: string, value: string | number) {
  edited.value = true
  row.cells = { ...row.cells, [name]: String(value) }
}
// One value for every row that has none yet, column by column; filled rows keep theirs.
function fillColumn(name: string) {
  const value = (fills.value[name] ?? '').trim()
  if (!value) return
  for (const row of rows.value) if (!(row.cells[name] ?? '').trim()) setCell(row, name, value)
}
const choiceOptions = (choices: string[]) => choices.map((choice) => ({ value: choice, label: choice }))
const fileName = (pin: PinnedInput | null) => (pin ? pin.key.split('/').pop() ?? pin.key : '')

const saving = ref(false)
let generation = 0

async function save() {
  const target = first.value
  const key = path.value.trim().replace(/^\/+/, '')
  if (!target || !key || problems.value.length || saving.value) return
  const id = ++generation
  const epoch = sessionEpoch.value
  const current = () => id === generation && epoch === sessionEpoch.value && props.open
  saving.value = true
  saveError.value = null
  try {
    const text = sheetText(rows.value, columns.value, delimiterOf(key), props.targetNode ?? null)
    const node = target.source_node_id ?? null
    const reference = await s3.referenceForNode(node, props.groupId)
    if (!current()) return
    const written = await s3.putTextObject(target.bucket, key, text, delimiterOf(key) === '\t' ? 'text/tab-separated-values' : 'text/csv', node, reference)
    if (!current()) return
    if (!written.versionId) {
      saveError.value = 'The node kept no version of the sheet, so the run could not pin it.'
      return
    }
    emit('bind', { bucket: target.bucket, key, version_id: written.versionId, source_node_id: node }, sheetFiles(rows.value))
    emit('update:open', false)
  } catch (cause) {
    if (current()) saveError.value = errorMessage(cause)
  } finally {
    if (id === generation) saving.value = false
  }
}
</script>

<template>
  <DetailDialog :open="open" fit @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Table2" class="font-sans tracking-normal text-base font-semibold text-foreground">Sample sheet for {{ field.title }}</DialogTitle>
      <DialogDescription class="mt-0.5 text-xs text-muted-foreground">
        {{ formatCount(rows.length) }} {{ rows.length === 1 ? 'row' : 'rows' }} from {{ formatCount(files.length - skipped) }} FASTQ {{ files.length - skipped === 1 ? 'file' : 'files' }}.
        <template v-if="skipped">{{ formatCount(skipped) }} other {{ skipped === 1 ? 'file is' : 'files are' }} left out.</template>
      </DialogDescription>
    </template>
    <div class="space-y-4">
      <div class="overflow-x-auto rounded-md border border-border">
        <table class="data-table">
          <thead>
            <tr>
              <th class="pl-3">Sample</th>
              <th>First read</th>
              <th>Second read</th>
              <th v-for="column in extraColumns" :key="column.name">{{ column.name }}<span v-if="column.required && !readOnly" class="text-destructive" aria-hidden="true"> *</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shown" :key="`${row.first.bucket}/${row.first.key}`">
              <td v-if="readOnly" class="pl-3 font-mono text-xs">{{ row.sample }}</td>
              <td v-else class="pl-3">
                <Input :model-value="row.sample" class="h-8 w-40 font-mono text-xs" :aria-label="`Sample of ${fileName(row.first)}`" @update:model-value="(value: string | number) => setSample(row, value)" />
              </td>
              <td class="max-w-[14rem] truncate font-mono text-xs" :title="`s3://${row.first.bucket}/${row.first.key}`">{{ fileName(row.first) }}</td>
              <td class="max-w-[14rem] truncate font-mono text-xs" :title="row.second ? `s3://${row.second.bucket}/${row.second.key}` : undefined">{{ fileName(row.second) || 'Single-end' }}</td>
              <template v-if="readOnly">
                <td v-for="column in extraColumns" :key="column.name" class="text-xs">
                  <template v-if="cellText(row, column).trim()">{{ cellText(row, column) }}</template>
                  <span v-else class="text-muted-foreground">Not set</span>
                </td>
              </template>
              <td v-for="column in readOnly ? [] : extraColumns" :key="column.name">
                <Select
                  v-if="column.choices"
                  :model-value="row.cells[column.name] ?? column.default ?? ''"
                  :options="choiceOptions(column.choices)"
                  :aria-label="`${column.name} of row ${rowNumber(row) + 1}`"
                  class="h-8 w-36 text-xs"
                  @update:model-value="(value: string) => setCell(row, column.name, value)"
                />
                <Input
                  v-else
                  :model-value="row.cells[column.name] ?? column.default ?? ''"
                  class="h-8 w-36 text-xs"
                  :aria-label="`${column.name} of row ${rowNumber(row) + 1}`"
                  @update:model-value="(value: string | number) => setCell(row, column.name, value)"
                  @blur="edited = edited || (column.required && !cellText(row, column).trim())"
                />
              </td>
            </tr>
          </tbody>
        </table>
        <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />
      </div>
      <p v-if="readOnly" class="text-xs text-muted-foreground" data-sheet-read-only>You may read these files but not write a sample sheet in {{ group?.display_name ?? 'this group' }}.</p>
      <div v-if="!readOnly && rows.length > 1 && extraColumns.length" class="space-y-2" data-fill-columns>
        <div v-for="column in extraColumns" :key="column.name" class="flex flex-wrap items-center gap-2 text-xs">
          <span class="text-muted-foreground">{{ column.name }} for every row without one</span>
          <Select
            v-if="column.choices"
            :model-value="fills[column.name] ?? ''"
            :options="choiceOptions(column.choices)"
            :aria-label="`${column.name} for every row without one`"
            class="h-8 w-36 text-xs"
            @update:model-value="(value: string) => (fills = { ...fills, [column.name]: value })"
          />
          <Input
            v-else
            :model-value="fills[column.name] ?? ''"
            class="h-8 w-36 text-xs"
            :aria-label="`${column.name} for every row without one`"
            @update:model-value="(value: string | number) => (fills = { ...fills, [column.name]: String(value) })"
          />
          <Button v-if="(fills[column.name] ?? '').trim()" variant="outline" size="sm" @click="fillColumn(column.name)">Fill</Button>
        </div>
      </div>
      <p v-if="!readOnly && gaps.length" class="text-xs text-muted-foreground" data-sheet-need>Fill in {{ gapText }} for each row to write the sample sheet.</p>
      <Notice v-if="!readOnly && shownProblems.length" tone="error" :lines="shownProblems.map((problem) => (problem.row === null ? problem.message : `Row ${problem.row + 1}: ${problem.message}`))" />
      <label v-if="!readOnly" class="grid gap-1 text-sm">
        <span class="text-muted-foreground">Write the sheet to</span>
        <span class="flex flex-wrap items-center gap-2">
          <span v-if="first" class="font-mono text-xs text-foreground">s3://{{ first.bucket }}/</span>
          <Input v-model="path" class="h-8 min-w-0 flex-1 font-mono text-xs" aria-label="Sheet path" />
          <NodeLabel v-if="first?.source_node_id" :node-id="first.source_node_id" size="sm" />
        </span>
      </label>
    </div>
    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <Notice v-if="saveError" tone="error" class="mr-auto">{{ saveError }}</Notice>
        <Button variant="ghost" @click="emit('update:open', false)">{{ readOnly ? 'Close' : 'Cancel' }}</Button>
        <Button v-if="!readOnly" :disabled="!first || !path.trim() || problems.length > 0 || saving" @click="save">
          <Spinner v-if="saving" label="Writing" class="text-current" />
          Write and use sheet
        </Button>
      </div>
    </template>
  </DetailDialog>
</template>
