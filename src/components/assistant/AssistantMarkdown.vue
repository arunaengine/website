<script setup lang="ts">
// The written part of an answer. Models write plain Markdown; the portal draws it in its own look:
// rows, facts, steps, notes, tables and code. A notebook draws its Markdown cells with it too, plain
// and without cards, as somebody wrote them.
import { computed, provide, ref, useId } from 'vue'
import AnswerBlocks from '@/components/assistant/answer/AnswerBlocks.vue'
import { PICTURES } from '@/components/assistant/answer/InlineText'
import { usePageContext } from '@/composables/usePageContext'
import { answerBlocks, type Block } from '@/lib/assistant/answer'
import type { MessageSource } from '@/lib/assistant/citations'
import { ChevronDown, ChevronUp } from '@lucide/vue'

const props = withDefaults(defineProps<{
  text: string
  imageSources?: Record<string, string>
  /** Set by a notebook, whose Markdown is a document and keeps its own shape. */
  mermaid?: boolean
  size?: 'compact' | 'full'
  /** True when the message already shows a card, so long prose folds away. */
  hasCard?: boolean
  /** The web pages the answer drew on, for the titles in its reference list. */
  sources?: MessageSource[]
  /** True while the model still writes, so nothing half-written shows its marks. */
  writing?: boolean
}>(), { imageSources: undefined, size: 'compact', hasCard: false, sources: undefined })

// Prose shorter than this stays open even beside a card.
const FOLD_ABOVE_CHARS = 400
const PROSE = new Set<Block['kind']>(['text', 'heading', 'list'])

// Reference anchors are element ids, so every rendered message gets its own prefix.
const refId = `ref-${useId()}`
// The bucket the reader has open lets a bare file name in the answer link too.
const { currentPage } = usePageContext()
const blocks = computed(() => answerBlocks(props.text, {
  bucket: currentPage()?.details.bucket ?? '', refId, sources: props.sources, plain: props.mermaid, writing: props.writing,
}))
provide(PICTURES, () => ({ sources: props.imageSources ?? {}, outside: props.mermaid === true }))

const expanded = ref(false)
const foldable = computed(() => props.hasCard && props.text.length > FOLD_ABOVE_CHARS && blocks.value.every((block) => PROSE.has(block.kind)))
</script>

<template>
  <div class="assistant-markdown min-w-0 max-w-full">
    <AnswerBlocks
      :blocks="blocks"
      :plain="mermaid"
      class="px-1 text-foreground"
      :class="[size === 'full' ? 'text-sm leading-6' : 'text-[13px] leading-5', foldable && !expanded ? 'assistant-fold' : '']"
    />
    <button
      v-if="foldable"
      type="button"
      class="mt-1 inline-flex items-center gap-1 px-1 text-xs font-medium text-primary hover:underline"
      @click="expanded = !expanded"
    >
      <ChevronUp v-if="expanded" class="size-3.5 shrink-0" aria-hidden="true" />
      <ChevronDown v-else class="size-3.5 shrink-0" aria-hidden="true" />
      {{ expanded ? 'Show less' : 'Show more' }}
    </button>
  </div>
</template>

<style scoped>
/* Folded prose keeps the card above it in view; the fade marks the cut. */
.assistant-fold {
  max-height: 6rem;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, black 60%, transparent);
  mask-image: linear-gradient(to bottom, black 60%, transparent);
}
</style>
