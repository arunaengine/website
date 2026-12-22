<script setup lang="ts">
// The Datasets query box and its filter row. Both branches below it (browse and
// search) read the same refs, so this surface stays outside them.
import { computed, ref } from 'vue'
import Spinner from '@/components/ui/Spinner.vue'
import DatasetFilters from '@/components/datasets/DatasetFilters.vue'
import type { FilterModel } from '@/components/search/SearchFilterBar.vue'
import { Search } from '@lucide/vue'

const props = defineProps<{
  query: string
  filters: FilterModel
  groupOptions: Array<{ id: string; label: string }>
  busy: boolean
}>()
const emit = defineEmits<{
  (e: 'update:query', value: string): void
  (e: 'update:filters', value: FilterModel): void
}>()

const q = computed({ get: () => props.query, set: (value) => emit('update:query', value) })
const filterModel = computed({ get: () => props.filters, set: (value) => emit('update:filters', value) })

const searchBox = ref<HTMLInputElement | null>(null)
defineExpose({ focus: () => searchBox.value?.focus() })
</script>

<template>
  <!-- One row on a wide screen, with the count and the view of the list at its end; it wraps when it gets tight. -->
  <div class="flex flex-wrap items-start gap-2">
    <div class="relative min-w-0 flex-1 basis-64">
      <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input ref="searchBox" v-model="q" :aria-busy="busy" placeholder="Search datasets and files" aria-label="Search datasets, data, groups and users" class="h-9 w-full rounded-md border border-input bg-field pl-9 pr-10 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring" />
      <Spinner v-if="busy" label="Searching…" class="absolute right-3 top-1/2 -translate-y-1/2 text-primary" />
    </div>
    <DatasetFilters v-model="filterModel" :group-options="groupOptions" />
    <div v-if="$slots.tools" class="flex min-h-9 items-center gap-2 max-sm:w-full max-sm:justify-between sm:ml-2"><slot name="tools" /></div>
  </div>
</template>
