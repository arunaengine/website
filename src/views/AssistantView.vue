<script setup lang="ts">
// The assistant on a page of its own: a chat list that folds away beside one
// full-height chat column whose message list is the only scroller on the page.
import { computed, onMounted, onScopeDispose, onUnmounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import AssistantChat from '@/components/assistant/AssistantChat.vue'
import AssistantHistory from '@/components/assistant/AssistantHistory.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import { ensureKnownBuckets, useAssistantChat } from '@/composables/useAssistantChat'
import { useAruna } from '@/composables/useAruna'
import { assistantPageOpen } from '@/composables/assistantState'
import { provideLeaveHandler } from '@/composables/useAssistantObject'
import { readStored, storeValue } from '@/composables/aruna/state'
import { MessageSquare, Minimize2, PanelLeft, Pencil, Plus, Settings } from '@lucide/vue'

const SIDEBAR_KEY = 'aruna.assistant.sidebar'

const router = useRouter()
const { currentUser } = useAruna()
const {
  messages,
  available,
  chats,
  activeChatId,
  historyReady,
  hidePanel,
  showPanel,
  newChat,
  renameChat,
  ensureProviders,
} = useAssistantChat()

// Open on wide screens unless the user closed it.
const sidebarOpen = ref(readStored(SIDEBAR_KEY) !== 'closed')
const drawerOpen = ref(false)
// Below md the chat list is a drawer; the inline column only exists above it.
const wide = ref(true)
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const query = window.matchMedia('(min-width: 768px)')
  const onChange = (event: MediaQueryListEvent) => {
    wide.value = event.matches
  }
  wide.value = query.matches
  query.addEventListener('change', onChange)
  onScopeDispose(() => query.removeEventListener('change', onChange))
}
// Only the inline column carries its own toggle; the drawer opens from the
// chat header.
const railOpen = computed(() => sidebarOpen.value && wide.value)
const renaming = ref(false)
const titleDraft = ref('')
const chatName = computed<string>(() => {
  for (const chat of chats.value) if (chat.id === activeChatId.value) return chat.title
  return 'New chat'
})

onMounted(() => {
  hidePanel()
  assistantPageOpen.value = true
  if (currentUser.value) ensureProviders()
  ensureKnownBuckets()
})
onUnmounted(() => {
  assistantPageOpen.value = false
})

function toggleSidebar() {
  if (!wide.value) {
    drawerOpen.value = !drawerOpen.value
    return
  }
  sidebarOpen.value = !sidebarOpen.value
  storeValue(SIDEBAR_KEY, sidebarOpen.value ? 'open' : 'closed')
}

function startChat() {
  drawerOpen.value = false
  newChat()
}

function beginRename() {
  if (!available.value || !historyReady.value) return
  titleDraft.value = chatName.value
  renaming.value = true
}

function commitRename() {
  if (renaming.value && activeChatId.value) renameChat(activeChatId.value, titleDraft.value)
  renaming.value = false
}

// A link that really navigates leaves this page, so the chat comes along.
provideLeaveHandler(() => showPanel())

// Back to wherever the chat was opened from, with the window showing it.
function continueInWindow() {
  showPanel()
  if (window.history.length > 1) router.back()
  else void router.push({ name: 'dashboard' })
}
</script>

<template>
  <div class="flex h-[calc(100dvh-8.5rem)] min-h-0 overflow-hidden md:h-[calc(100dvh-3.5rem)]">
    <aside
      v-if="railOpen"
      aria-label="Chat list"
      class="hidden w-72 max-w-[80vw] shrink-0 flex-col border-r border-border bg-muted/20 md:flex"
    >
      <div class="flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle pl-3 pr-2">
        <h2 class="mr-auto type-card-title">Chats</h2>
        <Button variant="outline" size="sm" :disabled="!available || !historyReady" @click="startChat"><Plus class="size-3.5" /> New chat</Button>
        <Button
          variant="ghost"
          size="icon-sm"
          :aria-pressed="sidebarOpen"
          aria-label="Toggle the chat list"
          title="Toggle the chat list"
          @click="toggleSidebar"
        >
          <PanelLeft class="size-4" />
        </Button>
      </div>
      <AssistantHistory v-if="historyReady" :read-only="!available" class="min-h-0 flex-1" />
      <div v-else class="min-h-0 flex-1" aria-hidden="true" />
    </aside>

    <Dialog :open="drawerOpen && !wide" @update:open="(value: boolean) => (drawerOpen = value)">
      <DialogContent class="flex h-[80dvh] flex-col gap-0 overflow-hidden p-0">
        <div class="flex h-14 shrink-0 items-center border-b border-border-subtle px-4 pr-12">
          <DialogTitle class="text-base" :icon="MessageSquare">Chats</DialogTitle>
          <DialogDescription class="sr-only">Your chats with the assistant.</DialogDescription>
        </div>
        <AssistantHistory v-if="historyReady" :read-only="!available" class="min-h-0 flex-1" />
        <div v-else class="min-h-0 flex-1" aria-hidden="true" />
        <div class="shrink-0 border-t border-border-subtle p-2">
          <Button
            variant="outline"
            size="sm"
            class="w-full"
            :disabled="!available || !historyReady"
            @click="startChat"
          >
            <Plus class="size-3.5" /> New chat
          </Button>
        </div>
      </DialogContent>
    </Dialog>

    <div class="@container relative flex min-w-0 flex-1 flex-col">
      <div v-if="available && !messages.length" class="empty-ground pointer-events-none absolute inset-0" aria-hidden="true" />
      <header class="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-background px-3">
        <Button
          v-if="!railOpen"
          variant="ghost"
          size="icon-sm"
          class="shrink-0"
          :aria-pressed="sidebarOpen"
          aria-label="Toggle the chat list"
          title="Toggle the chat list"
          @click="toggleSidebar"
        >
          <PanelLeft class="size-4" />
        </Button>
        <Button
          v-if="!railOpen"
          variant="ghost"
          size="sm"
          class="shrink-0"
          aria-label="Start a new chat"
          :disabled="!available || !historyReady"
          @click="startChat"
        >
          <Plus class="size-3.5" /> New chat
        </Button>
        <div class="flex min-w-0 flex-1 items-center">
          <Input
            v-if="renaming"
            v-model="titleDraft"
            class="h-7 min-w-0 max-w-64 text-sm"
            aria-label="Chat name"
            @keydown.enter.prevent="commitRename"
            @keydown.esc.prevent="renaming = false"
            @blur="commitRename"
          />
          <!-- An empty chat has no name worth showing; its row in the list renames it. -->
          <button
            v-else-if="messages.length || chatName !== 'New chat'"
            type="button"
            class="flex min-w-0 items-center gap-2 rounded px-1 type-card-title hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :title="`Rename ${chatName}`"
            @click="beginRename"
          >
            <span class="truncate">{{ chatName }}</span>
            <Pencil class="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden="true" />
          </button>
        </div>
        <div class="page-actions flex shrink-0 items-center gap-2">
          <Button variant="outline" size="icon-sm" class="shrink-0" aria-label="Continue in the window" title="Continue in the window" @click="continueInWindow">
            <Minimize2 class="size-4" />
          </Button>
          <span class="inline-flex max-sm:hidden"><DocsLink topic="assistant" section="What the assistant can do" label="Assistant guide" button /></span>
        </div>
      </header>

      <div v-if="!available" class="flex min-h-0 flex-1 items-center justify-center p-6">
        <EmptyState
          title="No provider ready"
          description="Add one in Settings"
        >
          <template #icon><MessageSquare class="h-6 w-6" /></template>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'settings', query: { tab: 'assistant' } }">
              <Settings class="size-3.5 shrink-0" aria-hidden="true" /> Assistant settings
            </RouterLink>
          </Button>
        </EmptyState>
      </div>

      <!-- An empty chat has its message box in the middle, below the name and above a few ways to begin;
           with the first message the same box moves to the lower edge. -->
      <AssistantChat v-else-if="historyReady" size="full" />
    </div>
  </div>
</template>
