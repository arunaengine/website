<script setup lang="ts">
// A question the assistant asks with proposed answers. Only the open question of the running turn
// takes a click or a typed answer; an answered one shows the answer given.
import { computed } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import type { QuestionView } from '@/lib/assistant/types'
import { Check, ChevronRight, MessageCircleQuestion } from '@lucide/vue'

const props = defineProps<{ view: QuestionView; callId: string }>()

const { pendingQuestion, answerQuestion } = useAssistantChat()
const open = computed(() => pendingQuestion.value === props.callId && !props.view.answer)
</script>

<template>
  <CardFrame :icon="MessageCircleQuestion" :title="view.title" data-question>
    <template v-if="open">
      <ul v-if="view.answers.length" class="grid gap-2 p-3" :class="view.answers.every((answer) => answer.length <= 28) ? '@lg:grid-cols-2' : ''">
        <li v-for="answer in view.answers" :key="answer">
          <button
            type="button"
            class="group flex min-h-10 w-full items-center gap-2 rounded-lg border border-border bg-control px-3 py-2 text-left font-medium text-foreground shadow-[var(--control-shadow)] transition-colors hover:border-chosen-edge hover:bg-chosen focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-answer
            @click="answerQuestion(answer)"
          >
            <span class="min-w-0 flex-1 break-words">{{ answer }}</span>
            <ChevronRight class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p v-if="view.free" class="px-3 pb-3 text-xs text-muted-foreground" :class="view.answers.length ? '' : 'pt-3'">Or type your answer below</p>
    </template>
    <p v-else-if="view.answer" class="flex items-start gap-2 px-3 py-3"><Check class="mt-px size-4 shrink-0 text-status-ok" aria-hidden="true" /><span class="min-w-0 break-words text-muted-foreground">Answer: <span class="font-medium text-foreground">{{ view.answer }}</span></span></p>
    <p v-else class="px-3 py-3 text-muted-foreground">Not answered</p>
  </CardFrame>
</template>
