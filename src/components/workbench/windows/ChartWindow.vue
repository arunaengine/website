<script setup lang="ts">
// A Chart on the Desk: bars or points from its source, drawn to the size of the window. A window too low
// for every bar shows the first ones and says so; its full screen shows all. "Show the values" lists what
// it draws, so every value reads without a pointer.
import { computed, ref, watch } from 'vue'
import { Table2 } from '@lucide/vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import { formatCount } from '@/lib/formatCount'
import { formatDateTime } from '@/lib/utils'
import { useElementWindow } from '../element'
import { chartType } from '../elements/chart'
import { GRAY, POINTS_BARE, TONES, chartParts, plotNotes, plotOf, type Plot } from '../elements/plot'
import { useBoxSize } from '../measure'
import ElementTools from '../elements/ElementTools.vue'
import StageNote from '../elements/StageNote.vue'
import BarChart from '../BarChart.vue'
import PointChart from '../PointChart.vue'

const element = useElementWindow('chart')
const { win, view, settings } = element
const listing = ref(false)

const type = computed(() => chartType(settings.value))
const result = computed(() => (view.stage.value.stage === 'shown' ? view.stage.value.result : null))
const partial = computed(() => view.stage.value.stage === 'shown' && view.stage.value.partial)
const drawn = computed<Plot | { error: string } | null>(() => {
  const model = view.checked.value
  if (!result.value || !model || !view.fields.value) return null
  return plotOf(model, result.value, view.fields.value, view.naming.value, type.value)
})
const plot = computed(() => (drawn.value && 'marks' in drawn.value ? drawn.value : null))
const sentence = view.sentence

win.menu.value = [...win.menu.value, { label: 'Show the values', icon: Table2, run: () => (listing.value = true) }]
// A card shows its title and its plot; the source and its file stay in the settings.
watch(sentence, (text) => (win.fallback.value = text || null), { immediate: true })

// The preview of the settings has no height of its own; there every bar shows and points get a fixed one.
const preview = computed(() => win.spec.value.id === 'preview')
const area = ref<HTMLElement | null>(null)
const box = useBoxSize(area)
const ROW = 28
const FOOT = 44
const barRoom = computed(() => (preview.value || win.focused.value ? Infinity : Math.max(1, Math.floor((box.height.value - FOOT) / ROW))))
const shownPlot = computed<Plot | null>(() => {
  const found = plot.value
  if (!found || found.type === 'points' || found.marks.length <= barRoom.value) return found
  return { ...found, marks: found.marks.slice(0, barRoom.value) }
})
const cutBars = computed(() => (plot.value && shownPlot.value && shownPlot.value.marks.length < plot.value.marks.length ? `The first ${formatCount(shownPlot.value.marks.length)} of ${formatCount(plot.value.marks.length)} bars. The full screen shows all.` : ''))
const notes = computed(() => (plot.value ? [...plotNotes(plot.value), cutBars.value].filter(Boolean) : []))
const width = computed(() => Math.max(box.width.value, 200))
// Points fit above the legend and the note; a band last seen keeps its height while it is left out.
const body = ref<HTMLElement | null>(null)
const legendRow = ref<HTMLElement | null>(null)
const noteRow = ref<HTMLElement | null>(null)
const bodyBox = useBoxSize(body)
const legendBox = useBoxSize(legendRow)
const noteBox = useBoxSize(noteRow)
const seen = ref({ legend: 0, note: 0 })
watch([legendBox.height, noteBox.height], ([legend, note]) => (seen.value = { legend: legend || seen.value.legend, note: note || seen.value.note }))
const parts = computed(() => {
  if (preview.value || win.focused.value || shownPlot.value?.type !== 'points' || !bodyBox.height.value) return { legend: true, note: true, ticks: true }
  return chartParts(bodyBox.height.value - 8, shownPlot.value.legend.length ? seen.value.legend : 0, notes.value.length ? seen.value.note : 0)
})
const height = computed(() => (preview.value ? 280 : Math.max(box.height.value, POINTS_BARE)))
const partialLine = computed(() => (view.missing.value.length ? `${view.missing.value.join(', ')} did not answer. The chart shows the rows of the nodes that answered.` : (view.note.value ?? 'Not every row could be read.')))

// ---- Show the values ----
const page = ref(1)
const pageSize = ref(10)
watch(listing, () => (page.value = 1))
const valueRows = computed(() => {
  const found = plot.value
  if (!found) return []
  const legend = new Map(found.legend.map((entry) => [entry.tone, entry.name]))
  return found.marks.map((mark) => ({
    x: typeof mark.x === 'number' ? (found.x.kind === 'date' ? formatDateTime(mark.x) : String(Number(mark.x.toPrecision(6)))) : mark.x || 'No value',
    y: mark.text,
    color: found.legend.length ? (legend.get(mark.tone) ?? '') : '',
  }))
})
const pagedValues = computed(() => (valueRows.value.length > 10 ? valueRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : valueRows.value))
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-chart :data-chart-type="type">
    <template v-if="result">
      <Notice v-if="partial" tone="warning" class="m-3 mb-0" data-partial>{{ partialLine }}</Notice>
      <p v-if="!result.rows.length" class="px-4 py-3 text-sm" data-empty>
        <span class="font-medium">No rows match.</span>
        <span class="block text-xs text-muted-foreground">Change the conditions in the settings.</span>
      </p>
      <div v-else-if="drawn && 'error' in drawn" class="grid gap-1 px-4 py-3" data-stage="unfit">
        <p class="text-sm font-medium">This does not fit a chart of {{ type === 'bars' ? 'bars' : 'points' }}</p>
        <p class="text-xs text-muted-foreground">{{ drawn.error }}</p>
      </div>
      <p v-else-if="plot && !plot.marks.length" class="px-4 py-3 text-sm" data-empty>
        <span class="font-medium">No values to draw.</span>
        <span class="block text-xs text-muted-foreground">The rows that match have no value for an axis.</span>
      </p>
      <div v-else-if="shownPlot" ref="body" class="flex min-h-0 flex-1 flex-col">
        <div ref="area" class="relative min-h-0 min-w-0 px-3 pt-2" :class="preview ? '' : 'flex-1'">
          <div :class="preview ? '' : 'absolute inset-x-3 top-2'">
            <BarChart v-if="shownPlot.type === 'bars'" :plot="shownPlot" :width="width" :label="sentence" />
            <PointChart v-else :plot="shownPlot" :width="width" :height="height" :label="sentence" :ticks="parts.ticks" />
          </div>
        </div>
        <div v-if="(shownPlot.legend.length && parts.legend) || (notes.length && parts.note)" class="grid shrink-0 gap-1 px-4 py-2 text-xs text-muted-foreground" data-legend>
          <div v-if="shownPlot.legend.length && parts.legend" ref="legendRow" class="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span v-for="entry in shownPlot.legend" :key="entry.name" class="inline-flex items-center gap-1.5 text-foreground">
              <span class="inline-block size-2.5 shrink-0 rounded-sm" :style="{ backgroundColor: entry.tone === null ? GRAY : TONES[entry.tone] }" aria-hidden="true" />{{ entry.name }}
            </span>
          </div>
          <div v-if="notes.length && parts.note" ref="noteRow" class="flex flex-wrap gap-x-4 gap-y-1">
            <span v-for="note in notes" :key="note" data-note>{{ note }}</span>
          </div>
        </div>
      </div>
    </template>
    <StageNote v-else-if="view.stage.value.stage !== 'shown'" :stage="view.stage.value" />
  </div>
  <ElementTools :element="element" />
  <Dialog v-model:open="listing">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><Table2 class="size-5 text-muted-foreground" aria-hidden="true" />The values of {{ win.spec.value.title ?? 'this chart' }}</DialogTitle>
        <DialogDescription>{{ sentence }}</DialogDescription>
      </DialogHeader>
      <p v-if="!plot || !valueRows.length" class="text-sm text-muted-foreground">The chart draws no values right now.</p>
      <table v-else class="w-full text-sm" data-values>
        <thead>
          <tr class="border-b text-left text-xs text-muted-foreground">
            <th class="px-3 py-2 font-medium first:pl-0">{{ plot.type === 'bars' ? 'Label' : plot.x.name }}</th>
            <th class="px-3 py-2 text-right font-medium">{{ plot.y.name }}</th>
            <th v-if="plot.legend.length" class="px-3 py-2 font-medium last:pr-0">Color</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in pagedValues" :key="index" class="border-b border-border-subtle last:border-0">
            <td class="break-words px-3 py-1.5 first:pl-0">{{ row.x }}</td>
            <td class="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{{ row.y }}</td>
            <td v-if="plot.legend.length" class="px-3 py-1.5 last:pr-0">{{ row.color }}</td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="valueRows.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="valueRows.length" />
    </DialogContent>
  </Dialog>
</template>
