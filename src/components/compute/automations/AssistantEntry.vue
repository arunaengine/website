<script setup lang="ts">
// "Build with the assistant" above the Studio's canvas: it opens the assistant on the chat of this
// workflow with a start in the message box; nothing is sent before the person sends it. Without a
// ready provider it says so in one line, with the way to set one up.
import { onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import { assistantAvailable, assistantOpen } from '@/composables/assistantState'
import { useAssistantProviders } from '@/composables/useAssistantProviders'
import { Sparkles } from '@lucide/vue'

const props = defineProps<{
  /** The chat of this workflow; the same subject returns to the same conversation. */
  subject: string
  /** A workflow with nothing in it yet is offered a few starts. */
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
</script>

<template>
  <div v-if="assistantAvailable" class="flex flex-wrap items-center gap-2" data-assistant-entry>
    <Button variant="outline" size="sm" @click="open('')"><Sparkles class="size-3.5" /> Build with the assistant</Button>
    <!-- While the panel is open the starts step aside, so it covers none of them. -->
    <template v-if="fresh && !assistantOpen">
      <Button v-for="sentence in STARTS" :key="sentence" variant="outline" size="sm" data-start @click="open(sentence)">{{ sentence }}</Button>
    </template>
  </div>
  <p v-else-if="loaded" class="text-xs text-muted-foreground" data-assistant-entry>
    No AI provider is ready yet.
    <RouterLink :to="{ name: 'settings', query: { tab: 'assistant' } }" class="text-primary hover:underline">Open the assistant settings</RouterLink>
  </p>
</template>
