<script setup lang="ts">
// Round bottom right button that opens the assistant panel, with a mark while no provider can
// answer. Hidden until a provider is set up, while the panel or the assistant page shows the
// chat, and while the assistant feature is off for the person's group or hidden by them.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Sparkles } from '@lucide/vue'
import { assistantAvailable, assistantOpen, assistantPageOpen, assistantUnread, assistantWarning } from '@/composables/assistantState'
import { uploadQueueItems } from '@/composables/uploadQueueState'
import { usePortalFeatures } from '@/composables/usePortalFeatures'

const { shown } = usePortalFeatures()

const label = computed(() => {
  if (assistantWarning.value) return `Assistant. ${assistantWarning.value}`
  if (!assistantUnread.value) return 'Assistant'
  return `Assistant, ${assistantUnread.value} background ${assistantUnread.value === 1 ? 'update' : 'updates'}`
})
// The transfers panel owns the corner while uploads run: step left of it, hide on phones.
const transfers = computed(() => uploadQueueItems.value.length > 0)

// On a phone the button leaves while the page scrolls down, so it never covers what is read, and is
// back on the way up and at the end of the page.
const away = ref(false)
let last = 0
function onScroll() {
  const y = window.scrollY
  if (Math.abs(y - last) < 8) return
  away.value = y > last && y > 120 && y + window.innerHeight < document.documentElement.scrollHeight - 8
  last = y
}
onMounted(() => { if (typeof window !== 'undefined') window.addEventListener?.('scroll', onScroll, { passive: true }) })
onBeforeUnmount(() => { if (typeof window !== 'undefined') window.removeEventListener?.('scroll', onScroll) })

// Lazy so the chat module stays out of the shell chunk.
function open() {
  void import('@/composables/useAssistantChat').then(({ useAssistantChat }) => useAssistantChat().openPanel())
}
</script>

<template>
  <button
    v-if="(assistantAvailable || assistantWarning) && shown('assistant') && !assistantOpen && !assistantPageOpen"
    type="button"
    :title="assistantWarning || 'Assistant'"
    data-tour="top-assistant"
    :aria-label="label"
    data-assistant-layer
    class="pointer-events-auto fixed z-40 inline-flex size-10 items-center md:size-9 justify-center rounded-full bg-aruna-royal text-white shadow-lg ring-2 ring-background transition-[background-color,transform] duration-200 motion-reduce:transition-none hover:bg-[#2b4fa8] dark:hover:bg-[#476dcc] focus-visible:outline-none focus-visible:ring-ring max-md:[body:has([role=dialog][data-state=open])_&]:hidden"
    :class="[transfers ? 'bottom-6 right-[22.5rem] max-md:hidden' : 'bottom-20 right-1.5 md:bottom-5 lg:right-1', away ? 'max-md:translate-y-40' : '']"
    @click="open"
  >
    <Sparkles class="size-5" />
    <span
      v-if="assistantUnread || assistantWarning"
      data-unread
      class="absolute -right-0.5 -top-0.5 size-3 rounded-full bg-mark-warn ring-2 ring-background"
    />
  </button>
</template>
