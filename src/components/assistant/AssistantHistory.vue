<script setup lang="ts">
// Browser-local conversation switcher. The composable owns persistence and
// turn cancellation; this component only presents the named chat records.
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import { ref, type Ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { useLocalPicker } from '@/composables/usePicker'
import type { AssistantChatRecord } from '@/lib/assistant/chatHistory'
import { relativeTime } from '@/lib/utils'
import { Check, Ellipsis, Pencil, Trash2, X } from '@lucide/vue'

const props = withDefaults(defineProps<{ readOnly?: boolean }>(), { readOnly: false })

const { chats, activeChatId, historyReady, unreadChats, selectChat, deleteChat, renameChat } = useAssistantChat()
// A long history is searched by name and paged, never rendered whole.
const list = useLocalPicker<AssistantChatRecord>(chats as Ref<readonly AssistantChatRecord[]>, (chat) => chat.title, 20)
const editingId = ref<string | null>(null)
const draftTitle = ref('')

function beginRename(id: string, title: string) {
  if (props.readOnly) return
  editingId.value = id
  draftTitle.value = title
}

function commitRename() {
  if (props.readOnly || !editingId.value) return
  renameChat(editingId.value, draftTitle.value)
  editingId.value = null
}

function cancelRename() {
  editingId.value = null
  draftTitle.value = ''
}

function when(updatedAt: number): string {
  return relativeTime(new Date(updatedAt).toISOString())
}
</script>

<template>
  <section aria-label="Assistant chats" class="flex min-h-0 flex-col overflow-hidden">
    <div v-if="!historyReady" class="shrink-0 px-3 py-2"><Spinner label="Loading the chats" /></div>

    <EmptyState
      v-if="historyReady && !chats.length"
      compact
      title="No chats yet."
      description="A new conversation appears here once you send the first message."
      class="m-3 shrink-0"
    />

    <Input v-if="historyReady && chats.length > 20" v-model="list.query.value" type="search" class="mx-3 mb-2 h-7 w-auto shrink-0 text-xs" placeholder="Find a chat" aria-label="Find a chat" />
    <ul v-if="historyReady && chats.length" class="scrollbar-thin min-h-0 flex-1 divide-y divide-border-subtle overflow-y-auto">
      <li
        v-for="chat in list.items.value"
        :key="chat.id"
        class="group flex min-w-0 items-center gap-1 pl-2.5 pr-2"
        :class="activeChatId === chat.id ? 'bg-primary/[0.09] shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.16)]' : 'hover:bg-muted/40'"
      >
        <template v-if="editingId === chat.id && !props.readOnly">
          <Input
            v-model="draftTitle"
            class="my-1 h-7 min-w-0 flex-1 px-2 text-xs"
            aria-label="Chat name"
            @keydown.enter.prevent="commitRename"
            @keydown.esc.prevent="cancelRename"
          />
          <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Save chat name" @click="commitRename">
            <Check class="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Cancel renaming chat" @click="cancelRename">
            <X class="size-3.5" />
          </Button>
        </template>

        <template v-else>
          <button
            type="button"
            class="min-w-0 flex-1 rounded-md px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :aria-current="activeChatId === chat.id ? 'page' : undefined"
            @click="selectChat(chat.id)"
            @dblclick="beginRename(chat.id, chat.title)"
          >
            <span class="flex min-w-0 items-center gap-1.5">
              <span
                v-if="unreadChats[chat.id]"
                class="size-1.5 shrink-0 rounded-full bg-primary"
                :title="`${unreadChats[chat.id]} background ${unreadChats[chat.id] === 1 ? 'update' : 'updates'}`"
              />
              <span class="truncate text-[13px] leading-[18px] text-foreground" :class="activeChatId === chat.id ? 'font-medium' : ''">
                {{ chat.title }}
              </span>
            </span>
            <span class="mt-0.5 block truncate text-xs text-muted-foreground">
              {{ when(chat.updatedAt) }}{{ chat.messages.length ? `, ${chat.messages.length} ${chat.messages.length === 1 ? 'message' : 'messages'}` : ', no messages yet' }}
            </span>
          </button>
          <DropdownMenu v-if="!props.readOnly">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground" :aria-label="`Actions for ${chat.title}`" :title="`Actions for ${chat.title}`"><Ellipsis class="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-40">
              <DropdownMenuItem :aria-label="`Rename ${chat.title}`" @click="beginRename(chat.id, chat.title)"><Pencil class="size-3.5" /> Rename</DropdownMenuItem>
              <DropdownMenuItem class="text-destructive focus:text-destructive" :aria-label="`Delete ${chat.title}`" @click="deleteChat(chat.id)"><Trash2 class="size-3.5" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </li>
    </ul>
    <div v-if="historyReady && list.pages.value > 1" class="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-xs text-muted-foreground">
      <span class="tabular-nums">Page {{ list.page.value }} of {{ list.pages.value }}</span>
      <span class="flex gap-1">
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!list.hasPrevious.value" @click="list.previousPage()">Previous</Button>
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!list.hasNext.value" @click="list.nextPage()">Next</Button>
      </span>
    </div>
  </section>
</template>
