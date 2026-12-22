<script setup lang="ts">
// The assistant on a page of its own: a chat list that folds away beside one
// full-height chat column whose message list is the only scroller on the page.
import IconTile from '@/components/ui/IconTile.vue'
import { computed, onMounted, onScopeDispose, onUnmounted, ref, type Component } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import AssistantFileDialog from '@/components/assistant/AssistantFileDialog.vue'
import AssistantHistory from '@/components/assistant/AssistantHistory.vue'
import AssistantSettings from '@/components/assistant/AssistantSettings.vue'
import ChatComposer from '@/components/assistant/ChatComposer.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import MessageList from '@/components/assistant/MessageList.vue'
import { ensureKnownBuckets, useAssistantChat } from '@/composables/useAssistantChat'
import { useAssistantEditor } from '@/composables/useAssistantEditor'
import { useAruna } from '@/composables/useAruna'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { assistantPageOpen } from '@/composables/assistantState'
import { provideLeaveHandler } from '@/composables/useAssistantObject'
import { readStored, storeValue } from '@/composables/aruna/state'
import { ChevronDown, FileJson2, FileQuestion, ListChecks, MessageSquare, Minimize2, Package, PanelLeft, Pencil, Plus, Search, Settings, Sparkles } from '@lucide/vue'

const SIDEBAR_KEY = 'aruna.assistant.sidebar'

const router = useRouter()
const { currentUser } = useAruna()
const { bridge } = useAssistantEditor()
const { shown } = usePortalFeatures()
const {
  working,
  workingLabel,
  draft,
  messages,
  pending,
  available,
  chats,
  activeChatId,
  historyReady,
  provider,
  model,
  loadModels,
  hidePanel,
  showPanel,
  openWith,
  newChat,
  renameChat,
  ensureProviders,
  retry,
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
const deleteCallId = computed(() =>
  (pending.value?.always ? pending.value.request.id : undefined))
// A suggestion with a route opens that page first, so the tools the question
// needs are there; the profile builder is one such page.
interface Suggestion {
  text: string
  icon: Component
  route?: { name: string }
  subject?: string
}
const prompts = computed<Suggestion[]>(() => [
  ...(bridge.value ? [{ text: 'Explain my draft', icon: FileQuestion }] : []),
  { text: 'Describe a dataset', icon: FileJson2 },
  ...(shown('profiles')
    ? [{ text: 'Build a profile', icon: ListChecks, route: { name: 'profile-new' }, subject: 'the profile form' }]
    : []),
  { text: 'Find datasets on water quality', icon: Search },
  { text: 'Show the largest buckets', icon: Package },
])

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

function useSuggestion(prompt: Suggestion) {
  if (!prompt.route) {
    draft.value = prompt.text
    return
  }
  openWith(prompt.text, prompt.subject)
  void router.push(prompt.route)
}

// A link that really navigates leaves this page, so the chat comes along.
provideLeaveHandler(() => showPanel())

// Back to wherever the chat was opened from, with the panel showing it.
function continueInPanel() {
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

    <div class="flex min-w-0 flex-1 flex-col">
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
          size="icon-sm"
          class="shrink-0"
          aria-label="Start a new chat"
          title="Start a new chat"
          :disabled="!available || !historyReady"
          @click="startChat"
        >
          <Plus class="size-4" />
        </Button>
        <div class="flex min-w-0 flex-1 items-baseline gap-2">
          <span v-if="messages.length || renaming || chatName !== 'New chat'" class="shrink-0 text-sm text-muted-foreground max-sm:hidden">Assistant</span>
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
            class="flex min-w-0 items-center gap-1.5 rounded px-1 text-sm font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :title="`Rename ${chatName}`"
            @click="beginRename"
          >
            <span class="truncate">{{ chatName }}</span>
            <Pencil class="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden="true" />
          </button>
        </div>
        <div class="page-actions flex shrink-0 items-center gap-2">
          <!-- On a phone the settings beside the message box choose the model. -->
          <AssistantSettings side="bottom" align="end">
            <Button variant="outline" size="sm" class="min-w-0 max-w-[14rem] max-sm:hidden" aria-label="Model and provider" @click="loadModels">
              <span class="truncate">{{ model || 'Choose a model' }}</span>
              <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Button>
          </AssistantSettings>
          <Button variant="outline" size="icon-sm" class="shrink-0" aria-label="Continue in the panel" title="Continue in the panel" @click="continueInPanel">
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
      <div v-else-if="historyReady" class="flex min-h-0 flex-1 flex-col" :class="messages.length ? '' : 'overflow-y-auto pb-4'">
        <MessageList
          v-if="messages.length"
          size="full"
          :messages="messages"
          :working="working"
          :working-label="workingLabel"
          :delete-call-id="deleteCallId"
          @decide="(approved) => pending?.decide(approved)"
          @retry="retry"
        />
        <div v-else class="mt-auto flex flex-col items-center gap-3 px-4 pb-5 pt-6 text-center">
          <IconTile :icon="Sparkles" size="xl" />
          <h1 class="type-page-title">Aruna Assistant</h1>
        </div>

        <div class="shrink-0" :class="messages.length ? 'pb-4 pt-2' : ''">
          <div class="chat-column">
            <ChatComposer size="full" />
          </div>
        </div>

        <ul v-if="!messages.length" class="chat-column mb-auto mt-3 grid gap-x-3 sm:grid-cols-2" aria-label="Ways to begin">
          <li v-for="prompt in prompts" :key="prompt.text">
            <button type="button" class="flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" @click="useSuggestion(prompt)">
              <component :is="prompt.icon" class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />{{ prompt.text }}
            </button>
          </li>
        </ul>
      </div>
    </div>

    <AssistantFileDialog />
  </div>
</template>
