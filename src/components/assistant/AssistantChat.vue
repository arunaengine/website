<script setup lang="ts">
// One conversation with its message box, the same in the window, on the page and on the Desk. An
// empty chat shows the name and the ways to begin; on the page the box stands between them. What waits
// for the person's approval stands directly above the box.
import { computed, nextTick, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Sparkles } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import ApprovalCard from '@/components/assistant/ApprovalCard.vue'
import AssistantFileDialog from '@/components/assistant/AssistantFileDialog.vue'
import AssistantStarts from '@/components/assistant/AssistantStarts.vue'
import ChatComposer from '@/components/assistant/ChatComposer.vue'
import MessageList from '@/components/assistant/MessageList.vue'
import type { Start } from '@/components/assistant/pageSubject'
import { useAssistantChat } from '@/composables/useAssistantChat'

const props = withDefaults(defineProps<{
  size?: 'compact' | 'full'
  /** Set in the floating window, so what opens from the chat stands above it. */
  raised?: boolean
}>(), { size: 'compact', raised: false })

const { working, running, workingLabel, messages, pending, draft, retry } = useAssistantChat()
const composer = ref<{ begin: (start: Start) => void; focus: () => void } | null>(null)

/** From this height on a docked window or a large one shows as much of an approval as the page. */
const ROOMY = 700
/** Below this height, as in a small window on the Desk, an open approval may take all of the room. */
const LOW = 480

const root = ref<HTMLElement | null>(null)
const { height } = useElementSize(root)
const full = computed(() => props.size === 'full')
const empty = computed(() => !messages.value.length)
const centered = computed(() => full.value && empty.value)
// Only the chat the turn runs in decides on it.
const approval = computed(() => (running.value ? pending.value : null))

const card = ref<{ holds: (node: Element | null) => boolean; focus: () => void } | null>(null)
// The focus of a decided approval goes on to the next one, else to the message box; a touch screen
// would bring up its keyboard, so there it goes nowhere.
watch(() => approval.value?.request.id, (id) => {
  if (typeof document === 'undefined' || !card.value?.holds(document.activeElement)) return
  void nextTick(() => {
    if (id) card.value?.focus()
    else if (!window.matchMedia('(pointer: coarse)').matches) composer.value?.focus()
  })
})

/** Puts an earlier message back into the box, below what is already typed there. */
function reuse(text: string) {
  draft.value = draft.value.trim() ? `${draft.value}\n${text}` : text
  composer.value?.focus()
}

defineExpose({ focus: () => composer.value?.focus() })
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1 flex-col" :class="centered ? 'overflow-y-auto pb-4' : ''">
    <div v-if="centered" class="mt-auto flex flex-col items-center gap-3 px-4 pb-5 pt-6 text-center">
      <IconTile :icon="Sparkles" size="xl" />
      <h1 class="type-page-title">Aruna Assistant</h1>
    </div>
    <!-- A low window keeps the ways to begin and leaves out the name. -->
    <div v-else-if="empty" class="scrollbar-thin min-h-0 flex-1 overflow-y-auto [container-type:size]">
      <div class="flex min-h-full flex-col justify-center gap-5 px-5 py-2">
        <div class="flex flex-col items-center gap-3 text-center [@container_(height<22rem)]:hidden">
          <IconTile :icon="Sparkles" size="xl" />
          <p class="type-section-title">Aruna Assistant</p>
        </div>
        <AssistantStarts @begin="(start) => composer?.begin(start)" />
      </div>
    </div>
    <MessageList
      v-else
      :size="props.size"
      :messages="messages"
      :working="working"
      :working-label="workingLabel"
      :waiting="Boolean(approval)"
      :class="approval && height >= LOW ? 'min-h-20' : ''"
      @reuse="reuse"
      @retry="retry"
    />

    <p class="sr-only" role="status">{{ approval ? 'The assistant needs your approval' : '' }}</p>
    <div v-if="approval" class="flex min-h-0 flex-col" :class="full ? 'chat-column pt-1' : 'px-3 pt-1'">
      <ApprovalCard :key="`${approval.place} ${approval.request.id}`" ref="card" :pending="approval" :roomy="height >= ROOMY" :raised="props.raised" />
    </div>
    <div class="shrink-0" :class="!full ? 'px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2' : centered ? '' : 'pb-4 pt-2'">
      <div :class="full ? 'chat-column' : ''"><ChatComposer ref="composer" :raised="props.raised" /></div>
    </div>

    <div v-if="centered" class="chat-column mb-auto mt-4">
      <AssistantStarts class="sm:grid-cols-2" @begin="(start) => composer?.begin(start)" />
    </div>
    <AssistantFileDialog :raised="props.raised" />
  </div>
</template>
