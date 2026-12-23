<script setup lang="ts">
// The Data-style pager under a long list: "1-10 of 33", rows per page and the pages.
import { computed } from 'vue'
import Pagination from '@/components/ui/Pagination.vue'
import Select from '@/components/ui/Select.vue'
import { formatCount } from '@/lib/formatCount'

// `partial`: a node did not answer, so the list holds the rows read and the whole number is not known.
// `more`: there is a next page, but the node does not say how many rows there are.
// `compact`: a narrow card keeps the range and the pages; `raised`: inside the assistant or its dialogs.
const props = defineProps<{ page: number; pageSize: number; total: number; partial?: boolean; more?: boolean; compact?: boolean; raised?: boolean }>()
const emit = defineEmits<{ (e: 'update:page', value: number): void; (e: 'update:pageSize', value: number): void }>()

// A list may start with a size of its own, such as five rows on a phone.
const sizes = computed(() => [...new Set([props.pageSize, 10, 25, 50, 100])].sort((left, right) => left - right).map((size) => ({ value: String(size), label: String(size) })))
const pageCount = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
const range = computed(() => {
  const first = (props.page - 1) * props.pageSize + 1
  const last = Math.min(props.page * props.pageSize, props.total)
  if (props.more) return `${formatCount(first)}-${formatCount(last)}`
  return `${formatCount(first)}-${formatCount(last)} of ${props.partial ? 'an unknown number' : formatCount(props.total)}`
})
</script>

<template>
  <div data-pager class="flex flex-wrap items-center justify-between gap-3 px-5 py-2 text-xs text-muted-foreground">
    <span class="tabular-nums">{{ range }}</span>
    <div class="flex flex-wrap items-center gap-2 max-sm:contents">
      <span v-if="!compact" class="max-sm:hidden">Rows per page</span>
      <span v-if="!compact" class="flex items-center gap-2">
        <Select
          :model-value="String(pageSize)"
          :options="sizes"
          aria-label="Rows per page"
          :raised="raised"
          class="h-8 w-20 text-xs text-foreground max-sm:w-16"
          @update:model-value="(value: string) => { emit('update:pageSize', Number(value)); emit('update:page', 1) }"
        />
        <span class="sm:hidden">rows</span>
      </span>
      <Pagination :page="page" :page-count="pageCount" :has-next="page < pageCount" @update:page="(value: number) => emit('update:page', value)" />
    </div>
  </div>
</template>
