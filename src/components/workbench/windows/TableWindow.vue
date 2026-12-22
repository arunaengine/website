<script setup lang="ts">
// A Table on the Desk: the rows of its source with the chosen columns, order and limit. On the Desk it
// shows the rows that fit and says "3 of 6 rows" beside its title; its full screen and the preview show
// every row with the pager. Long text wraps and long IDs shorten in the middle, so it never scrolls sideways.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import { formatCount } from '@/lib/formatCount'
import { truncateMiddle } from '@/lib/utils'
import { columnWriter, useElementWindow } from '../element'
import { itemWords } from '../expression'
import ElementTools from '../elements/ElementTools.vue'
import StageNote from '../elements/StageNote.vue'
import { missingLines, rowsThatFit } from '../elements/fit'

const element = useElementWindow('table')
const { win, view, settings } = element
watch(() => view.naming.value.label, (label) => (win.fallback.value = label), { immediate: true })

const result = computed(() => (view.stage.value.stage === 'shown' ? view.stage.value.result : null))
const partial = computed(() => view.stage.value.stage === 'shown' && view.stage.value.partial)
const headers = computed(() => {
  const model = view.checked.value
  if (!result.value || !model) return []
  const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  if (!model.items) return result.value.columns.map((column) => upper(view.naming.value.word(column.name)))
  return model.items.map((item) => upper(itemWords(item, view.naming.value)))
})
// A long ID or path shortens in the middle, so a narrow window wraps at spaces and never scrolls sideways.
const shorten = (text: string) => (text.length > 40 && !/\s/.test(text) ? truncateMiddle(text, 18, 18) : text)
const numeric = (type: string) => type === 'number' || type === 'bytes' || type === 'minutes'
const writers = computed(() => (result.value ? result.value.columns.map((column, index) => columnWriter(column.type, result.value!.rows.map((row) => row[index] ?? null))) : []))
const rowsWord = (n: number) => `${formatCount(n)} ${n === 1 ? 'row' : 'rows'}`

// The full screen and a preview, whose frame grows, show every row with the pager; a window shows what fits.
const root = ref<HTMLElement | null>(null)
const body = ref<HTMLTableSectionElement | null>(null)
const bounded = ref(true)
const full = computed(() => win.focused.value || !bounded.value)
const page = ref(1)
const pageSize = ref(10)
watch(() => settings.value.expr, () => (page.value = 1))
/** Rows of the window when it is not full: null while it measures, so every row renders once. */
const fitted = ref<number | null>(null)
const MEASURED = 100
/** The least width of a window, in px, whose title row has room for "3 of 6 rows" beside the title. */
const ROOMY = 420
const rows = computed(() => {
  const all = result.value?.rows ?? []
  if (full.value) return all.length > 10 ? all.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : all
  return all.slice(0, fitted.value ?? MEASURED)
})
const cut = computed(() => !full.value && fitted.value !== null && fitted.value < (result.value?.rows.length ?? 0))

let measuring = 0
async function measure() {
  const area = root.value?.parentElement
  if (!area) return
  bounded.value = ['auto', 'scroll', 'hidden'].includes(getComputedStyle(area).overflowY)
  roomy.value = area.clientWidth >= ROOMY
  if (full.value) return
  const run = ++measuring
  fitted.value = null
  await nextTick()
  if (run !== measuring || !root.value || !body.value) return
  const top = body.value.getBoundingClientRect().top
  const bottoms = [...body.value.rows].map((row) => row.getBoundingClientRect().bottom - top)
  const room = area.clientHeight - (root.value.offsetHeight - body.value.offsetHeight)
  fitted.value = rowsThatFit(room, bottoms).rows
}
let observer: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && root.value?.parentElement) {
    observer = new ResizeObserver(() => void measure())
    observer.observe(root.value.parentElement)
  }
  void measure()
})
onBeforeUnmount(() => observer?.disconnect())
watch([result, () => win.focused.value], () => void measure())

// "3 of 6 rows" beside the title. A phone hides that line and a narrow window would cut it, so the foot says it there.
const wide = useMediaQuery('(min-width: 640px)')
const roomy = ref(true)
const aside = computed(() => cut.value && roomy.value && wide.value)
watch([cut, fitted, result, aside], () => {
  win.subtitle.value = aside.value ? `${formatCount(fitted.value!)} of ${rowsWord(result.value!.rows.length)}` : null
}, { immediate: true })
// One count of rows per window: beside the title when the window cuts its rows, else in the foot.
const foot = computed(() => {
  const found = result.value
  if (!found || aside.value) return ''
  if (cut.value) return `${formatCount(fitted.value!)} of ${rowsWord(found.rows.length)} shown`
  const shownRows = found.rows.length < found.count ? `${formatCount(found.rows.length)} of ${rowsWord(found.count)}` : rowsWord(found.count)
  return found.matched < found.total && view.checked.value?.group === null ? `${shownRows}, from ${formatCount(found.total)}` : shownRows
})
const partialLine = computed(() => (view.missing.value.length ? `${missingLines(view.missing.value).full} These are the rows of the nodes that answered.` : (view.note.value ?? '')))
</script>

<template>
  <div ref="root" class="grid min-w-0 grid-cols-[minmax(0,1fr)]" data-table>
    <template v-if="result">
      <Notice v-if="partial" tone="warning" class="m-3 mb-0" data-partial>{{ partialLine }}</Notice>
      <p v-if="!result.rows.length" class="px-4 py-3 text-sm" data-empty>
        <template v-if="view.checked.value?.where.length">
          <span class="font-medium">No rows match.</span>
          <span class="block text-xs text-muted-foreground">Change the conditions in the settings.</span>
        </template>
        <span v-else class="font-medium">There are no {{ view.naming.value.unit[1] }} yet.</span>
      </p>
      <table v-else class="w-full text-sm">
        <thead>
          <tr class="border-b text-left text-xs text-muted-foreground">
            <th v-for="(name, index) in headers" :key="index" class="px-3 py-2 font-medium first:pl-4 last:pr-4" :class="numeric(result.columns[index]!.type) ? 'text-right' : ''">{{ name }}</th>
          </tr>
        </thead>
        <tbody ref="body">
          <tr v-for="(row, at) in rows" :key="at" class="border-b border-border-subtle last:border-0">
            <td
              v-for="(cell, index) in row"
              :key="index"
              class="px-3 py-1.5 align-top first:pl-4 last:pr-4"
              :class="numeric(result.columns[index]!.type) ? 'whitespace-nowrap text-right tabular-nums' : 'break-words'"
            >{{ shorten(writers[index]!(cell)) }}</td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="full && result.rows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="result.rows.length" />
      <p v-if="foot" class="px-4 py-2 text-xs text-muted-foreground" data-foot>{{ foot }}</p>
    </template>
    <StageNote v-else-if="view.stage.value.stage !== 'shown'" :stage="view.stage.value" />
  </div>
  <ElementTools :element="element" />
</template>
