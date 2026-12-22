<script setup lang="ts">
// The open chats as tabs above one conversation. A new tab keeps the others, and the menu closes the
// open one, whose chat stays in the history. The history opens from here wherever the chat shows. The
// place around the chat adds its entries with `menu` and its buttons with `end`.
import { computed, ref, watch, type Ref } from 'vue'
import { Ellipsis, History, MessageSquareX, Plus } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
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

// The only tab with an empty chat stays: closing it would open the same again.
const closable = computed(() => tabs.value.length > 1 || Boolean(records.value.find((chat) => chat.id === activeChatId.value)?.messages?.length))

// A chat opened from the history shows at once, so the list steps aside.
watch(activeChatId, () => {
  historyOpen.value = false
})
</script>

<template>
  <div class="flex min-w-0 shrink-0 items-center gap-1 border-b border-border-subtle px-2" data-chat-tabs>
    <div role="tablist" aria-label="Open chats" class="scrollbar-thin -mb-px flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="tab.active"
        :title="tab.title"
        class="relative flex h-11 min-w-16 max-w-44 shrink items-center gap-1.5 rounded-t-md px-2 text-[13px] font-medium after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        :class="tab.active ? 'text-foreground after:bg-mark-royal' : 'text-muted-foreground'"
        @click="selectChat(tab.id)"
      >
        <span class="truncate">{{ tab.title }}</span>
        <Spinner v-if="tab.streaming" label="Answering" class="shrink-0" />
        <Badge v-else-if="tab.unread" size="sm" class="shrink-0 tabular-nums">{{ tab.unread }}</Badge>
      </button>
    </div>
    <IconButton label="New chat" class="shrink-0" @click="newChat()">
      <Plus class="size-4" />
    </IconButton>
    <Popover :open="historyOpen" align="end" :raised="props.raised" tooltip="Chat history" @update:open="(value: boolean) => (historyOpen = value)">
      <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Chat history">
        <History class="size-4" />
      </Button>
      <template #content>
        <AssistantHistory :read-only="props.readOnly" :raised="props.raised" class="-m-3 max-h-96" />
      </template>
    </Popover>
    <DropdownMenu v-if="closable || $slots.menu">
      <DropdownMenuTrigger as-child>
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Chat actions" title="Chat actions"><Ellipsis class="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" :class="props.raised ? 'z-[var(--z-assistant-modal)]' : ''">
        <slot name="menu" />
        <DropdownMenuItem v-if="closable" class="cursor-pointer" @select="closeTab(activeChatId)"><MessageSquareX class="size-3.5" /> Close chat</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <slot name="end" />
  </div>
</template>
