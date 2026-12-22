<script setup lang="ts">
// The labeled facts of one dataset in a row or card, the same for every type; a missing fact shows a dash.
// A size is shown only when known.
import { computed, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { datasetFacts, makersOf } from '@/lib/datasetFacts'
import type { MetadataDoc } from '@/data/types'

const props = defineProps<{ doc: MetadataDoc }>()
const { myGroups } = useAruna()
const userDir = useUserDirectory()
watch(() => makersOf(props.doc).flatMap((person) => person.userId ?? []), (ids) => {
  if (ids.length) void userDir.resolveUsers(ids)
}, { immediate: true })
const facts = computed(() =>
  datasetFacts(props.doc, {
    group: (id) => myGroups.value.find((group) => group.id === id)?.name ?? '',
    person: (id) => userDir.cachedUser(id)?.name ?? '',
  }).filter((fact) => fact.label !== 'Size' || fact.value),
)
</script>

<template>
  <dl class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
    <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 gap-1.5" :class="['License', 'Size'].includes(fact.label) ? 'max-sm:hidden' : ''">
      <dt class="shrink-0 text-muted-foreground">{{ fact.label }}</dt>
      <dd class="truncate" :class="fact.value ? 'text-foreground' : 'text-muted-foreground'" :title="fact.title">{{ fact.value || '-' }}</dd>
    </div>
  </dl>
</template>
