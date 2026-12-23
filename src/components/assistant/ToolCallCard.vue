<script setup lang="ts">
// One tool call as it was: the tool's own name, what it was given and what came back, as raw data. Only
// who opens a step or an approval reads this.
import { computed } from 'vue'
import { plainText } from '@/lib/assistant/approvalCall'
import type { ToolCallView } from '@/lib/assistant/types'

const props = defineProps<{ call: Pick<ToolCallView, 'name' | 'input'> & Partial<Pick<ToolCallView, 'output' | 'error'>> }>()

/** How much of a value is written out; a call may carry a whole file. */
const MOST = 20_000

function written(value: unknown): string {
  if (value === undefined) return ''
  const text = plainText(typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '')
  return text.length > MOST ? `${text.slice(0, MOST)}\u2026` : text
}

const rows = computed(() => [
  { label: 'Given', text: written(props.call.input) },
  { label: 'Answer', text: props.call.error ?? written(props.call.output) },
].filter((row) => row.text && row.text !== '{}'))
</script>

<template>
  <div class="space-y-2 rounded-lg border border-border-subtle bg-muted/40 px-3 py-2.5 font-mono text-xs leading-[18px]" data-call>
    <p class="font-medium text-foreground [overflow-wrap:anywhere]">{{ call.name }}</p>
    <div v-for="row in rows" :key="row.label">
      <p class="font-sans text-muted-foreground">{{ row.label }}</p>
      <pre class="whitespace-pre-wrap text-foreground/85 [overflow-wrap:anywhere]">{{ row.text }}</pre>
    </div>
  </div>
</template>
