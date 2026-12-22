<script setup lang="ts">
// What people see, below the data it comes from: the chart and its columns, the columns of a table and its filters,
// or the fields and files of an upload form. Each column names its kind.
import { computed, ref } from 'vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import type { ChartType } from '@/lib/applets/spec'
import { FILE_COUNTS, FORM_FIELDS, type LookInput } from '@/lib/applets/steps'
import { acrossFor, CHART_WORDS, grouping, splitsFor, valuesFor, type Column } from '@/lib/applets/table'
import { columnWords } from '@/lib/applets/page'
import { useBuilderPage } from './page'

const { builder, change } = useBuilderPage()
const spec = computed(() => builder.draft.spec)
const table = computed(() => builder.table.value)
const chart = computed(() => spec.value.chart)
const problem = ref<string | null>(null)
const options = (columns: Column[]) => columns.map((column) => ({ value: column.name, label: columnWords(column) }))
const typeOptions = (Object.keys(CHART_WORDS) as ChartType[]).map((value) => ({ value, label: CHART_WORDS[value] }))
const acrossOptions = computed(() => (table.value && chart.value ? options(acrossFor(table.value, chart.value.type)) : []))
const valueOptions = computed(() => (table.value && chart.value ? options(valuesFor(table.value, chart.value.x)) : []))
const splitOptions = computed(() => (table.value && chart.value ? [{ value: '', label: 'No split' }, ...options(splitsFor(table.value, chart.value.x))] : []))
const filterable = computed(() => (table.value ? table.value.columns.filter((column) => grouping(column) && column.name !== chart.value?.x) : []))
const chartFilterOptions = computed(() => [{ value: '', label: 'Nothing' }, ...options(filterable.value)])

async function set(input: LookInput) {
  problem.value = await change('look', input)
}

/** Another kind of chart keeps its columns where they fit, else takes the first that fit. */
function setChart(part: 'type' | 'x' | 'y' | 'split', value: string) {
  if (!chart.value || !table.value) return
  const next = { ...chart.value, [part]: value || null } as { type: ChartType; x: string; y: string; split: string | null }
  if (part === 'type') {
    const across = acrossFor(table.value, next.type).map((column) => column.name)
    if (!across.includes(next.x)) next.x = across.find((name) => name !== next.y) ?? across[0] ?? next.x
    const values = valuesFor(table.value, next.x).map((column) => column.name)
    if (!values.includes(next.y)) next.y = values[0] ?? next.y
  }
  if (next.split === next.x) next.split = null
  void set({ chart: next })
}

function toggle(list: string[], name: string, on: boolean): string[] {
  return on ? [...list, name] : list.filter((entry) => entry !== name)
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="spec.kind === 'chart' && chart && table" class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1 text-xs font-medium text-foreground">Chart<Select :model-value="chart.type" :options="typeOptions" aria-label="Chart" data-builder-chart @update:model-value="(value: string) => setChart('type', value)" /></label>
      <label class="space-y-1 text-xs font-medium text-foreground">
        Across<Select :model-value="chart.x" :options="acrossOptions" aria-label="Across" @update:model-value="(value: string) => setChart('x', value)" />
        <span class="block font-normal text-muted-foreground">{{ chart.type === 'bar' ? 'Text or whole numbers with few values, one bar group each.' : 'Numbers or times.' }}</span>
      </label>
      <label class="space-y-1 text-xs font-medium text-foreground">Value<Select :model-value="chart.y" :options="valueOptions" aria-label="Value" @update:model-value="(value: string) => setChart('y', value)" /></label>
      <label class="space-y-1 text-xs font-medium text-foreground">Split by<Select :model-value="chart.split ?? ''" :options="splitOptions" aria-label="Split by" @update:model-value="(value: string) => setChart('split', value)" /></label>
      <label v-if="filterable.length" class="space-y-1 text-xs font-medium text-foreground">
        People may filter by<Select :model-value="spec.filters[0] ?? ''" :options="chartFilterOptions" aria-label="People may filter by" @update:model-value="(value: string) => set({ filters: value ? [value] : [] })" />
      </label>
    </div>

    <template v-else-if="spec.kind === 'table' && table">
      <fieldset class="space-y-2">
        <legend class="text-xs font-medium text-foreground">Columns</legend>
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          <label v-for="column in table.columns" :key="column.name" class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="spec.columns.includes(column.name)" @change="set({ columns: toggle(spec.columns, column.name, ($event.target as HTMLInputElement).checked) })" />{{ columnWords(column) }}</label>
        </div>
      </fieldset>
      <fieldset v-if="filterable.length" class="space-y-2">
        <legend class="text-xs font-medium text-foreground">People may filter by</legend>
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          <label v-for="column in filterable" :key="column.name" class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="spec.filters.includes(column.name)" @change="set({ filters: toggle(spec.filters, column.name, ($event.target as HTMLInputElement).checked) })" />{{ columnWords(column) }}</label>
        </div>
      </fieldset>
    </template>

    <template v-else-if="spec.kind === 'form' && spec.form">
      <fieldset class="space-y-2">
        <legend class="text-xs font-medium text-foreground">People fill in</legend>
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          <label v-for="field in FORM_FIELDS" :key="field" class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="spec.form.fields.includes(field)" @change="set({ fields: FORM_FIELDS.filter((entry) => (entry === field ? ($event.target as HTMLInputElement).checked : spec.form!.fields.includes(entry))) })" />{{ field }}</label>
        </div>
      </fieldset>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Files per upload<Select :model-value="String(spec.form.files)" :options="Object.entries(FILE_COUNTS).map(([value, label]) => ({ value, label }))" aria-label="Files per upload" @update:model-value="(value: string) => set({ files: Number(value) })" /></label>
      </div>
    </template>
    <Notice v-if="problem" tone="error" role="alert">{{ problem }}</Notice>
  </div>
</template>
