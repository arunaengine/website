<script setup lang="ts">
// One answer as a composed piece: who and when, then the text, the line of what was looked at, the
// changes and the cards on one measure, each where it came up, and at its foot what is still going on
// or the button that copies it. Nothing that stands moves while more is written.
import { computed, ref } from 'vue'
import { ListChecks, Sparkles } from '@lucide/vue'
import AssistantMarkdown from '@/components/assistant/AssistantMarkdown.vue'
import QuestionCard from '@/components/assistant/cards/QuestionCard.vue'
import ChangeLine from '@/components/assistant/ChangeLine.vue'
import FoldRow from '@/components/assistant/FoldRow.vue'
import MessageCard from '@/components/assistant/MessageCard.vue'
import ToolCallDrawer from '@/components/assistant/ToolCallDrawer.vue'
import WorkingDots from '@/components/assistant/WorkingDots.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Notice from '@/components/ui/Notice.vue'
import { callFailed } from '@/lib/assistant/callSummary'
import { messageParts, questionsOf } from '@/lib/assistant/messageParts'
import type { ChatMessage, ToolCallView } from '@/lib/assistant/types'
import { formatDateTime, relativeTime } from '@/lib/utils'

const props = withDefaults(defineProps<{
  message: ChatMessage
  /** This answer is still being written. */
  live?: boolean
  /** The turn waits for the person, so nothing is under way. */
  waiting?: boolean
  workingLabel?: string
  /** A failed answer may be asked for again. */
  retryable?: boolean
  size?: 'compact' | 'full'
}>(), { workingLabel: 'Thinking', size: 'compact' })
const emit = defineEmits<{ (e: 'retry'): void }>()

/** This many settled changes in a row still stand each on a line of its own. */
const MOST_LINES = 3

const full = computed(() => props.size === 'full')
const parts = computed(() => messageParts(props.message, props.live))
const questions = computed(() => questionsOf(props.message))
const model = computed(() => (props.message.model ? `${props.message.model.model} via ${props.message.model.providerLabel}` : ''))
const at = computed(() => (Number.isFinite(props.message.at) && props.message.at ? props.message.at : null))
// The line of the steps and the one of a change say themselves what runs while they stand last.
const busy = computed(() => {
  if (!props.live || props.waiting) return false
  const last = parts.value.at(-1)
  return !(last && 'calls' in last && last.calls.some((call) => call.state === 'running'))
})

const settled = (call: ToolCallView) => !callFailed(call) && (call.state === 'done' || call.state === 'denied') && !call.note
const opened = ref(new Set<string>())
/** A long row of settled changes folds into one line; what waits, runs, failed or was answered stays in view. */
function lines(key: string, calls: ToolCallView[]): { folded: ToolCallView[]; shown: ToolCallView[] } {
  const quiet = calls.filter(settled)
  return quiet.length > MOST_LINES && !opened.value.has(key) ? { folded: quiet, shown: calls.filter((call) => !settled(call)) } : { folded: [], shown: calls }
}
const open = (key: string) => (opened.value = new Set([...opened.value, key]))
</script>

<template>
  <article class="assistant-message min-w-0" :class="full ? 'space-y-3.5 text-sm' : 'space-y-3 text-[13px]'" aria-label="Answer of the assistant">
    <p class="flex items-center gap-2.5" :title="model || undefined">
      <IconTile :icon="Sparkles" size="xs" />
      <span class="font-semibold text-foreground">Assistant</span>
      <time v-if="at" class="shrink-0 whitespace-nowrap text-xs text-muted-foreground" :title="formatDateTime(at)">{{ relativeTime(new Date(at).toISOString()) }}</time>
    </p>

    <template v-for="part in parts" :key="part.key">
      <AssistantMarkdown v-if="part.kind === 'text'" :text="part.text" :sources="message.sources" :size="size" :writing="live && part === parts.at(-1)" />
      <ToolCallDrawer v-else-if="part.kind === 'steps'" :calls="part.calls" :live="live" />
      <MessageCard v-else-if="part.kind === 'card' && part.call.view" :view="part.call.view" />
      <div v-else-if="part.kind === 'changes'" class="space-y-2.5">
        <FoldRow v-if="lines(part.key, part.calls).folded.length" :open="false" :label="`${lines(part.key, part.calls).folded.length} changes`" @toggle="open(part.key)">
          <template #icon><ListChecks class="size-4" aria-hidden="true" /></template>
        </FoldRow>
        <ChangeLine v-for="call in lines(part.key, part.calls).shown" :key="call.id" :call="call" :live="live" />
      </div>
    </template>

    <QuestionCard v-for="question in questions" :key="question.id" :view="question.view" :call-id="question.id" />

    <div v-if="message.error" class="flex items-start gap-2">
      <Notice v-if="message.limited" tone="warning" title="Daily limit reached" class="min-w-0 flex-1">{{ message.error }}</Notice>
      <Notice v-else :tone="message.stopped ? 'info' : 'error'" class="min-w-0 flex-1">{{ message.error }}</Notice>
      <Button v-if="retryable && !message.limited" variant="outline" size="sm" class="shrink-0" @click="emit('retry')">Retry</Button>
    </div>

    <WorkingDots v-if="busy" :label="workingLabel" />
    <!-- The foot takes the place of the working line, so the end of an answer does not jump. -->
    <p v-else-if="!live && message.text" class="flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
      <CopyButton :value="message.text" label="Copy the answer" class="size-7! max-md:size-9!" />
      <span v-if="full && model" class="min-w-0 truncate">{{ model }}</span>
    </p>
  </article>
</template>

<style scoped>
/* The text stands on the same edges as the cards and in the size of the message. */
.assistant-message :deep(.assistant-markdown) {
  padding-inline: 0;
  font-size: inherit;
}
</style>
