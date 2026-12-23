<script setup lang="ts">
// The text a call writes or runs, as lines with their numbers, or what it changes against the stored
// text: removed lines red with a minus, added ones green with a plus. Long lines wrap.
import { computed, ref, watch } from 'vue'
import type { ApprovalContent } from '@/lib/assistant/approvalText'
import { peekLines, type PeekLine } from '@/lib/assistant/peekLines'
import { formatCount } from '@/lib/formatCount'

const props = defineProps<{ content: ApprovalContent; most?: number }>()

const peek = computed(() => peekLines(props.content, props.most))
const changed = computed(() => !peek.value.compared || peek.value.lines.some((line) => line.kind === 'add' || line.kind === 'remove'))
const textOf = (line: PeekLine) => (line.kind === 'fold' ? '' : line.text)
// Colors for a text shown as it is, one piece of escaped HTML per line; plain until its language loads.
const drawn = ref<string[] | null>(null)
watch(() => [peek.value, props.content.language] as const, async ([{ lines, compared }, language], _previous, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  drawn.value = null
  if (compared || !language) return
  const { highlightHtml } = await import('@/lib/codeHighlight')
  const html = await highlightHtml(lines.map(textOf).join('\n'), language).catch(() => null)
  const pieces = html?.replace(/\n$/, '').split('\n')
  if (current && pieces?.length === lines.length) drawn.value = pieces
}, { immediate: true })

const LOOK = { add: 'bg-status-ok-ground', remove: 'bg-status-failed-ground', same: '', fold: '' }
const INK = { add: 'text-status-ok', remove: 'text-status-failed', same: '', fold: '' }
const FOLDED = { same: 'unchanged', add: 'more added', remove: 'more removed' }
const SIGN = { add: '+', remove: '-', same: '', fold: '' }
</script>

<template>
  <div class="bg-muted/40 py-1.5 font-mono text-xs leading-5" data-peek>
    <div v-for="(line, index) in changed ? peek.lines : []" :key="index" class="grid grid-cols-[2.5rem_minmax(0,1fr)] pr-3" :class="LOOK[line.kind]" :data-line="line.kind">
      <template v-if="line.kind === 'fold'"><span /><span class="font-sans text-muted-foreground">{{ formatCount(line.count) }} {{ FOLDED[line.of] }} {{ line.count === 1 ? 'line' : 'lines' }}</span></template>
      <template v-else>
        <span class="select-none pr-3 text-right tabular-nums" :class="peek.compared ? ['font-semibold', INK[line.kind]] : 'text-muted-foreground/70'">
          <span v-if="peek.compared && line.kind !== 'same'" class="sr-only">{{ line.kind === 'add' ? 'Added' : 'Removed' }}</span>
          <span aria-hidden="true">{{ peek.compared ? SIGN[line.kind] : line.number }}</span>
        </span>
        <!-- eslint-disable-next-line vue/no-v-html -- escaped text inside spans of the highlighter -->
        <span v-if="drawn" class="min-h-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]" v-html="drawn[index]" />
        <span v-else class="min-h-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{{ line.text }}</span>
      </template>
    </div>
    <p v-if="!changed" class="px-3 font-sans text-muted-foreground">The text stays the same.</p>
    <p v-if="most && peek.hidden && !peek.compared" class="pl-10 font-sans text-muted-foreground">{{ formatCount(peek.hidden) }} more {{ peek.hidden === 1 ? 'line' : 'lines' }}</p>
  </div>
</template>
