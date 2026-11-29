<script setup lang="ts">
// The conditions after "where", one row each: the column, the comparison in words, the value and its unit.
import { computed } from 'vue'
import { Plus, X } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { NUMBER_COMPARES, TEXT_COMPARES, UNITS, isBare, type Compare, type Condition, type Fields, type Model, type Naming, type Unit } from '../expression'
import { newCondition, retarget, withCompare, withCondition, withValue } from '../edits'
import { columnLabel } from './words'

const props = defineProps<{ model: Model; fields: Fields; naming: Naming }>()
const emit = defineEmits<{ change: [model: Model] }>()

const COMPARE_WORDS: Record<Compare, string> = {
  '=': 'is',
  '!=': 'is not',
  '<': 'is below',
  '<=': 'is at most',
  '>': 'is above',
  '>=': 'is at least',
  contains: 'contains',
  'starts with': 'starts with',
  'ends with': 'ends with',
  in: 'is one of',
  'not in': 'is none of',
  'is empty': 'is empty',
  'is not empty': 'is not empty',
}
const numeric = (name: string) => ['number', 'bytes', 'minutes'].includes(props.fields[name] ?? '')

// A column of numbers can also be compared without its sign.
const columns = computed(() => Object.keys(props.fields).flatMap((name) => [
  { value: name, label: columnLabel(name, props.fields, props.naming) },
  ...(props.fields[name] === 'number' ? [{ value: `abs:${name}`, label: `Absolute ${props.naming.word(name)}` }] : []),
]))
const compares = (condition: Condition) => (numeric(condition.field) || props.fields[condition.field] === 'date' ? NUMBER_COMPARES : TEXT_COMPARES).map((op) => ({ value: op, label: COMPARE_WORDS[op] }))
const units = Object.keys(UNITS).map((unit) => ({ value: unit, label: unit }))
const valueText = (condition: Condition) => (Array.isArray(condition.value) ? condition.value.join(', ') : String(condition.value ?? ''))

const put = (index: number, condition: Condition | null) => emit('change', withCondition(props.model, index, condition))
function pickColumn(index: number, value: string) {
  const abs = value.startsWith('abs:')
  put(index, retarget(props.model.where[index]!, abs ? value.slice(4) : value, props.fields, abs))
}
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
    <div v-for="(condition, index) in model.where" :key="index" class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2" data-condition>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
        <Select :model-value="condition.abs ? `abs:${condition.field}` : condition.field" :options="columns" aria-label="Column" data-field="condition-column" @update:model-value="(value: string) => pickColumn(index, value)" />
        <Select :model-value="condition.op" :options="compares(condition)" aria-label="Comparison" data-field="condition-compare" @update:model-value="(value: string) => put(index, withCompare(condition, value as Compare, fields))" />
        <div v-if="!isBare(condition.op)" class="flex gap-2">
          <Input
            :model-value="valueText(condition)"
            :placeholder="Array.isArray(condition.value) ? 'Values, separated by commas' : 'Value'"
            aria-label="Value"
            data-field="condition-value"
            @update:model-value="(value: string | number) => put(index, withValue(condition, String(value), fields))"
          />
          <Select
            v-if="fields[condition.field] === 'bytes' && !Array.isArray(condition.value)"
            :model-value="condition.unit ?? 'B'"
            :options="units"
            aria-label="Unit"
            class="w-24 shrink-0"
            @update:model-value="(value: string) => put(index, withValue(condition, valueText(condition), fields, value as Unit))"
          />
        </div>
      </div>
      <IconButton label="Remove this condition" @click="put(index, null)"><X class="size-4" /></IconButton>
    </div>
    <div>
      <Button variant="outline" size="sm" data-field="add-condition" @click="put(model.where.length, newCondition(fields))"><Plus class="size-4" aria-hidden="true" />Add a condition</Button>
    </div>
  </div>
</template>
