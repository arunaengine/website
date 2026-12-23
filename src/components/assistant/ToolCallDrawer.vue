<script setup lang="ts">
// What the assistant looked at for an answer, as one line in plain words. While a step runs the line
// names it; opened, it lists each step, and each step opens its raw data. A step that failed stands
// below the line with its reason, also while the line is closed.
import { computed, ref } from 'vue'
import FoldRow from '@/components/assistant/FoldRow.vue'
import ToolCallCard from '@/components/assistant/ToolCallCard.vue'
import WorkingDots from '@/components/assistant/WorkingDots.vue'
import { callFailed, failureText, stepsSentence, stepWords } from '@/lib/assistant/callSummary'
import type { ToolCallView } from '@/lib/assistant/types'
import { Check, ChevronDown, TriangleAlert } from '@lucide/vue'

const props = defineProps<{ calls: ToolCallView[]; live?: boolean }>()

const open = ref(false)
const shown = ref(new Set<string>())
const running = computed(() => (props.live ? props.calls.filter((call) => call.state === 'running').at(-1) : undefined))
const failed = computed(() => props.calls.filter(callFailed))
const label = computed(() => stepsSentence(props.calls))

function toggle(id: string) {
  const next = new Set(shown.value)
  if (!next.delete(id)) next.add(id)
  shown.value = next
}
</script>

<template>
  <div class="space-y-1.5" data-steps>
    <WorkingDots v-if="running && !open" :label="stepWords(running, true)" />
    <FoldRow v-else :open="open" :label="label" @toggle="open = !open">
      <template #icon><Check class="size-4" aria-hidden="true" /></template>
    </FoldRow>
    <ol v-if="open" class="space-y-1 pl-[38px]">
      <li v-for="call in calls" :key="call.id" class="space-y-1.5">
        <button
          type="button"
          class="flex min-h-7 max-w-full items-center gap-1.5 rounded-md text-left text-[13px] leading-[18px] text-foreground/85 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-expanded="shown.has(call.id)"
          @click="toggle(call.id)"
        >
          <span class="min-w-0 break-words">{{ stepWords(call, live && call.state === 'running') }}</span>
          <ChevronDown class="size-3.5 shrink-0 text-muted-foreground transition-transform" :class="shown.has(call.id) ? 'rotate-180' : ''" aria-hidden="true" />
        </button>
        <ToolCallCard v-if="shown.has(call.id)" :call="call" />
      </li>
    </ol>
    <p v-for="call in failed" :key="call.id" class="flex gap-2.5 text-[13px] leading-[18px]" data-step-failed>
      <span class="grid h-[18px] w-7 shrink-0 place-items-center text-status-failed"><TriangleAlert class="size-4" aria-hidden="true" /></span>
      <span class="min-w-0 break-words text-foreground"><span class="font-medium text-status-failed">Failed: {{ stepWords(call, true).replace(/^./, (letter) => letter.toLowerCase()) }}.</span> {{ failureText(call).why }}</span>
    </p>
  </div>
</template>
