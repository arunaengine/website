<script setup lang="ts">
// One change in the conversation: what was done, what the person decided and the way to the result. A
// change that waits holds its place here while its card stands above the message box; a failed one says
// why and what helps. Opened, it shows the changes a builder worded, else the call as it was sent. The
// words a person wrote in place of an approval stand below, on their side.
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Ban, ChevronDown, CircleHelp } from '@lucide/vue'
import ObjectLink from '@/components/assistant/ObjectLink.vue'
import ToolCallCard from '@/components/assistant/ToolCallCard.vue'
import { thingIcon } from '@/components/assistant/things'
import IconTile from '@/components/ui/IconTile.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { useAssistantObject } from '@/composables/useAssistantObject'
import { aboutCall, callResult } from '@/lib/assistant/approvalText'
import { callFailed, changeWords, failureText } from '@/lib/assistant/callSummary'
import type { ToolCallView } from '@/lib/assistant/types'

const props = defineProps<{
  call: ToolCallView
  /** The turn of this call still runs; otherwise nobody waits for it any more. */
  live?: boolean
}>()

const { leave } = useAssistantObject()
const open = ref(false)

const about = computed(() => props.call.about ?? aboutCall(props.call))
const failed = computed(() => callFailed(props.call))
const lost = computed(() => !props.live && props.call.state === 'running')
const running = computed(() => props.live && props.call.state === 'running')
const waiting = computed(() => props.live && props.call.state === 'approval')
const words = computed(() => {
  if (failed.value) return changeWords(about.value, 'failed')
  if (props.call.state === 'done') return changeWords(about.value, 'done')
  return changeWords(about.value, running.value ? 'doing' : 'ask')
})
const pill = computed(() => {
  if (failed.value) return { state: 'Failed', tone: 'failed' as const }
  if (waiting.value) return { state: 'Waiting', tone: 'attention' as const }
  if (props.call.decision === 'declined') return { state: 'Declined', tone: 'idle' as const, icon: Ban }
  if (lost.value) return { state: 'Outcome unknown', tone: 'attention' as const, icon: CircleHelp }
  if (props.call.state === 'denied' || props.call.state === 'approval') return { state: 'Not run', tone: 'idle' as const, icon: Ban }
  return props.call.decision === 'approved' && props.call.state === 'done' ? { state: 'Approved', tone: 'done' as const } : null
})
const result = computed(() => (props.call.state === 'done' ? callResult(props.call) : null))
const reason = computed(() => (failed.value ? failureText(props.call) : null))
const LINK = 'whitespace-nowrap font-medium text-primary hover:underline'
</script>

<template>
  <div class="space-y-2" data-change>
    <div class="flex items-start gap-2.5 text-[13px] leading-[18px]">
      <IconTile :icon="thingIcon(about.thing)" size="xs" :tone="failed ? 'failed' : undefined" />
      <div class="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" class="min-w-0 rounded-md text-left text-foreground [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-expanded="open" :title="call.changes?.length ? 'What changed' : 'The call as sent'" @click="open = !open">
          {{ about.name ? `${words} ` : words }}<span v-if="about.name" class="font-medium">“{{ about.name }}</span><span class="whitespace-nowrap font-medium">{{ about.name ? '”' : '' }}<ChevronDown class="ml-1.5 inline size-3.5 align-[-2px] text-muted-foreground transition-transform" :class="open ? 'rotate-180' : ''" aria-hidden="true" /></span>
        </button>
        <Spinner v-if="running" :label="words" class="size-4" />
        <StatusPill v-if="pill" :state="pill.state" :tone="pill.tone" :icon="pill.icon" />
        <ObjectLink v-if="result && 'bucket' in result" :bucket="result.bucket" :object-key="result.key" :class="LINK">{{ result.label }}</ObjectLink>
        <RouterLink v-else-if="result" :to="result.to" :class="LINK" @click="leave()">{{ result.label }}</RouterLink>
      </div>
    </div>
    <p v-if="reason" class="break-words pl-[38px] text-[13px] leading-[18px] text-foreground" data-reason>{{ reason.why }}<span class="block text-muted-foreground">{{ reason.next }}</span></p>
    <p v-else-if="lost" class="pl-[38px] text-[13px] leading-[18px] text-muted-foreground">The answer ended while it ran. Check the result before asking again.</p>
    <template v-if="open">
      <ul v-if="call.changes?.length" class="space-y-1 pl-[38px] text-[13px] leading-[18px] text-foreground"><li v-for="(change, index) in call.changes" :key="index" class="[overflow-wrap:anywhere]">{{ change }}</li></ul>
      <ToolCallCard v-else :call="call" />
    </template>
    <p v-if="call.note" class="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-chosen px-3.5 py-2 text-[1em] leading-relaxed text-foreground" data-note>{{ call.note }}</p>
  </div>
</template>
