<script setup lang="ts">
// The round button of the assistant, in the lower right corner of every page and always at the same
// place. It shows an answer under way, answers that wait and an approval that is needed. Hidden until
// a provider is set up, while the window or the assistant page shows the chat, and while the feature is
// off for the group or hidden by the person. It also holds the shortcut that opens and closes the window.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ClipboardCheck, Sparkles, TriangleAlert } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import {
  assistantAnswering,
  assistantApproval,
  assistantAvailable,
  assistantOpen,
  assistantPageOpen,
  assistantQuestion,
  assistantUnread,
  assistantWarning,
  dockedOpen,
  noteDocked,
} from '@/composables/assistantState'
import { useAssistantDesk } from '@/composables/useAssistantDesk'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { isShortcut, shortcutName } from '@/lib/shortcut'

/** How long the words beside the button stay; its color and name keep saying the same. */
const WORDS_MS = 10_000

const { shown } = usePortalFeatures()
const { chatWindow } = useAssistantDesk()

const offered = computed(() => (assistantAvailable.value || Boolean(assistantWarning.value)) && shown('assistant'))
const visible = computed(() => offered.value && !assistantOpen.value && !assistantPageOpen.value)
// An open question waits for the person like an answer does.
const waiting = computed(() => assistantUnread.value + (assistantQuestion.value ? 1 : 0))
const label = computed(() => {
  if (assistantWarning.value) return `Assistant. ${assistantWarning.value}`
  if (assistantApproval.value) return 'Assistant, your approval is needed'
  if (waiting.value) return `Assistant, ${waiting.value} ${waiting.value === 1 ? 'answer waits' : 'answers wait'}`
  return assistantAnswering.value ? 'Assistant, answering' : 'Assistant'
})
const title = computed(() => assistantWarning.value || `Assistant (${shortcutName('J')})`)

// The words come once for each approval, at the moment it shows on the button.
const words = ref(false)
let told = ''
let timer: ReturnType<typeof setTimeout> | undefined
watch([assistantApproval, visible], ([id, seen]) => {
  if (!id) words.value = false
  if (!id || !seen || id === told) return
  told = id
  words.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (words.value = false), WORDS_MS)
}, { immediate: true })

// Lazy so the chat module stays out of the shell chunk.
async function chat() {
  const { useAssistantChat } = await import('@/composables/useAssistantChat')
  return useAssistantChat()
}

async function open() {
  words.value = false
  ;(await chat()).openPanel()
}

const button = ref<{ $el: HTMLElement } | null>(null)
// The focus comes back to the button when the window it stood in closes, never from the page.
watch(assistantOpen, (now) => {
  if (now || typeof document === 'undefined') return
  noteDocked(false)
  const from = document.activeElement
  if (from && from !== document.body && !from.closest('[data-assistant-layer]')) return
  void nextTick(() => button.value?.$el?.focus?.({ preventScroll: true }))
}, { flush: 'sync' })

async function onKeydown(event: KeyboardEvent) {
  if (!isShortcut(event, 'J') || event.repeat || !offered.value) return
  event.preventDefault()
  if (assistantPageOpen.value) document.querySelector<HTMLElement>('[data-composer] textarea')?.focus()
  // A window on the Desk stays and takes the focus.
  else if (assistantOpen.value && !chatWindow.value) (await chat()).closePanel()
  else await open()
}
onMounted(() => { if (typeof window !== 'undefined') window.addEventListener?.('keydown', onKeydown) })
onBeforeUnmount(() => {
  clearTimeout(timer)
  if (typeof window !== 'undefined') window.removeEventListener?.('keydown', onKeydown)
})

// After a reload a docked window comes back as soon as the assistant is ready.
const reopens = watch(offered, (ready) => {
  if (!ready) return
  void nextTick(() => reopens())
  if (dockedOpen() && !assistantOpen.value && !assistantPageOpen.value) void open()
}, { immediate: true })
</script>

<template>
  <Button
    v-if="visible"
    ref="button"
    type="button"
    :title="title"
    :aria-label="label"
    aria-haspopup="dialog"
    aria-keyshortcuts="Control+J Meta+J"
    data-tour="top-assistant"
    data-assistant-layer
    class="pointer-events-auto fixed bottom-[var(--corner-floor)] right-[var(--corner)] z-40 size-11 rounded-full p-0 shadow-lg ring-2 ring-background ring-offset-0 focus-visible:ring-ring max-md:[body:has([role=dialog][data-state=open],[data-selection-bar])_&]:hidden"
    :class="assistantApproval ? 'bg-mark-warn hover:bg-mark-warn dark:hover:bg-mark-warn' : ''"
    @click="open"
  >
    <component :is="assistantApproval ? ClipboardCheck : Sparkles" class="size-5" aria-hidden="true" />
    <svg v-if="assistantAnswering" data-answering viewBox="0 0 56 56" fill="none" stroke-width="2.5" class="pointer-events-none absolute -inset-1.5 size-14 text-primary motion-safe:animate-spin" aria-hidden="true">
      <circle cx="28" cy="28" r="26" stroke="var(--mark-track)" />
      <circle cx="28" cy="28" r="26" stroke="currentColor" stroke-dasharray="48 116" stroke-linecap="round" />
    </svg>
    <span v-if="assistantWarning" data-warning class="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full border border-status-warn-edge bg-status-warn-ground text-status-warn"><TriangleAlert class="size-3" aria-hidden="true" /></span>
    <span v-else-if="waiting && !assistantApproval" data-unread class="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border border-primary bg-card px-1 text-xs font-semibold leading-none tabular-nums text-primary">{{ waiting }}</span>
    <span v-if="words" data-words class="absolute right-full top-1/2 mr-3 -translate-y-1/2 rounded-lg border border-status-warn-edge bg-popover px-3 py-2 text-[13px] font-medium leading-4 text-popover-foreground shadow-lg">Your approval is needed</span>
  </Button>
  <!-- What a modal hides from a screen reader leaves out live regions and what stands beside them, so
       the window stays reachable over a dialog of the page. -->
  <span class="sr-only" role="status" aria-live="polite">{{ visible && assistantApproval ? 'The assistant needs your approval' : '' }}</span>
</template>
