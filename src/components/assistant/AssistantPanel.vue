<script setup lang="ts">
// Floating assistant panel, bottom-right, mounted at the layout like the
// transfers panel. The tool loop runs here in the browser; the node only
// serves the tools and proxies the provider.
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import AssistantChatTabs from '@/components/assistant/AssistantChatTabs.vue'
import AssistantStarts from '@/components/assistant/AssistantStarts.vue'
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
    class="pointer-events-auto fixed inset-x-2 bottom-20 z-[var(--z-assistant)] flex max-h-[min(32rem,calc(100dvh-9.5rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg md:inset-x-auto md:bottom-6 md:right-6 md:max-h-[min(32rem,calc(100dvh-6rem))] md:w-96"
    :class="messages.length ? 'h-full' : ''"
    role="dialog"
    aria-label="Aruna assistant"
  >
    <!-- The chats and the panel's own buttons share one row; the empty chat below says whose they are.
         An empty chat is as high as what it holds, a conversation takes the whole height. -->
    <AssistantChatTabs raised>
      <template #menu>
        <DropdownMenuItem class="cursor-pointer" @select="openFullView"><Maximize2 class="size-3.5" /> Open the full view</DropdownMenuItem>
      </template>
      <template #end>
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Close the assistant" title="Close" @click="closePanel">
          <X class="size-4" />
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
        <AssistantStarts :starts="STARTS" @pick="(index) => (draft = STARTS[index]!.text)" />
      </template>
    </MessageList>

    <div class="border-t border-border-subtle px-3 py-2">
      <ChatComposer raised />
    </div>

    <AssistantFileDialog raised />
  </div>
</template>
