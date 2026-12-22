<script setup lang="ts">
// Floating assistant panel, bottom-right, mounted at the layout like the
// transfers panel. The tool loop runs here in the browser; the node only
// serves the tools and proxies the provider.
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import AssistantChatTabs from '@/components/assistant/AssistantChatTabs.vue'
import AssistantFileDialog from '@/components/assistant/AssistantFileDialog.vue'
import ChatComposer from '@/components/assistant/ChatComposer.vue'
import MessageList from '@/components/assistant/MessageList.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { FileJson2, Maximize2, Package, X } from '@lucide/vue'

const router = useRouter()
const {
  open,
  working,
  workingLabel,
  messages,
  pending,
  draft,
  hidePanel,
  closePanel,
  retry,
} = useAssistantChat()

const deleteCallId = computed(() =>
  (pending.value?.always ? pending.value.request.id : undefined))

// Two ways to begin; each only fills the message box.
const STARTS = [
  { text: 'Describe a dataset', icon: FileJson2 },
  { text: 'Show the largest buckets', icon: Package },
]

// The same conversation continues on the page; the panel steps aside.
function openFullView() {
  hidePanel()
  void router.push({ name: 'assistant' })
}
</script>

<template>
  <!-- Above the modal layer, and clickable again while a modal has switched
       body pointer events off; the marker keeps a click here from dismissing
       the dialog underneath. -->
  <div
    v-if="open"
    data-assistant-layer
    class="pointer-events-auto fixed inset-x-2 bottom-20 z-[var(--z-assistant)] flex h-[min(32rem,calc(100dvh-9.5rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg md:inset-x-auto md:bottom-6 md:right-6 md:h-[min(32rem,calc(100dvh-6rem))] md:w-96"
    role="dialog"
    aria-label="Aruna assistant"
  >
    <!-- The chats and the panel's own buttons share one row; the empty chat below says whose they are. -->
    <AssistantChatTabs raised>
      <template #end>
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Open the full view" title="Open the full view" @click="openFullView">
          <Maximize2 class="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Close the assistant" title="Close" @click="closePanel">
          <X class="size-3.5" />
        </Button>
      </template>
    </AssistantChatTabs>

    <MessageList
      :messages="messages"
      :working="working"
      :working-label="workingLabel"
      :delete-call-id="deleteCallId"
      @decide="(approved) => pending?.decide(approved)"
      @retry="retry"
    >
      <template #start>
        <button v-for="start in STARTS" :key="start.text" type="button" class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" @click="draft = start.text"><component :is="start.icon" class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />{{ start.text }}</button>
      </template>
    </MessageList>

    <div class="border-t border-border-subtle px-3 py-2">
      <ChatComposer raised />
    </div>

    <AssistantFileDialog raised />
  </div>
</template>
