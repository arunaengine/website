<script setup lang="ts">
// The rows of a table card: sorted by any column, found by a word and turned page by page. A narrow
// card shows the columns that fit and leaves the rest to the large view, so nothing scrolls sideways.
import { computed, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ThingLink from '@/components/assistant/ThingLink.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { keyIn } from '@/lib/assistant/objectLinks'
import { cellText, columnOf, columnsThatFit, compareCells, exactText, isState } from '@/lib/assistant/tableView'
import { thingRoute, type ThingRef } from '@/lib/assistant/thingLinks'
import { stateTone } from '@/lib/stateBadge'
import { stateWord } from '@/lib/terms'
import { ArrowDown, ArrowUp } from '@lucide/vue'

const props = withDefaults(defineProps<{
  columns: string[]
  rows: readonly (readonly unknown[])[]
  /** Set when the rows are about stored objects, so file names link. */
  bucket?: string
  /** What each row is about, so its first cell opens that page. */
  links?: Array<ThingRef | null>
  /** The unit of every column but the first, as a chart hands over its numbers. */
  unit?: string
  large?: boolean
}>(), { bucket: '', links: undefined, unit: '' })
const emit = defineEmits<{ (e: 'enlarge'): void }>()
/** Draws a cell in another way, such as one with a link inside; without content the cell shows its words. */
defineSlots<{ cell?: (props: { row: number; column: number }) => unknown }>()

const PAGE = 10

const box = ref<HTMLElement | null>(null)
const { width } = useElementSize(box)
const sortBy = ref(-1)
const descending = ref(false)
const query = ref('')
const page = ref(1)
const pageSize = ref(PAGE)
watch([query, sortBy, descending, () => props.rows], () => (page.value = 1))

const columns = computed(() => props.columns.map((name, index) => columnOf(name, props.rows.map((row) => row[index]), index > 0 ? props.unit : '')))
const body = computed(() => props.rows.map((row, at) => ({
  row,
  at,
  route: thingRoute(props.links?.[at]?.kind, props.links?.[at]?.id),
  cells: columns.value.map((column, index) => {
    // A cell value is a key inside the table's bucket, never a bucket and a key: splitting it
    // invents a bucket that does not exist.
    const object = props.bucket && typeof row[index] === 'string' ? keyIn(props.bucket, (row[index] as string).trim()) : null
    return { ...cellText(row[index], column, Boolean(object)), object, state: column.kind === 'state' && isState(exactText(row[index])) }
  }),
})))
const found = computed(() => {
  const word = query.value.trim().toLowerCase()
  return word ? body.value.filter((entry) => entry.cells.some((cell) => cell.text.toLowerCase().includes(word) || cell.exact.toLowerCase().includes(word))) : body.value
})
const sorted = computed(() => (sortBy.value < 0 ? found.value : [...found.value].sort((a, b) => compareCells(a.row[sortBy.value], b.row[sortBy.value], descending.value))))
const long = computed(() => props.rows.length > PAGE)
const shown = computed(() => (long.value ? sorted.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : sorted.value))
// A state is a pill, wider than its word.
const fitting = computed(() => (props.large || !width.value
  ? props.columns.length
  : columnsThatFit(props.columns, body.value.map((entry) => entry.cells.map((cell) => (cell.state ? `${stateWord(cell.text)}........` : cell.text))), width.value)))
const more = computed(() => props.columns.length - fitting.value)
// A long name takes a second line in a narrow card, as names often differ only at their end.
const clip = (index: number) => (index === 0 && !props.large && columns.value[0]!.kind === 'text' ? 'line-clamp-2 [overflow-wrap:anywhere]' : '')
const figure = (index: number) => ['number', 'bytes'].includes(columns.value[index]!.kind)

function sort(column: number) {
  if (sortBy.value === column) descending.value = !descending.value
  else {
    sortBy.value = column
    // A number is mostly read from the top, a word from A.
    descending.value = figure(column)
  }
}
</script>

<template>
  <div ref="box" class="min-w-0">
    <div v-if="long" class="pb-2" :class="large ? '' : 'border-b border-border-subtle px-3 pt-2'">
      <Input v-model="query" type="search" placeholder="Find in this table" aria-label="Find in this table" class="h-8 text-[13px]" :class="large ? 'max-w-sm' : ''" />
    </div>
    <div :class="large ? 'overflow-x-auto [overflow-wrap:break-word]' : 'overflow-hidden'">
      <!-- On a phone each row of the large view stands as a small card, so no column hides at the side. -->
      <table class="data-table text-[13px] leading-[18px]!" :class="large ? 'data-table-stack sm:[&_td]:h-9! sm:[&_td]:py-1!' : '[&_td]:h-9! [&_td]:py-1!'">
        <thead>
          <tr>
            <th
              v-for="(column, index) in columns.slice(0, fitting)"
              :key="index"
              :class="figure(index) ? 'num' : ''"
              :aria-sort="sortBy === index ? (descending ? 'descending' : 'ascending') : 'none'"
            >
              <button type="button" class="inline-flex items-center gap-1 whitespace-nowrap rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :class="figure(index) ? 'flex-row-reverse' : ''" :title="`Sort by ${column.name}`" @click="sort(index)">
                {{ column.name }}
                <ArrowDown v-if="sortBy === index && descending" class="size-3 shrink-0" aria-hidden="true" />
                <ArrowUp v-else-if="sortBy === index" class="size-3 shrink-0" aria-hidden="true" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(entry, rowIndex) in shown" :key="rowIndex">
            <td
              v-for="(cell, index) in entry.cells.slice(0, fitting)"
              :key="index"
              :class="[figure(index) ? 'num' : '', index === 0 ? 'text-foreground' : 'text-foreground/85', columns[index]!.kind !== 'text' ? 'whitespace-nowrap' : large ? '' : index === 0 ? 'w-full max-w-0' : 'max-w-[16rem] truncate']"
              :title="cell.exact"
              :data-label="large && index > 0 ? columns[index]!.name : undefined"
            >
              <ObjectLink v-if="cell.object" :bucket="cell.object.bucket" :object-key="cell.object.key" class="text-primary hover:underline" :class="clip(index)">{{ cell.text }}</ObjectLink>
              <ThingLink v-else-if="index === 0 && entry.route" :to="entry.route" class="font-medium text-primary hover:underline" :class="clip(index)">{{ cell.text }}</ThingLink>
              <StatusPill v-else-if="cell.state" :state="stateWord(cell.exact)" :tone="stateTone(cell.exact)" />
              <slot v-else name="cell" :row="entry.at" :column="index"><span v-if="cell.text && clip(index)" :class="clip(index)">{{ cell.text }}</span><template v-else>{{ cell.text }}</template></slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!shown.length" class="px-3 py-4 text-center text-muted-foreground">{{ rows.length ? 'No row matches' : 'No rows' }}</p>
    <div v-if="more" class="border-t border-border-subtle px-3 py-1.5">
      <button type="button" class="text-xs font-medium text-primary hover:underline" data-more-columns @click="emit('enlarge')">{{ more }} more {{ more === 1 ? 'column' : 'columns' }}</button>
    </div>
    <ListPager v-if="long && sorted.length > PAGE" v-model:page="page" v-model:page-size="pageSize" :total="sorted.length" :compact="!large && width < 560" raised class="border-t border-border-subtle" :class="large ? 'px-0!' : 'px-3!'" />
  </div>
</template>
