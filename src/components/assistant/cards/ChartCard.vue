<script setup lang="ts">
// A chart the assistant asked to show. Its large view has room for every label, reads as a table too
// and is copied or saved as a picture or as its numbers.
import { computed, ref } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import SaveMenu, { type SaveChoice } from '@/components/assistant/cards/SaveMenu.vue'
import TableRows from '@/components/assistant/cards/TableRows.vue'
import MiniChart from '@/components/ui/MiniChart.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import { saveBlob } from '@/composables/useKeyedRead'
import { chartCsv, chartRows } from '@/lib/charts/numbers'
import { chartPicture, fileStem, pngOf } from '@/lib/charts/picture'
import type { ChartData, ChartKind, ChartSeries } from '@/lib/charts/scene'
import { toneOf } from '@/lib/charts/tones'
import { copyToClipboard } from '@/lib/utils'
import { ChartArea, ChartColumn, ChartLine, ChartPie, ChartScatter, Table2 } from '@lucide/vue'

const props = defineProps<{ title: string; chart: ChartKind; labels: string[]; series: ChartSeries[]; unit?: string; stacked?: boolean; xLabel?: string; yLabel?: string }>()

const ICONS = { bar: ChartColumn, line: ChartLine, area: ChartArea, points: ChartScatter, pie: ChartPie }
const icon = computed(() => ICONS[props.chart] ?? ChartColumn)
const data = computed<ChartData>(() => ({ title: props.title, chart: props.chart, labels: props.labels, series: props.series, unit: props.unit, stacked: props.stacked, xLabel: props.xLabel, yLabel: props.yLabel }))

const view = ref('chart')
const views = computed(() => [{ value: 'chart', label: 'Chart', icon: icon.value }, { value: 'table', label: 'Table', icon: Table2 }])
const numbers = computed(() => chartRows(data.value))
const rows = computed(() => numbers.value.rows.map((row) => row.map((cell, index) => (index === 0 ? cell.text : cell.value))))

const drawn = ref<InstanceType<typeof MiniChart> | null>(null)
function picture(): string {
  const now = drawn.value?.picture()
  if (!now?.svg) throw new Error('The chart is not drawn yet.')
  return chartPicture(now.svg, { title: props.title, beside: now.beside, legend: now.legend.map(({ name, tone, value }) => ({ name, value, color: toneOf(tone).color, striped: toneOf(tone).striped, ...(now.lines ? { dash: toneOf(tone).dash } : {}) })) })
}
const png = () => pngOf(picture())
const csv = () => chartCsv(data.value)

const choices = computed<SaveChoice[]>(() => [
  ...(view.value === 'chart'
    ? [
        { label: 'PNG image', run: async () => saveBlob(await png(), `${fileStem(props.title)}.png`) },
        { label: 'SVG image', run: () => saveBlob(new Blob([picture()], { type: 'image/svg+xml' }), `${fileStem(props.title)}.svg`) },
      ]
    : []),
  { label: view.value === 'chart' ? 'CSV table' : 'Save as CSV', run: () => saveBlob(new Blob([csv()], { type: 'text/csv' }), `${fileStem(props.title)}.csv`) },
])

// The picture is handed over as a promise, as some browsers allow the clipboard only right after the click.
const copy = () => (view.value === 'table' ? copyToClipboard(csv()) : navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]))
</script>

<template>
  <CardFrame :icon="icon" :title="title">
    <div class="px-3 py-3"><MiniChart :data="data" /></div>
    <template #large-actions>
      <OptionToggle v-model="view" :options="views" aria-label="Show as" class="max-sm:flex-[1_0_100%]! max-sm:[&>*]:flex-1" />
      <SaveMenu :choices="choices" :copy="copy" :copy-label="view === 'table' ? 'Copy the numbers' : 'Copy the picture'" />
    </template>
    <template #large>
      <MiniChart v-if="view === 'chart'" ref="drawn" :data="data" large />
      <TableRows v-else :columns="numbers.columns" :rows="rows" :unit="unit || 'count'" large />
    </template>
  </CardFrame>
</template>
