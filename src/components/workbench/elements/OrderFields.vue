<script setup lang="ts">
// The order of the rows and how many show, for a Table and for a List.
import { computed } from 'vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { itemText, itemWords, type Fields, type Model, type Naming } from '../expression'
import { orderChoices, withLimit, withOrder } from '../edits'
import { columnLabel } from './words'

const props = defineProps<{ model: Model; fields: Fields; naming: Naming }>()
const emit = defineEmits<{ change: [model: Model] }>()

const choices = computed(() => orderChoices(props.model, props.fields))
const options = computed(() => [
  { value: '', label: 'As it comes' },
  ...choices.value.map((item) => ({
    value: itemText(item),
    label: item.kind === 'column' && !item.change ? columnLabel(item.field, props.fields, props.naming) : itemWords(item, props.naming),
  })),
])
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
  <div class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
    <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
      Order by
      <Select :model-value="ordered" :options="options" aria-label="Order by" data-field="order" @update:model-value="order" />
    </label>
    <label v-if="model.order" class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium">
      Direction
      <Select
        :model-value="model.order.descending ? 'desc' : 'asc'"
        :options="ways"
        aria-label="Direction"
        data-field="direction"
        @update:model-value="(value: string) => emit('change', withOrder(model, model.order!.item, value === 'desc'))"
      />
    </label>
    <label class="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm font-medium" :class="model.order ? '' : 'sm:col-start-3'">
      At most
      <Input :model-value="model.limit ?? ''" inputmode="numeric" placeholder="All rows" aria-label="At most this many rows" data-field="limit" @update:model-value="limit" />
    </label>
  </div>
</template>
