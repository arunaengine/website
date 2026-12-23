<script setup lang="ts">
// Code with its line numbers, in the colors of the file preview. Long lines wrap, so nothing scrolls
// sideways; `from` is the number of the first line shown, and `plain` leaves the numbers out.
import { computed, ref, watch } from 'vue'
import { blockLanguage } from '@/lib/codeLanguage'

const props = withDefaults(defineProps<{ text: string; language?: string; from?: number; plain?: boolean }>(), { language: '', from: 1 })

const lines = computed(() => props.text.replace(/\n$/, '').split('\n'))
// One piece of HTML per line, once the language has loaded; until then the lines stand plain.
const drawn = ref<string[] | null>(null)
watch(() => [props.text, props.language] as const, async ([text, language], _previous, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  drawn.value = null
  if (!language) return
  const { highlightHtml } = await import('@/lib/codeHighlight')
  const html = await highlightHtml(text.replace(/\n$/, ''), blockLanguage(language)).catch(() => null)
  const pieces = html?.replace(/\n$/, '').split('\n')
  if (current && pieces?.length === lines.value.length) drawn.value = pieces
}, { immediate: true })
</script>

<template>
  <div class="grid bg-muted/40 py-2 font-mono text-[12.5px] leading-5" :class="plain ? 'grid-cols-1 pl-3' : 'grid-cols-[auto_minmax(0,1fr)]'" data-code>
    <template v-for="(line, index) in lines" :key="index">
      <span v-if="!plain" class="select-none pl-3 pr-3 text-right tabular-nums text-muted-foreground/70" aria-hidden="true">{{ from + index }}</span>
      <!-- eslint-disable-next-line vue/no-v-html -- escaped text inside spans of the highlighter -->
      <span v-if="drawn" class="min-h-5 whitespace-pre-wrap pr-3 text-foreground [overflow-wrap:anywhere]" v-html="drawn[index]" />
      <span v-else class="min-h-5 whitespace-pre-wrap pr-3 text-foreground [overflow-wrap:anywhere]">{{ line }}</span>
    </template>
  </div>
</template>
