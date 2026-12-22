<script setup lang="ts">
// The Assistant on the Desk: the portal's one chat in a window a person moves and sizes like any other.
// While it shows, the floating panel stays closed and the top bar's button brings this window into view;
// leaving the Desk stops nothing, and a chat that is still working shows in the floating panel.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Maximize2, Plus, X } from '@lucide/vue'
import IconButton from '@/components/ui/IconButton.vue'
import AssistantChatTabs from '@/components/assistant/AssistantChatTabs.vue'
import AssistantFileDialog from '@/components/assistant/AssistantFileDialog.vue'
import ChatComposer from '@/components/assistant/ChatComposer.vue'
import MessageList from '@/components/assistant/MessageList.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { provideDeskChat, useAssistantDesk } from '@/composables/useAssistantDesk'
import { KINDS } from '../kinds'
import { useDeskWindow } from '../frame'
import type { WindowKind } from '../types'

const win = useDeskWindow()
const router = useRouter()
const {
  working,
  workingLabel,
  messages,
  pending,
  pendingQuestion,
  historyReady,
  showPanel,
  hidePanel,
  newChat,
  selectChat,
  retry,
} = useAssistantChat()
const { attached } = useAssistantDesk()
const root = ref<HTMLElement | null>(null)

const deleteCallId = computed(() => (pending.value?.always ? pending.value.request.id : undefined))

// The chat counts as open while it shows here, so the round launcher hides and no answer is unread.
showPanel()
provideDeskChat({
  reveal() {
    const node = root.value?.closest<HTMLElement>('[data-window]')
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    void nextTick(() => {
      const box = root.value?.querySelector<HTMLTextAreaElement>('textarea')
      box?.focus({ preventScroll: true })
      box?.setSelectionRange(box.value.length, box.value.length)
    })
  },
})
onBeforeUnmount(() => {
  if (!working.value && !pending.value && !pendingQuestion.value) hidePanel()
})

// A window saved with a chat shows that chat once the history is read.
const boundChat = computed(() => (typeof win.spec.value.settings.chatId === 'string' ? win.spec.value.settings.chatId : ''))
watch([boundChat, historyReady], ([id, ready]) => {
  if (id && ready) selectChat(id)
}, { immediate: true })

win.menu.value = [
  { label: 'New chat', icon: Plus, run: () => newChat() },
  { label: 'Open full view', icon: Maximize2, run: () => void router.push({ name: 'assistant' }) },
]
</script>

<template>
  <div ref="root" class="flex h-full min-h-0 flex-col" data-assistant-window>
    <AssistantChatTabs />
    <MessageList
      :messages="messages"
      :working="working"
      :working-label="workingLabel"
      :delete-call-id="deleteCallId"
      @decide="(approved) => pending?.decide(approved)"
      @retry="retry"
    />
    <div class="shrink-0 space-y-2 border-t border-border-subtle px-3 py-2">
      <p v-if="attached" class="flex min-w-0 items-center gap-2 rounded-md bg-muted/60 py-1 pl-2.5 pr-1 text-xs" data-attached>
        <span class="shrink-0 font-medium text-foreground">{{ KINDS[attached.kind as WindowKind]?.name ?? 'Window' }}</span>
        <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ attached.name }}</span>
        <IconButton label="Take it out of the message" class="shrink-0" @click="attached = null"><X class="size-3.5" /></IconButton>
      </p>
      <ChatComposer />
    </div>
    <AssistantFileDialog />
  </div>
</template>
