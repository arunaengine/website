<script setup lang="ts">
// A Number on the Desk: one value from its source, or "Not known" while a node does not answer.
// Where the window has no room for everything, it shows less (elements/fit.ts): the sentence goes first,
// then the line under the value shortens; the value and a line that guards against misreading stay.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Spinner from '@/components/ui/Spinner.vue'
import { columnWriter, numberText, useElementWindow } from '../element'
import ElementTools from '../elements/ElementTools.vue'
import { fitNumber, missingLines, type NumberFit } from '../elements/fit'

const element = useElementWindow('number')
const { win, view, settings } = element

const HEADS = { unreadable: 'Cannot be read', unfit: 'Does not fit', unavailable: 'Not known' }

/** What the Number says in every stage: the value or a word in its place, and the line under it. */
const said = computed(() => {
  const stage = view.stage.value
  if (stage.stage === 'loading') return null
  if (stage.stage !== 'shown') return { value: HEADS[stage.stage], word: true, line: stage.message, short: stage.message, least: stage.message, guard: true }
  if (stage.partial) {
    const lines = view.missing.value.length ? missingLines(view.missing.value) : { full: view.note.value ?? 'Not every row could be read.', short: 'Not every row could be read.', least: 'Not every row read' }
    return { value: 'Not known', word: true, line: lines.full, short: lines.short, least: lines.least, guard: true }
  }
  const column = stage.result.columns[0]!
  const value = stage.result.rows[0]?.[0] ?? null
  if (value === null) return { value: 'No value', word: true, line: 'No row has a value to work it out from.', short: 'No row has a value.', least: 'No row has a value.', guard: false }
  const item = view.checked.value?.items?.[0]
  const counted = item?.kind === 'summary' && (item.summary === 'count' || item.summary === 'distinct')
  return { value: counted ? numberText(value, column.type, true) : columnWriter(column.type, [value])(value), word: false, line: null, short: null, least: null, guard: false }
})
const sentence = computed(() => (!win.spec.value.title || settings.value.caption === true ? view.sentence.value : ''))

// The parts are measured in a hidden copy at the same width, so what shows never decides what fits.
const root = ref<HTMLElement | null>(null)
const sizer = ref<HTMLElement | null>(null)
const fit = ref<NumberFit>({ line: 'full', sentence: true, scroll: false })
function measure() {
  const area = root.value?.parentElement
  const copy = sizer.value
  if (!area || !copy || !said.value) return
  const bounded = ['auto', 'scroll', 'hidden'].includes(getComputedStyle(area).overflowY)
  const height = (part: string) => (copy.querySelector<HTMLElement>(`[data-part="${part}"]`)?.offsetHeight ?? null)
  fit.value = fitNumber(bounded ? area.clientHeight : Infinity, {
    value: height('value') ?? 0,
    line: height('line'),
    shortLine: height('short'),
    leastLine: height('least'),
    guard: said.value.guard,
    sentence: height('sentence'),
    gap: 4,
    padding: 8,
  })
}
let observer: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(() => measure())
  if (root.value?.parentElement) observer.observe(root.value.parentElement)
  if (sizer.value) observer.observe(sizer.value)
  measure()
})
onBeforeUnmount(() => observer?.disconnect())
watch([said, sentence], () => void nextTick(measure))

// A sentence with no room in the body moves to the title row of a window without a title of its own.
watch([() => fit.value.sentence, sentence, () => win.spec.value.title], ([room, text, title]) => {
  win.fallback.value = !title && text && !room ? text : null
}, { immediate: true })

const line = computed(() => (!said.value || fit.value.line === null ? '' : said.value[fit.value.line === 'full' ? 'line' : fit.value.line]))
</script>

<template>
  <div ref="root" class="relative grid grid-cols-[minmax(0,1fr)] gap-1 px-4 pb-1.5 pt-0.5" data-number>
    <Spinner v-if="!said" label="Loading" show-label />
    <template v-else>
      <p :class="said.word ? 'font-display text-2xl font-semibold' : 'font-display text-3xl font-semibold tabular-nums'" :data-value="said.value === 'Not known' ? 'unknown' : said.word ? 'word' : ''">{{ said.value }}</p>
      <p v-if="line" class="text-xs text-muted-foreground" :data-stage="view.stage.value.stage" data-line>{{ line }}</p>
      <p v-if="sentence && fit.sentence" class="text-xs text-muted-foreground" data-caption>{{ sentence }}</p>
    </template>
    <div class="invisible pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden" aria-hidden="true">
      <div ref="sizer" class="grid grid-cols-[minmax(0,1fr)] px-4">
        <p v-if="said" data-part="value" :class="said.word ? 'font-display text-2xl font-semibold' : 'font-display text-3xl font-semibold'">{{ said.value }}</p>
        <p v-if="said?.line" data-part="line" class="text-xs">{{ said.line }}</p>
        <p v-if="said?.short" data-part="short" class="text-xs">{{ said.short }}</p>
        <p v-if="said?.least" data-part="least" class="text-xs">{{ said.least }}</p>
        <p v-if="sentence" data-part="sentence" class="text-xs">{{ sentence }}</p>
      </div>
    </div>
  </div>
  <ElementTools :element="element" />
</template>
