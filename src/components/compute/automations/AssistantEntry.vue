<script setup lang="ts">
// "Build with the assistant" above the canvas of a workflow with nothing in it yet: it opens the
// assistant on the chat of this workflow with a start in the message box; nothing is sent before the
// person sends it. Later the Studio's "..." menu opens the same chat through `open`.
import { onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { assistantAvailable, assistantOpen } from '@/composables/assistantState'
import { useAssistantProviders } from '@/composables/useAssistantProviders'
import { ChevronDown, Sparkles } from '@lucide/vue'

const props = defineProps<{
  /** The chat of this workflow; the same subject returns to the same conversation. */
  subject: string
  /** A workflow with nothing in it yet, which the starts are for. */
  fresh: boolean
}>()

const START = 'Help me build this workflow.'
const STARTS = ['Check new reads every night', 'Copy new results to another bucket', 'Tell the group when a run ends']

const { loaded, load } = useAssistantProviders()
onMounted(() => void load())

// Lazy so the chat module stays out of the Studio's chunk until it is used.
async function open(sentence: string) {
  const { useAssistantChat } = await import('@/composables/useAssistantChat')
  const { until } = await import('@vueuse/core')
  const chat = useAssistantChat()
  chat.openPanel()
  await until(chat.historyReady).toBe(true)
  const going = chat.chats.value.some((entry) => entry.subject === props.subject && entry.messages.length > 0)
  chat.openWith(going && !sentence ? '' : sentence || START, props.subject)
}
defineExpose({ open })
</script>

<template>
  <!-- While the panel is open the starts step aside, so it covers none of them. -->
  <div v-if="assistantAvailable && fresh && !assistantOpen" class="contents" data-assistant-entry>
    <DropdownMenu>
      <DropdownMenuTrigger as-child><Button variant="outline" size="sm"><Sparkles class="size-3.5" /> Build with the assistant <ChevronDown class="size-3.5" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="w-72">
        <DropdownMenuItem v-for="sentence in STARTS" :key="sentence" data-start @click="open(sentence)">{{ sentence }}</DropdownMenuItem>
        <DropdownMenuItem @click="open('')">Something else</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
  <p v-else-if="loaded && fresh && !assistantAvailable" class="text-xs text-muted-foreground" data-assistant-entry>
    No AI provider is ready yet.
    <RouterLink :to="{ name: 'settings', query: { tab: 'assistant' } }" class="text-primary hover:underline">Open the assistant settings</RouterLink>
  </p>
</template>
