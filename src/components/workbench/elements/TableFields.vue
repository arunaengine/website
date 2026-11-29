<script setup lang="ts">
// The Table's part of the settings form: the columns it shows, then the order and the limit of its rows.
import { computed } from 'vue'
import type { Fields, Model, Naming } from '../expression'
import { withColumns } from '../edits'
import OrderFields from './OrderFields.vue'
import { columnLabel } from './words'

// `settings` is part of every kind's contract; a Chart reads its type there.
const props = defineProps<{ model: Model; fields: Fields; naming: Naming; settings?: unknown }>()
const emit = defineEmits<{ change: [model: Model] }>()

// Tick boxes for plain columns; summaries, changed columns or groups stay as the expression writes them.
const plain = computed(() => props.model.group === null && (props.model.items ?? []).every((item) => item.kind === 'column' && !item.change))
const shown = computed(() => (props.model.items ? props.model.items.map((item) => (item.kind === 'column' ? item.field : '')) : Object.keys(props.fields)))

function toggle(name: string, on: boolean) {
  const next = on ? [...shown.value, name] : shown.value.filter((entry) => entry !== name)
  emit('change', withColumns(props.model, next, props.fields))
}
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-3">
    <fieldset class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <legend class="mb-1.5 text-sm font-medium">Columns</legend>
      <div v-if="plain" class="flex flex-wrap gap-x-4 gap-y-1.5">
        <label v-for="name in Object.keys(fields)" :key="name" class="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            class="size-4 accent-primary"
            :checked="shown.includes(name)"
            :disabled="shown.length === 1 && shown.includes(name)"
            :data-column="name"
            @change="toggle(name, ($event.target as HTMLInputElement).checked)"
          />
          {{ columnLabel(name, fields, naming) }}
        </label>
      </div>
      <p v-else class="text-sm text-muted-foreground">As the expression writes them.</p>
    </fieldset>
    <OrderFields :model="model" :fields="fields" :naming="naming" @change="(next: Model) => emit('change', next)" />
  </div>
</template>
