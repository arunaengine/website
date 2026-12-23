<script setup lang="ts">
// The Assistant on the Desk: the portal's one chat in a window a person moves and sizes like any other.
// While it shows, the floating window stays closed and the shortcut brings this one into view; leaving
// the Desk stops nothing, and a chat that is still working shows in the floating window.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Maximize2, Plus } from '@lucide/vue'
import AssistantChat from '@/components/assistant/AssistantChat.vue'
import AssistantChatTabs from '@/components/assistant/AssistantChatTabs.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { provideDeskChat } from '@/composables/useAssistantDesk'
import { useDeskWindow } from '../frame'

const win = useDeskWindow()
const router = useRouter()
const {
  working,
  pending,
  pendingQuestion,
  historyReady,
  showPanel,
  hidePanel,
  newChat,
  selectChat,
} = useAssistantChat()
const root = ref<HTMLElement | null>(null)
const body = ref<{ focus: () => void } | null>(null)

// The chat counts as open while it shows here, so the round launcher hides and no answer is unread.
showPanel()
provideDeskChat({
  reveal() {
    const node = root.value?.closest<HTMLElement>('[data-window]')
    node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    body.value?.focus()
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
  { label: 'Open the full page', icon: Maximize2, run: () => void router.push({ name: 'assistant' }) },
]
</script>

<template>
  <div ref="root" class="flex h-full min-h-0 flex-col" data-assistant-window>
    <AssistantChatTabs />
    <AssistantChat ref="body" />
  </div>
</template>
