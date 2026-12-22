<script setup lang="ts">
// A question the assistant asks with proposed answers. Only the open question of the running turn
// takes a click or a typed answer; an answered one shows the answer given.
import { computed } from 'vue'
import Button from '@/components/ui/Button.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import type { QuestionView } from '@/lib/assistant/types'
import { MessageCircleQuestion } from '@lucide/vue'

const props = defineProps<{ view: QuestionView; callId: string }>()

const { pendingQuestion, answerQuestion } = useAssistantChat()
const open = computed(() => pendingQuestion.value === props.callId && !props.view.answer)
</script>

<template>
  <div class="surface-inline text-xs" data-question>
    <div class="flex items-center gap-2 border-b border-border-subtle px-2.5 py-1.5">
      <MessageCircleQuestion class="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span class="min-w-0 flex-1 break-words font-medium text-foreground">{{ view.title }}</span>
    </div>
    <div class="space-y-2 px-2.5 py-2">
      <div v-if="open && view.answers.length" class="flex flex-wrap gap-1.5">
        <Button
          v-for="answer in view.answers"
          :key="answer"
          variant="outline"
          size="sm"
          class="h-auto whitespace-normal py-1 text-left"
          data-answer
          @click="answerQuestion(answer)"
        >{{ answer }}</Button>
      </div>
      <p v-if="open && view.free" class="text-muted-foreground">Or type your answer below.</p>
      <p v-else-if="view.answer" class="text-muted-foreground">Answer: <span class="font-medium text-foreground">{{ view.answer }}</span></p>
      <p v-else-if="!open" class="text-muted-foreground">Not answered.</p>
    </div>
  </div>
</template>
