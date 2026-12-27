<script setup lang="ts">
// Browser-local conversation switcher. The composable owns persistence and
// turn cancellation; this component only presents the named chat records.
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import { computed, ref, type Ref } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import Pagination from '@/components/ui/Pagination.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { useLocalPicker } from '@/composables/usePicker'
import type { AssistantChatRecord } from '@/lib/assistant/chatHistory'
import { relativeTime } from '@/lib/utils'
import { Check, Ellipsis, Pencil, Trash2, X } from '@lucide/vue'

const props = withDefaults(defineProps<{
  readOnly?: boolean
  /** Set inside the assistant panel, whose layer lies above every other menu. */
  raised?: boolean
}>(), { readOnly: false, raised: false })

const { chats, activeChatId, historyReady, unreadChats, selectChat, deleteChat, renameChat } = useAssistantChat()
// A long history is searched by name and paged, never rendered whole.
const list = useLocalPicker<AssistantChatRecord>(chats as Ref<readonly AssistantChatRecord[]>, (chat) => chat.title)
const range = computed(() => {
  const first = (list.page.value - 1) * list.pageSize.value
  return `${first + 1}-${first + list.items.value.length} of ${list.total.value}`
})
const editingId = ref<string | null>(null)
const draftTitle = ref('')
// The chat whose deletion waits for confirmation.
const deleting = ref<AssistantChatRecord | null>(null)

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

function confirmDelete() {
  if (deleting.value) deleteChat(deleting.value.id)
  deleting.value = null
}

function when(updatedAt: number): string {
  return relativeTime(new Date(updatedAt).toISOString())
}
</script>

<template>
  <section aria-label="Assistant chats" class="flex max-h-[calc(var(--radix-popover-content-available-height,100dvh)-0.5rem)] min-h-0 flex-col overflow-hidden">
    <div v-if="!historyReady" class="shrink-0 px-3 py-2"><Spinner label="Loading the chats" /></div>

    <EmptyState
      v-if="historyReady && !chats.length"
      compact
      title="No chats yet"
      class="m-3 shrink-0"
    />

    <Input v-if="historyReady && chats.length > 10" v-model="list.query.value" type="search" class="mx-3 mb-1 mt-3 h-8 w-auto shrink-0 text-[13px]" placeholder="Find a chat" aria-label="Find a chat" />
    <ul v-if="historyReady && chats.length" class="scrollbar-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto py-1.5">
      <li
        v-for="chat in list.items.value"
        :key="chat.id"
        class="group mx-1.5 flex min-w-0 items-center gap-1 rounded-lg pl-2 pr-1.5"
        :class="activeChatId === chat.id ? 'bg-chosen ring-1 ring-inset ring-chosen-edge' : 'hover:bg-muted/40'"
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
              <span class="truncate text-[13px] leading-[18px] text-foreground" :class="activeChatId === chat.id ? 'font-medium' : ''">
                {{ chat.title }}
              </span>
              <Badge v-if="unreadChats[chat.id]" size="sm" class="shrink-0 tabular-nums" :title="`${unreadChats[chat.id]} not read yet`">{{ unreadChats[chat.id] }}</Badge>
            </span>
            <span v-if="chat.messages.length" class="mt-0.5 flex gap-x-3 text-xs text-muted-foreground">
              <span>{{ when(chat.updatedAt) }}</span><span>{{ chat.messages.length }} {{ chat.messages.length === 1 ? 'message' : 'messages' }}</span>
            </span>
          </button>
          <DropdownMenu v-if="!props.readOnly">
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground" :aria-label="`Actions for ${chat.title}`" :title="`Actions for ${chat.title}`"><Ellipsis class="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-40" :class="props.raised ? 'z-[var(--z-assistant-modal)]' : ''">
              <DropdownMenuItem :aria-label="`Rename ${chat.title}`" @click="beginRename(chat.id, chat.title)"><Pencil class="size-3.5" /> Rename</DropdownMenuItem>
              <DropdownMenuItem class="text-destructive focus:text-destructive" :aria-label="`Delete ${chat.title}`" @click="deleting = chat"><Trash2 class="size-3.5" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </li>
    </ul>
    <div v-if="historyReady && list.pages.value > 1" class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">
      <span class="tabular-nums">{{ range }}</span>
      <Pagination :page="list.page.value" :page-count="list.pages.value" :has-next="list.hasNext.value" @update:page="(value: number) => (list.page.value = value)" />
    </div>
    <ConfirmDialog
      :open="deleting !== null"
      :title="`Delete ${deleting?.title ?? ''}`"
      description="The chat is deleted on all your devices. It cannot be undone."
      confirm-label="Delete"
      :raised="props.raised"
      @update:open="(open: boolean) => { if (!open) deleting = null }"
      @confirm="confirmDelete"
    />
  </section>
</template>
