<script setup lang="ts">
// One conversation with its message box, the same in the window, on the page and on the Desk. An
// empty chat shows the name and the ways to begin; on the page the box stands between them.
import { computed, ref } from 'vue'
import { Sparkles } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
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

const { working, workingLabel, messages, pending, retry } = useAssistantChat()
const composer = ref<{ begin: (start: Start) => void; focus: () => void } | null>(null)

const full = computed(() => props.size === 'full')
const empty = computed(() => !messages.value.length)
const centered = computed(() => full.value && empty.value)
const deleteCallId = computed(() => (pending.value?.always ? pending.value.request.id : undefined))

defineExpose({ focus: () => composer.value?.focus() })
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col" :class="centered ? 'overflow-y-auto pb-4' : ''">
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
      :delete-call-id="deleteCallId"
      @decide="(approved) => pending?.decide(approved)"
      @retry="retry"
    />

    <div class="shrink-0" :class="!full ? 'px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2' : centered ? '' : 'pb-4 pt-2'">
      <div :class="full ? 'chat-column' : ''"><ChatComposer ref="composer" :raised="props.raised" /></div>
    </div>

    <div v-if="centered" class="chat-column mb-auto mt-4">
      <AssistantStarts class="sm:grid-cols-2" @begin="(start) => composer?.begin(start)" />
    </div>
    <AssistantFileDialog :raised="props.raised" />
  </div>
</template>
