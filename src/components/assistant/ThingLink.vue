<script setup lang="ts">
// A link from the conversation to the page of a run, a dataset, a group and so on. The chat comes
// along where its surface asks for that, as with the links to files and buckets.
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { useAssistantObject } from '@/composables/useAssistantObject'

defineProps<{ to: RouteLocationRaw }>()

const { leave } = useAssistantObject()

function onClick(event: MouseEvent) {
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) leave()
}
</script>

<template>
  <RouterLink :to="to" @click="onClick"><slot /></RouterLink>
</template>
