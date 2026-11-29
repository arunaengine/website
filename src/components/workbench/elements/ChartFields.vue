<script setup lang="ts">
// The Chart's part of the settings form: bars or points, what goes across and upward (or the label and
// the length of a bar), the color of the marks, and the order and number of rows. Every choice names a
// column in words; the expression keeps its real name.
import { computed, ref } from 'vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import type { ElementSettings } from '../element'
import { SUMMARIES, SUMMARY_WORDS, itemText, itemWords, printExpression, type Fields, type Item, type Model, type Naming, type Summary } from '../expression'
import { orderChoices, withLimit, withOrder } from '../edits'
import ConditionRows from './ConditionRows.vue'
import { FUNCTIONS, chartType, functionOf, offersPoints, shapeOf, summaryFields, switchType, withAxis, withColor, withColorWhen, withGroup, withValue, type ChartType } from './chart'
import { columnLabel } from './words'

const props = defineProps<{ model: Model; fields: Fields; naming: Naming; settings?: unknown }>()
const emit = defineEmits<{ change: [model: Model]; options: [patch: Record<string, unknown>] }>()

const numeric = (name: string) => ['number', 'bytes', 'minutes'].includes(props.fields[name] ?? '')
const type = computed<ChartType>(() => chartType((props.settings ?? {}) as ElementSettings))
const bars = computed(() => type.value === 'bars')
const shape = computed(() => shapeOf(props.model))
const names = computed(() => Object.keys(props.fields))
const option = (name: string) => ({ value: name, label: columnLabel(name, props.fields, props.naming) })

// ---- Bars or points ----

const refusal = ref<string | null>(null)
const types = computed(() => [...(offersPoints(props.fields) || type.value === 'points' ? [{ value: 'points', label: 'Points' }] : []), { value: 'bars', label: 'Bars' }])
// One emit holds the type and the expression, so neither overwrites the other.
function pickType(value: string) {
  const next = switchType(value as ChartType, props.model, props.fields, props.naming.label)
  refusal.value = next ? null : value === 'points' ? 'Points need two columns with numbers, or a date and a number. This source has none such.' : 'This source has no column to label bars with.'
  if (next) emit('options', { type: value, expr: printExpression(next) })
}

// ---- A count, a total or the like per group ----

const summaries = computed(() => SUMMARIES.filter((summary) => summary === 'count' || summary === 'distinct' || names.value.some(numeric)).map((summary) => ({ value: summary, label: SUMMARY_WORDS[summary] })))
const summaryColumns = (summary: Summary) => summaryFields(summary, props.fields).map(option)
const regroup = (group: string) => emit('change', withGroup(props.model, group))
const summarize = (summary: Summary, field: string | null) => emit('change', withValue(props.model, summary, field, props.fields))

// ---- Two plain columns ----

const labels = computed(() => names.value.map(option))
const acrossColumns = computed(() => names.value.filter((name) => numeric(name) || props.fields[name] === 'date').map(option))
const upwardColumns = computed(() => names.value.filter(numeric).map(option))

const place = (at: 0 | 1, field: string, written: string) => emit('change', withAxis(props.model, at, field, written, type.value, props.fields))

// ---- Color ----

const colorItem = computed(() => (shape.value?.shape === 'plain' ? shape.value.color : null))
const colorValue = computed(() => (!colorItem.value ? '' : colorItem.value.kind === 'match' ? '?' : `column:${colorItem.value.field}`))
const colors = computed(() => [
  { value: '', label: 'One color' },
  ...names.value.filter((name) => props.fields[name] === 'text').map((name) => ({ value: `column:${name}`, label: `By ${props.naming.word(name)}` })),
  { value: '?', label: 'Rows that match conditions' },
])
const pickColor = (value: string) => emit('change', withColor(props.model, value, props.fields))
// The conditions of the color are edited as the conditions after "where" are, in a model of their own.
const colorModel = computed<Model>(() => ({ ...props.model, where: colorItem.value?.kind === 'match' ? colorItem.value.conditions : [] }))
const recolor = (changed: Model) => emit('change', withColorWhen(props.model, changed.where))

// ---- Order and limit ----

const choices = computed(() => orderChoices(props.model, props.fields))
const orderLabel = (item: Item) => {
  if (bars.value && shape.value?.shape === 'grouped' && itemText(item) === itemText(shape.value.value)) return 'Bar length'
  if (item.kind === 'column' && !item.change) return columnLabel(item.field, props.fields, props.naming)
  const words = itemWords(item, props.naming)
  return words.charAt(0).toUpperCase() + words.slice(1)
}
const orders = computed(() => [{ value: '', label: 'As it comes' }, ...choices.value.map((item) => ({ value: itemText(item), label: orderLabel(item) }))])
const ordered = computed(() => (props.model.order ? itemText(props.model.order.item) : ''))
const dated = computed(() => {
  const item = props.model.order?.item
  return item?.kind === 'column' && !item.change && props.fields[item.field] === 'date'
})
const ways = computed(() => (dated.value ? [{ value: 'asc', label: 'Oldest first' }, { value: 'desc', label: 'Newest first' }] : [{ value: 'asc', label: 'Smallest first' }, { value: 'desc', label: 'Largest first' }]))
function order(value: string) {
  const item = choices.value.find((entry) => itemText(entry) === value) ?? null
  emit('change', withOrder(props.model, item, props.model.order?.descending ?? false))
}
function limit(value: string | number) {
  const text = String(value).trim()
  if (text !== '' && !/^\d+$/.test(text)) return
  emit('change', withLimit(props.model, text === '' ? null : Number(text)))
}
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-3" data-chart-fields>
    <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium sm:max-w-[50%]">
      Kind
      <Select :model-value="type" :options="types" aria-label="Kind of chart" data-field="chart-type" @update:model-value="pickType" />
      <span v-if="refusal" class="text-xs font-normal text-destructive">{{ refusal }}</span>
    </label>

    <div v-if="shape?.shape === 'grouped'" class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
      <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
        Group by
        <Select :model-value="shape.group" :options="labels" aria-label="Group by" data-field="chart-group" @update:model-value="regroup" />
      </label>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <span class="text-sm font-medium">{{ bars ? 'Length' : 'Upward' }}</span>
        <div class="grid grid-cols-[minmax(0,1fr)] gap-2" :class="shape.value.summary !== 'count' ? 'sm:grid-cols-2' : ''">
          <Select :model-value="shape.value.summary" :options="summaries" :aria-label="bars ? 'What each bar shows' : 'What goes upward'" data-field="chart-summary" @update:model-value="(value: string) => summarize(value as Summary, shape?.shape === 'grouped' ? shape.value.field : null)" />
          <Select
            v-if="shape.value.summary !== 'count'"
            :model-value="shape.value.field ?? ''"
            :options="summaryColumns(shape.value.summary)"
            aria-label="Of the column"
            data-field="chart-summary-column"
            @update:model-value="(value: string) => shape?.shape === 'grouped' && summarize(shape.value.summary, value)"
          />
        </div>
      </div>
    </div>

    <template v-else-if="shape?.shape === 'plain'">
      <div class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <span class="text-sm font-medium">{{ bars ? 'Label' : 'Across' }}</span>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-2" :class="!bars && numeric(shape.x.field) ? 'sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : ''">
            <Select :model-value="shape.x.field" :options="bars ? labels : acrossColumns" :aria-label="bars ? 'Column for the labels' : 'Column across'" data-field="chart-x" @update:model-value="(value: string) => place(0, value, shape?.shape === 'plain' ? functionOf(shape.x) : '')" />
            <Select v-if="!bars && numeric(shape.x.field)" :model-value="functionOf(shape.x)" :options="FUNCTIONS" aria-label="Function across" data-field="chart-x-function" @update:model-value="(value: string) => shape?.shape === 'plain' && place(0, shape.x.field, value)" />
          </div>
        </div>
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <span class="text-sm font-medium">{{ bars ? 'Length' : 'Upward' }}</span>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Select :model-value="shape.y.field" :options="upwardColumns" :aria-label="bars ? 'Column for the length' : 'Column upward'" data-field="chart-y" @update:model-value="(value: string) => place(1, value, shape?.shape === 'plain' ? functionOf(shape.y) : '')" />
            <Select :model-value="functionOf(shape.y)" :options="FUNCTIONS" :aria-label="bars ? 'Function for the length' : 'Function upward'" data-field="chart-y-function" @update:model-value="(value: string) => shape?.shape === 'plain' && place(1, shape.y.field, value)" />
          </div>
        </div>
      </div>
      <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium sm:max-w-[50%]">
        Color
        <Select :model-value="colorValue" :options="colors" aria-label="Color by" data-field="chart-color" @update:model-value="pickColor" />
      </label>
      <div v-if="colorItem?.kind === 'match'" class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <span class="text-sm font-medium">Colored when</span>
        <ConditionRows :model="colorModel" :fields="fields" :naming="naming" @change="recolor" />
      </div>
    </template>

    <p v-else class="text-sm text-muted-foreground">Columns as the expression writes them.</p>

    <div class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
      <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
        Order by
        <Select :model-value="ordered" :options="orders" aria-label="Order by" data-field="order" @update:model-value="order" />
      </label>
      <label v-if="model.order" class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
        Direction
        <Select :model-value="model.order.descending ? 'desc' : 'asc'" :options="ways" aria-label="Direction" data-field="direction" @update:model-value="(value: string) => emit('change', withOrder(model, model.order!.item, value === 'desc'))" />
      </label>
      <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium" :class="model.order ? '' : 'sm:col-start-3'">
        At most
        <Input :model-value="model.limit ?? ''" inputmode="numeric" placeholder="All rows" aria-label="At most this many rows" data-field="limit" @update:model-value="limit" />
      </label>
    </div>
  </div>
</template>
