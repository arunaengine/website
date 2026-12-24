<script setup lang="ts">
// The code of a stored file to read: line numbers, colors of the editor, and every line in the page
// instead of a scroller. A long file closes after its first lines until someone asks for the rest.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, ChevronUp } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import { formatCount } from '@/lib/formatCount'

/** `line` is tinted, and the file starts open to its end when the line lies past the first ones. */
const props = defineProps<{ path: string; content: string; line?: number | null }>()
const FIRST = 60
const LANGUAGES: Array<[RegExp, string]> = [
  [/\.(nf|config|groovy)$/i, 'groovy'],
  [/(snakefile|\.smk|\.py)$/i, 'python'],
  [/\.(ga|json)$/i, 'json'],
  [/\.(ya?ml|cwl)$/i, 'yaml'],
  [/\.(sh|bash)$/i, 'shell'],
]

const lines = computed(() => props.content.replace(/\n$/, '').split('\n'))
// Each line as highlighted HTML; null until it is ready or for a language without colors.
const colored = ref<string[] | null>(null)
const whole = ref((props.line ?? 0) > FIRST)
const long = computed(() => lines.value.length > FIRST)
const shown = computed(() => (whole.value ? lines.value.length : Math.min(FIRST, lines.value.length)))

let generation = 0
watch([() => props.path, () => props.content], async () => {
  const run = ++generation
  colored.value = null
  const language = LANGUAGES.find(([name]) => name.test(props.path))?.[1]
  if (!language) return
  const { highlightHtml } = await import('@/lib/codeHighlight')
  const html = await highlightHtml(lines.value.join('\n'), language).catch(() => null)
  if (run === generation && html !== null) colored.value = html.split('\n')
}, { immediate: true })
watch(() => props.path, () => (whole.value = false))
onBeforeUnmount(() => generation++)
</script>

<template>
  <div data-code>
    <ol class="py-3 font-mono text-[12.5px] leading-5">
      <li v-for="index in shown" :id="index === (line ?? 1) ? 'code-target' : undefined" :key="index" class="flex gap-4 px-4" :class="index === line ? 'bg-muted' : ''">
        <span class="w-7 shrink-0 select-none text-right tabular-nums text-muted-foreground" aria-hidden="true">{{ index }}</span>
        <!-- eslint-disable-next-line vue/no-v-html -- escaped by the highlighter -->
        <code v-if="colored" class="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]" v-html="colored[index - 1] || ' '" />
        <code v-else class="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ lines[index - 1] || ' ' }}</code>
      </li>
    </ol>
    <div v-if="long" class="border-t border-border-subtle px-3 py-2">
      <Button variant="ghost" size="sm" :aria-expanded="whole" @click="whole = !whole">
        <component :is="whole ? ChevronUp : ChevronDown" class="size-3.5" aria-hidden="true" /> {{ whole ? 'Show less' : `All ${formatCount(lines.length)} lines` }}
      </Button>
    </div>
  </div>
</template>
