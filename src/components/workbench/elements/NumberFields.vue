<script setup lang="ts">
// The Number's part of the settings form: what it works out, and of which column.
import { computed } from 'vue'
import Select from '@/components/ui/Select.vue'
import { SUMMARIES, SUMMARY_WORDS, type Fields, type Model, type Naming, type Summary } from '../expression'
import { withSummary } from '../edits'
import { columnLabel } from './words'

// `settings` is part of every kind's contract; a Chart reads its type there.
const props = defineProps<{ model: Model; fields: Fields; naming: Naming; settings?: unknown }>()
const emit = defineEmits<{ change: [model: Model] }>()

const numeric = (name: string) => ['number', 'bytes', 'minutes'].includes(props.fields[name] ?? '')
const item = computed(() => (props.model.items?.[0]?.kind === 'summary' ? props.model.items[0] : null))
// A source without a column of numbers offers the counts only.
const summaries = computed(() => SUMMARIES.filter((summary) => summary === 'count' || summary === 'distinct' || Object.keys(props.fields).some((name) => numeric(name) || ((summary === 'min' || summary === 'max') && props.fields[name] === 'date'))))
const columns = computed(() => {
  const summary = item.value?.summary
  return Object.keys(props.fields)
    .filter((name) => summary === 'distinct' || numeric(name) || ((summary === 'min' || summary === 'max') && props.fields[name] === 'date'))
    .map((name) => ({ value: name, label: columnLabel(name, props.fields, props.naming) }))
})
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
    <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
      Shows
      <Select
        :model-value="item?.summary ?? 'count'"
        :options="summaries.map((summary) => ({ value: summary, label: SUMMARY_WORDS[summary] }))"
        aria-label="What it shows"
        data-field="summary"
        @update:model-value="(value: string) => emit('change', withSummary(model, value as Summary, item?.field ?? null, fields))"
      />
    </label>
    <label v-if="item && item.summary !== 'count'" class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
      Of the column
      <Select
        :model-value="item.field ?? ''"
        :options="columns"
        aria-label="Of the column"
        data-field="summary-column"
        @update:model-value="(value: string) => emit('change', withSummary(model, item!.summary, value, fields))"
      />
    </label>
  </div>
</template>
