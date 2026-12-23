<script setup lang="ts">
// The blocks of an answer one below the other, each in the look of the portal. A block inside another
// one, such as a list in a step, is drawn by the same part.
import { defineAsyncComponent } from 'vue'
import AnswerRows from '@/components/assistant/answer/AnswerRows.vue'
import AnswerTable from '@/components/assistant/answer/AnswerTable.vue'
import InlineText from '@/components/assistant/answer/InlineText'
import CodeCard from '@/components/assistant/cards/CodeCard.vue'
import Notice from '@/components/ui/Notice.vue'
import type { Block } from '@/lib/assistant/answer'
import { languageName } from '@/lib/codeLanguage'

/** `plain`: the Markdown of a notebook, whose tables and diagrams stand without a card. */
defineProps<{ blocks: Block[]; plain?: boolean }>()

// Only an answer with a diagram loads its part.
const DiagramCard = defineAsyncComponent(() => import('@/components/assistant/cards/DiagramCard.vue'))
const PlainDiagram = defineAsyncComponent(() => import('@/components/assistant/answer/PlainDiagram.vue'))

const HEADINGS = ['', 'text-[1.3em] leading-snug', 'text-[1.18em] leading-snug', 'text-[1.08em] leading-snug', 'text-[1em] leading-normal']
</script>

<template>
  <div class="answer-blocks min-w-0">
    <template v-for="(block, index) in blocks" :key="index">
      <p v-if="block.kind === 'text'"><InlineText :tokens="block.inline" /></p>
      <component :is="`h${block.level}`" v-else-if="block.kind === 'heading'" class="answer-heading font-display font-semibold text-foreground" :class="HEADINGS[block.level]"><InlineText :tokens="block.inline" /></component>
      <component :is="block.ordered ? 'ol' : 'ul'" v-else-if="block.kind === 'list'" class="answer-list" :class="block.ordered ? 'list-decimal pl-[1.7em]' : 'list-disc pl-[1.3em]'" :start="block.ordered && block.start !== 1 ? block.start : undefined">
        <li v-for="(item, at) in block.items" :key="at" class="pl-0.5"><AnswerBlocks :blocks="item" :plain="plain" /></li>
      </component>
      <AnswerRows v-else-if="block.kind === 'rows'" :rows="block.rows" />
      <dl v-else-if="block.kind === 'facts'" class="grid grid-cols-[fit-content(38%)_minmax(0,1fr)] gap-x-4 gap-y-1.5" data-answer-facts>
        <template v-for="(fact, at) in block.facts" :key="at">
          <dt class="text-muted-foreground"><InlineText :tokens="fact.label" /></dt>
          <dd class="min-w-0 text-foreground"><InlineText :tokens="fact.value" /></dd>
        </template>
      </dl>
      <ol v-else-if="block.kind === 'steps'" class="space-y-3" data-answer-steps>
        <li v-for="(step, at) in block.items" :key="at" class="flex gap-3">
          <span class="grid h-6 min-w-6 shrink-0 place-items-center rounded-lg border border-tone-neutral-edge bg-tone-neutral-ground px-1 text-xs font-semibold tabular-nums text-tone-neutral">{{ block.start + at }}</span>
          <AnswerBlocks :blocks="step" class="flex-1 pt-[2px]" />
        </li>
      </ol>
      <!-- A note of the answer is no message of the portal, so nothing announces it as one. -->
      <Notice v-else-if="block.kind === 'note'" role="note" :tone="block.warns ? 'warning' : 'info'" :title="block.label"><AnswerBlocks :blocks="block.blocks" /></Notice>
      <blockquote v-else-if="block.kind === 'quote'" class="rounded-lg bg-muted/60 px-3.5 py-2.5 text-foreground/80"><AnswerBlocks :blocks="block.blocks" :plain="plain" /></blockquote>
      <AnswerTable v-else-if="block.kind === 'table'" :head="block.head" :rows="block.rows" :plain="plain" />
      <CodeCard v-else-if="block.kind === 'code'" quiet :open="block.open" :view="{ kind: 'code', title: languageName(block.name), language: block.language, code: block.code }" />
      <PlainDiagram v-else-if="block.kind === 'diagram' && plain" :source="block.source" />
      <DiagramCard v-else-if="block.kind === 'diagram'" :source="block.source" :open="block.open" />
      <hr v-else-if="block.kind === 'rule'" class="border-border-subtle" />
      <section v-else-if="block.kind === 'references'" class="border-t border-border-subtle pt-2.5" data-references>
        <p class="type-label">References</p>
        <ol class="mt-1 space-y-1 text-[0.93em]">
          <li v-for="entry in block.references" :id="entry.id" :key="entry.id" class="flex gap-2">
            <span class="shrink-0 tabular-nums text-muted-foreground">[{{ entry.number }}]</span>
            <span class="min-w-0"><a :href="entry.url" target="_blank" rel="noopener noreferrer" class="text-primary hover:underline">{{ entry.title }}</a><span v-if="entry.title !== entry.host" class="ml-2 text-muted-foreground">{{ entry.host }}</span></span>
          </li>
        </ol>
      </section>
    </template>
  </div>
</template>

<style scoped>
.answer-blocks {
  overflow-wrap: anywhere;
}

.answer-blocks > * + * {
  margin-top: 0.75em;
}

/* A heading stands closer to what it names than to what came before. */
.answer-blocks > * + .answer-heading {
  margin-top: 1.35em;
}

.answer-blocks > .answer-heading + * {
  margin-top: 0.45em;
}

.answer-list > li + li {
  margin-top: 0.3em;
}

.answer-list > li::marker {
  color: hsl(var(--muted-foreground));
}

.answer-blocks :deep(p > code),
.answer-blocks :deep(li code),
.answer-blocks :deep(dt code),
.answer-blocks :deep(dd code),
.answer-blocks :deep(td code) {
  border-radius: 0.3rem;
  background: hsl(var(--muted));
  padding: 0.1em 0.35em;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.93em;
}

/* A linked name is marked by its icon and color already. */
.answer-blocks :deep(a code) {
  background: none;
  padding: 0;
}

.answer-blocks :deep(.answer-cite) {
  margin-left: 0.1em;
  font-size: 0.75em;
  line-height: 1;
}

.answer-blocks :deep(.answer-cite a) {
  color: hsl(var(--primary));
}

.answer-blocks :deep(img) {
  max-width: 100%;
  height: auto;
}
</style>
