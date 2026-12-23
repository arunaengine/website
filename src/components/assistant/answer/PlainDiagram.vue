<script setup lang="ts">
// A Mermaid diagram of a notebook cell as a figure without a card. Its text stays in view while it is
// drawn, and with a message when it cannot be.
import { ref, useId, watch } from 'vue'
import CodeCard from '@/components/assistant/cards/CodeCard.vue'
import { useTheme } from '@/composables/useTheme'
import { diagramUrl, drawDiagram } from '@/lib/assistant/diagram'

const props = defineProps<{ source: string }>()

const id = `figure-${useId()}`
const { isDark } = useTheme()
const url = ref('')
const failed = ref(false)

watch([() => props.source, isDark], async ([source, dark], _previous, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  ;[url.value, failed.value] = ['', false]
  try {
    const { svg } = await drawDiagram(id, source, dark)
    if (current) url.value = diagramUrl(svg)
  } catch {
    if (current) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <figure v-if="url"><img :src="url" alt="Mermaid diagram" class="h-auto max-w-full" /></figure>
  <div v-else>
    <p v-if="failed" role="alert" class="mb-2">Could not render this Mermaid diagram. Check its syntax below.</p>
    <CodeCard quiet :view="{ kind: 'code', title: 'Mermaid', language: 'text', code: source }" />
  </div>
</template>
