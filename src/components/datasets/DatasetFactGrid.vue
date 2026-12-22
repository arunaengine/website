<script setup lang="ts">
// The labeled facts of one dataset in a row or card, the same for every type; a fact the dataset does not state says so.
// A size is shown only when known.
import { computed, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { datasetFacts, makersOf, missingFact } from '@/lib/datasetFacts'
import type { MetadataDoc } from '@/data/types'

// `group`: the group's name, where rows of more than one group stand together. `columns`: each fact is
// a cell of the list's grid on a wide screen, under its header, and one gray line with its labels below that.
// `size`: the list has a column for the size.
const props = defineProps<{ doc: MetadataDoc; group?: string; columns?: boolean; size?: boolean }>()
const { myGroups } = useAruna()
const userDir = useUserDirectory()
watch(() => makersOf(props.doc).flatMap((person) => person.userId ?? []), (ids) => {
  if (ids.length) void userDir.resolveUsers(ids)
}, { immediate: true })
const facts = computed(() => [
  ...(props.group || props.columns ? [{ label: 'Group', value: props.group ?? '', title: undefined }] : []),
  ...datasetFacts(props.doc, {
    group: (id) => myGroups.value.find((group) => group.id === id)?.name ?? '',
    person: (id) => userDir.cachedUser(id)?.name ?? '',
  }).filter((fact) => fact.label !== 'Size' || (props.columns ? props.size : fact.value)),
])
</script>

<template>
  <dl v-if="columns" class="flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] leading-[18px] text-muted-foreground lg:contents">
    <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 gap-1 lg:block lg:self-center" :class="[fact.value ? '' : 'max-lg:hidden', ['License', 'By', 'Size'].includes(fact.label) ? 'max-sm:hidden' : '', fact.label === 'Size' ? 'tabular-nums lg:text-right' : '']">
      <dt class="shrink-0 lg:sr-only">{{ fact.label }}:</dt>
      <dd class="truncate" :title="fact.title ?? fact.value">{{ fact.value || missingFact(fact.label) }}</dd>
    </div>
  </dl>
  <!-- On a phone the maker and the date share the first line in two columns and the group follows. -->
  <dl v-else class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs max-sm:grid max-sm:grid-cols-2">
    <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 gap-1.5" :class="['License', 'Size'].includes(fact.label) ? 'max-sm:hidden' : fact.label === 'Group' ? 'max-sm:order-last max-sm:col-span-2' : ''">
      <dt class="shrink-0 text-muted-foreground">{{ fact.label }}</dt>
      <dd class="truncate" :class="fact.value ? 'text-foreground' : 'text-muted-foreground'" :title="fact.title">{{ fact.value || missingFact(fact.label) }}</dd>
    </div>
  </dl>
</template>
