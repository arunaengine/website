<script setup lang="ts">
// The open chats as tabs above one conversation. A new tab keeps the others, closing one keeps
// its chat in the history, and the history opens from here wherever the chat shows. `end` holds what
// the place around the chat adds, such as the panel's own buttons.
import { computed, ref, watch, type Ref } from 'vue'
import { History, Plus, X } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Popover from '@/components/ui/Popover.vue'
import Spinner from '@/components/ui/Spinner.vue'
import AssistantHistory from '@/components/assistant/AssistantHistory.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import type { AssistantChatRecord } from '@/lib/assistant/chatHistory'

const props = withDefaults(defineProps<{ raised?: boolean; readOnly?: boolean }>(), { raised: false, readOnly: false })

const { chats, openTabIds, activeChatId, streamingChatId, unreadChats, selectChat, closeTab, newChat } = useAssistantChat()
const historyOpen = ref(false)
// Read as plain records, as the history list does; the stored model messages are deep types.
const records = chats as Ref<readonly AssistantChatRecord[]>

const tabs = computed(() => openTabIds.value.map((id) => ({
  id,
  title: records.value.find((chat) => chat.id === id)?.title || 'New chat',
  active: id === activeChatId.value,
  streaming: id === streamingChatId.value,
  unread: unreadChats.value[id] ?? 0,
})))

// A chat opened from the history shows at once, so the list steps aside.
watch(activeChatId, () => {
  historyOpen.value = false
})
</script>

<template>
  <div class="flex min-w-0 shrink-0 items-center gap-1 border-b border-border-subtle px-2 py-2" data-chat-tabs>
    <div role="tablist" aria-label="Open chats" class="scrollbar-thin flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-lg border border-border-subtle bg-muted p-0.5">
      <div
        v-for="tab in tabs"
        :key="tab.id"
        class="flex min-w-24 flex-1 items-center rounded-md text-xs"
        :class="[tabs.length > 1 ? 'max-w-44' : '', tab.active ? 'bg-raised text-foreground shadow-[var(--raised-shadow)]' : 'text-muted-foreground hover:text-foreground']"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="tab.active"
          :title="tab.title"
          class="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 pr-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="selectChat(tab.id)"
        >
          <span class="truncate" :class="tab.active ? 'font-medium' : ''">{{ tab.title }}</span>
          <Spinner v-if="tab.streaming" label="Answering" class="shrink-0" />
          <Badge v-else-if="tab.unread" size="sm" class="shrink-0 tabular-nums">{{ tab.unread }}</Badge>
        </button>
        <IconButton :label="`Close ${tab.title}`" class="size-6 shrink-0" @click="closeTab(tab.id)">
          <X class="size-3" />
        </IconButton>
      </div>
    </div>
    <IconButton label="New chat" class="shrink-0" @click="newChat()">
      <Plus class="size-3.5" />
    </IconButton>
    <Popover :open="historyOpen" align="end" :raised="props.raised" tooltip="Chat history" @update:open="(value: boolean) => (historyOpen = value)">
      <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Chat history">
        <History class="size-3.5" />
      </Button>
      <template #content>
        <AssistantHistory :read-only="props.readOnly" class="-m-3 max-h-96" />
      </template>
    </Popover>
    <slot name="end" />
  </div>
</template>
