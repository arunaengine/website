<script setup lang="ts">
// The head of a chat: its name, or the open chats as tabs once there are several, with New chat and
// the history. The place around the chat adds its own buttons with `end`; beside tabs they would take
// the room of the names, so they then stand in a row of their own above.
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Check, ChevronDown, History, Plus, X } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import Popover from '@/components/ui/Popover.vue'
import Spinner from '@/components/ui/Spinner.vue'
import AssistantHistory from '@/components/assistant/AssistantHistory.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import type { AssistantChatRecord } from '@/lib/assistant/chatHistory'

/** The least width a tab keeps, and the button that lists the tabs without room. */
const TAB_WIDTH = 104
const MORE_WIDTH = 48

const props = withDefaults(defineProps<{
  raised?: boolean
  readOnly?: boolean
  /** As high as the top bar of the portal, where the head stands beside it. */
  tall?: boolean
}>(), { raised: false, readOnly: false, tall: false })

const { chats, openTabIds, activeChatId, streamingChatId, unreadChats, selectChat, closeTab, newChat, renameChat } = useAssistantChat()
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
const several = computed(() => tabs.value.length > 1)
const name = computed(() => tabs.value.find((tab) => tab.active)?.title ?? 'New chat')

// The tabs never scroll sideways: those without room wait in a list, the open one always shows.
const strip = ref<HTMLElement | null>(null)
const { width } = useElementSize(strip)
const shownTabs = computed(() => {
  const all = tabs.value
  if (!width.value || all.length * TAB_WIDTH <= width.value) return all
  const room = Math.max(1, Math.floor((width.value - MORE_WIDTH) / TAB_WIDTH))
  const first = all.slice(0, room)
  const active = all.find((tab) => tab.active)
  return active && !first.includes(active) ? [...first.slice(0, -1), active] : first
})
const restTabs = computed(() => tabs.value.filter((tab) => !shownTabs.value.includes(tab)))

const renaming = ref(false)
const title = ref('')
const field = ref<{ $el: HTMLInputElement } | null>(null)
/** Turns the name of the open chat into a field. */
function rename() {
  title.value = name.value
  renaming.value = true
  void nextTick(() => field.value?.$el?.select?.())
}
function keepName() {
  if (renaming.value && title.value.trim()) renameChat(activeChatId.value, title.value)
  renaming.value = false
}

// A chat opened from the history shows at once, so the list steps aside.
watch(activeChatId, () => {
  historyOpen.value = false
  renaming.value = false
})

defineExpose({ rename })
</script>

<template>
  <!-- On a phone its buttons are large enough for a thumb. -->
  <div class="min-w-0 shrink-0 border-b border-border-subtle max-md:[&_.size-8]:size-10" data-chat-tabs>
    <div v-if="several && $slots.end" class="flex items-center gap-0.5 pl-4 pr-2" :class="props.tall ? 'h-14' : 'h-11'">
      <h2 class="min-w-0 flex-1 truncate type-card-title">Assistant</h2>
      <slot name="end" />
    </div>
    <div class="flex items-center gap-0.5 pr-2" :class="several ? 'h-11 pl-2' : props.tall ? 'h-14 pl-4' : $slots.end ? 'h-12 pl-4' : 'h-11 pl-4'">
      <div v-if="renaming" class="flex min-w-0 flex-1 items-center gap-0.5 pr-1">
        <Input ref="field" v-model="title" class="h-8 min-w-0 flex-1" aria-label="Chat name" @keydown.enter.prevent="keepName" @keydown.esc.prevent="renaming = false" @blur="keepName" />
        <IconButton label="Save the name" class="shrink-0" @mousedown.prevent @click="keepName"><Check class="size-4" /></IconButton>
      </div>
      <div v-else-if="several" ref="strip" role="tablist" aria-label="Open chats" class="flex min-w-0 flex-1 items-center gap-1 self-stretch overflow-hidden">
        <div v-for="tab in shownTabs" :key="tab.id" role="presentation" class="relative flex h-full min-w-0 max-w-48 flex-1 items-center">
          <button
            type="button"
            role="tab"
            :aria-selected="tab.active"
            :title="tab.title"
            class="relative flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-t-md pl-2 text-left text-[13px] font-medium after:absolute after:inset-x-px after:bottom-0 after:h-[3px] after:bar-cut hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            :class="tab.active ? 'pr-8 text-foreground after:bg-mark-royal' : 'pr-2 text-muted-foreground'"
            @click="selectChat(tab.id)"
          >
            <span class="truncate">{{ tab.title }}</span>
            <Spinner v-if="tab.streaming" label="Answering" class="shrink-0" />
            <Badge v-else-if="tab.unread" size="sm" class="shrink-0 tabular-nums">{{ tab.unread }}</Badge>
          </button>
          <IconButton v-if="tab.active" label="Close chat" class="absolute right-1 size-6" @click="closeTab(tab.id)"><X class="size-3.5" /></IconButton>
        </div>
        <DropdownMenu v-if="restTabs.length">
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="sm" class="shrink-0 gap-0.5 px-1.5 text-muted-foreground" :aria-label="`${restTabs.length} more open chats`" title="More open chats">{{ restTabs.length }}<ChevronDown class="size-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" :class="props.raised ? 'z-[var(--z-assistant-modal)]' : ''">
            <DropdownMenuItem v-for="tab in restTabs" :key="tab.id" class="max-w-72" @select="selectChat(tab.id)">
              <span class="min-w-0 flex-1 truncate">{{ tab.title }}</span>
              <Badge v-if="tab.unread" size="sm" class="shrink-0 tabular-nums">{{ tab.unread }}</Badge>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <!-- On the Desk the window has a title of its own above. -->
      <h2 v-else class="min-w-0 flex-1 truncate" :class="$slots.end ? 'type-card-title' : 'text-[13px] font-medium text-foreground'" :title="name">{{ name }}</h2>

      <IconButton label="New chat" class="shrink-0" @click="newChat()"><Plus class="size-4" /></IconButton>
      <Popover :open="historyOpen" align="end" :raised="props.raised" tooltip="Chat history" @update:open="(value: boolean) => (historyOpen = value)">
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Chat history"><History class="size-4" /></Button>
        <template #content>
          <AssistantHistory :read-only="props.readOnly" :raised="props.raised" class="-m-3" />
        </template>
      </Popover>
      <slot v-if="!several" name="end" />
    </div>
  </div>
</template>
