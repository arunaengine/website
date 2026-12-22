<script setup lang="ts">
// The schema, statistics and first rows of one Parquet, Arrow IPC, CSV, TSV or JSON Lines file,
// read by a query worker on the node that holds the bucket. Parquet files also name their row
// groups with each column's range. A query opened here names the file as its table.
import { computed, ref, shallowRef, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import ListPager from '@/components/ui/ListPager.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ResultGrid from '@/components/tables/ResultGrid.vue'
import SqlQueryDialog from '@/components/tables/SqlQueryDialog.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { guard } from '@/composables/useTableExplorer'
import { failureText } from '@/lib/api/client'
import { inspectObject, type InspectReport, type SqlRow } from '@/lib/api/tables'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'

const props = defineProps<{ active: boolean; bucket: string; objectKey: string; nodeId?: string | null; groupId: string | null; versionId?: string | null }>()

const report = ref<InspectReport | null>(null)
const error = ref<string | null>(null)
const scopeKey = () => `${sessionEpoch.value}|${props.bucket}|${props.objectKey}|${props.nodeId ?? ''}|${props.versionId ?? ''}`
const start = guard(() => `${props.active}|${scopeKey()}`)
// The file version the shown answer was read for; a reopened tab shows it again without asking.
let readFor = ''

async function load() {
  const current = start()
  const scope = scopeKey()
  if (scope === readFor && report.value) return
  report.value = null
  error.value = null
  // The file is taken now, before the node's address resolves.
  const [bucket, key, node, version] = [props.bucket, props.objectKey, props.nodeId ?? null, props.versionId ?? null]
  try {
    const client = await nodeClientReady(node)
    if (!current()) return
    const answer = await inspectObject(bucket, { key, versionId: version, rows: ROWS }, client)
    if (!current()) return
    report.value = answer
    readFor = scope
  } catch (cause) {
    if (current()) error.value = failureText(cause)
  }
}
// A closed tab drops the read on its way; an answer for another file never stays shown.
watch(() => [props.active, scopeKey()], () => {
  if (props.active) return void load()
  start()
  if (readFor !== scopeKey()) report.value = null
}, { immediate: true })

const facts = computed(() => {
  const answer = report.value
  if (!answer) return []
  return [
    { label: 'Format', value: answer.format },
    { label: 'Compression', value: answer.compression },
    // Only Parquet files know their row count without a full read; others say so, not a number.
    { label: 'Rows', value: answer.row_count !== null && answer.row_count !== undefined ? formatCount(answer.row_count) : `Not counted for this format; rows are read ${formatCount(ROWS)} at a time` },
    ...(answer.row_groups.length ? [{ label: 'Row groups', value: formatCount(answer.row_groups.length) }] : []),
  ]
})
const columns = computed(() => report.value?.columns ?? [])
const columnPage = ref(1)
const columnSize = ref(10)
const shownColumns = computed(() => columns.value.slice((columnPage.value - 1) * columnSize.value, columnPage.value * columnSize.value))

// One line per row group and column, paged as every long list is.
const ranges = computed(() => (report.value?.row_groups ?? []).flatMap((group, index) =>
  group.columns.map((column) => ({ group: index + 1, rows: group.rows, bytes: group.bytes, ...column }))))
const page = ref(1)
const pageSize = ref(10)
watch(report, () => (page.value = columnPage.value = 1))
const shownRanges = computed(() => ranges.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

// The rows of the file a part at a time: each part is read by offset, of the version shown.
const ROWS = 100
const rowsAt = ref(0)
const partRows = shallowRef<SqlRow[] | null>(null)
const rowsBusy = ref(false)
const rowsError = ref<string | null>(null)
let rowsRead = 0
watch(report, () => {
  rowsRead++
  rowsAt.value = 0
  partRows.value = null
  rowsBusy.value = false
  rowsError.value = null
})
const sample = computed(() => partRows.value ?? report.value?.rows ?? [])
// A full part may have more after it; a known row count says so exactly.
const moreRows = computed(() => {
  const total = report.value?.row_count
  return total !== null && total !== undefined ? rowsAt.value + sample.value.length < Number(total) : sample.value.length >= ROWS
})
async function readRows(offset: number) {
  const id = ++rowsRead
  const scope = scopeKey()
  const [bucket, key, node, version] = [props.bucket, props.objectKey, props.nodeId ?? null, props.versionId ?? null]
  rowsBusy.value = true
  rowsError.value = null
  try {
    const answer = await inspectObject(bucket, { key, versionId: version, offset, rows: ROWS }, await nodeClientReady(node))
    if (id !== rowsRead || scope !== scopeKey()) return
    partRows.value = answer.rows
    rowsAt.value = offset
  } catch (cause) {
    if (id === rowsRead) rowsError.value = failureText(cause)
  } finally {
    if (id === rowsRead) rowsBusy.value = false
  }
}

const queryOpen = ref(false)
const seed = computed(() => ({ alias: 't1', source: { key: props.objectKey, version_id: props.versionId ?? null } }))
</script>

<template>
  <div class="space-y-4">
    <Spinner v-if="!report && !error" show-label label="Reading the file in a query worker…" />
    <RefusalNote v-else-if="error" :message="error" />
    <template v-else-if="report">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <DetailList :items="facts" class="min-w-0 flex-1" />
        <Button variant="outline" size="sm" @click="queryOpen = true">Query this file</Button>
      </div>

      <section class="min-w-0">
        <h3 class="type-label mb-1.5">Columns</h3>
        <div class="overflow-x-auto rounded-md border border-border">
          <table class="w-full text-left text-xs" aria-label="Columns">
            <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
              <tr><th scope="col" class="px-3 py-2 font-medium">Name</th><th scope="col" class="px-3 py-2 font-medium">Type</th><th scope="col" class="px-3 py-2 font-medium">May be empty</th></tr>
            </thead>
            <tbody>
              <tr v-for="column in shownColumns" :key="column.name" class="border-b border-border-subtle last:border-0">
                <td class="px-3 py-1.5 font-mono text-foreground">{{ column.name }}</td>
                <td class="px-3 py-1.5 font-mono">{{ column.data_type }}</td>
                <td class="px-3 py-1.5">{{ column.nullable ? 'Yes' : 'No' }}</td>
              </tr>
            </tbody>
          </table>
          <ListPager v-if="columns.length > 10" v-model:page="columnPage" v-model:page-size="columnSize" :total="columns.length" class="border-t border-border-subtle" />
        </div>
      </section>

      <section v-if="ranges.length" class="min-w-0">
        <h3 class="type-label mb-1.5">Row group statistics</h3>
        <div class="rounded-md border border-border">
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs" aria-label="Row group statistics">
              <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
                <tr>
                  <th scope="col" class="px-3 py-2 text-right font-medium">Group</th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">Rows</th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">Size</th>
                  <th scope="col" class="px-3 py-2 font-medium">Column</th>
                  <th scope="col" class="px-3 py-2 text-right font-medium">Empty values</th>
                  <th scope="col" class="px-3 py-2 font-medium">Smallest</th>
                  <th scope="col" class="px-3 py-2 font-medium">Largest</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="range in shownRanges" :key="`${range.group}-${range.column}`" class="border-b border-border-subtle last:border-0">
                  <td class="px-3 py-1.5 text-right tabular-nums">{{ range.group }}</td>
                  <td class="px-3 py-1.5 text-right tabular-nums">{{ formatCount(range.rows) }}</td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{{ formatBytes(range.bytes) }}</td>
                  <td class="px-3 py-1.5 font-mono text-foreground">{{ range.column }}</td>
                  <td class="px-3 py-1.5 text-right tabular-nums">{{ range.null_count === null || range.null_count === undefined ? 'Not recorded' : formatCount(range.null_count) }}</td>
                  <td class="max-w-[12rem] truncate px-3 py-1.5 font-mono" :title="range.min ?? ''">{{ range.min ?? 'Not recorded' }}</td>
                  <td class="max-w-[12rem] truncate px-3 py-1.5 font-mono" :title="range.max ?? ''">{{ range.max ?? 'Not recorded' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <ListPager v-if="ranges.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="ranges.length" class="border-t border-border-subtle" />
        </div>
      </section>

      <section class="min-w-0">
        <div class="mb-1.5 flex flex-wrap items-center gap-2">
          <h3 class="type-label">{{ rowsAt ? `Rows ${formatCount(rowsAt + 1)} to ${formatCount(rowsAt + sample.length)}` : 'First rows' }}</h3>
          <span class="grow" />
          <Button v-if="rowsAt > 0" variant="outline" size="sm" :disabled="rowsBusy" @click="readRows(Math.max(0, rowsAt - ROWS))">Earlier rows</Button>
          <Button v-if="moreRows" variant="outline" size="sm" :disabled="rowsBusy" @click="readRows(rowsAt + sample.length)">Later rows</Button>
        </div>
        <RefusalNote v-if="rowsError" :message="rowsError" class="mb-1.5" />
        <ResultGrid :columns="columns" :rows="sample" :label="rowsAt ? 'Rows' : 'First rows'" />
      </section>
    </template>
  </div>
  <SqlQueryDialog v-model:open="queryOpen" :bucket="bucket" :node-id="nodeId ?? null" :group-id="groupId" :seed="seed" />
</template>
