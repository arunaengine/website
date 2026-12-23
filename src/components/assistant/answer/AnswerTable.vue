<script setup lang="ts">
// A table a model wrote in Markdown, with the rows of a table card: sorted, searched and paged, the
// numbers at the right and nothing to scroll sideways. A notebook shows it as it is written.
import { computed, ref } from 'vue'
import Papa from 'papaparse'
import InlineText from '@/components/assistant/answer/InlineText'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import TableRows from '@/components/assistant/cards/TableRows.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import { wordsOf, type Inline } from '@/lib/assistant/answer'
import { columnOf } from '@/lib/assistant/tableView'
import { formatCount } from '@/lib/formatCount'
import { Table2 } from '@lucide/vue'

const props = defineProps<{ head: Inline[]; rows: Inline[][]; plain?: boolean }>()

const frame = ref<InstanceType<typeof CardFrame> | null>(null)
const columns = computed(() => props.head.map((cell) => wordsOf(cell).trim()))
const words = computed(() => props.rows.map((row) => columns.value.map((_, index) => wordsOf(row[index] ?? []).trim())))
const csv = computed(() => Papa.unparse([columns.value, ...words.value]))
const title = computed(() => `${formatCount(props.rows.length)} ${props.rows.length === 1 ? 'row' : 'rows'}`)
const numbers = computed(() => columns.value.map((name, index) => ['number', 'bytes'].includes(columnOf(name, words.value.map((row) => row[index])).kind)))
/** A cell with a link, code or other marks; the rest is drawn from its words. */
const marked = (row: number, column: number) => (props.rows[row]?.[column] ?? []).some((token) => token.type !== 'text')
</script>

<template>
  <table v-if="plain" class="data-table w-auto! [&_td]:h-9! [&_td]:py-1!">
    <thead><tr><th v-for="(cell, index) in head" :key="index" :class="numbers[index] ? 'num' : ''"><InlineText :tokens="cell" /></th></tr></thead>
    <tbody><tr v-for="(row, at) in rows" :key="at"><td v-for="(cell, index) in row" :key="index" :class="numbers[index] ? 'num' : ''"><InlineText :tokens="cell" /></td></tr></tbody>
  </table>
  <CardFrame v-else ref="frame" quiet :icon="Table2" :title="title">
    <template #actions><CopyButton :value="csv" label="Copy as CSV" class="size-7!" /></template>
    <TableRows :columns="columns" :rows="words" @enlarge="frame?.enlarge()">
      <template #cell="{ row, column }"><span v-if="marked(row, column)" :class="column ? '' : 'line-clamp-2 [overflow-wrap:anywhere]'"><InlineText :tokens="rows[row]![column]!" /></span></template>
    </TableRows>
    <template #large>
      <TableRows :columns="columns" :rows="words" large>
        <template #cell="{ row, column }"><InlineText v-if="marked(row, column)" :tokens="rows[row]![column]!" /></template>
      </TableRows>
    </template>
  </CardFrame>
</template>
