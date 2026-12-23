<script setup lang="ts">
// The conversation: what was asked, on the person's side, and the answers. It follows the newest turn
// and leaves a reader who scrolled up where they are.
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import AssistantMessage from '@/components/assistant/AssistantMessage.vue'
import FoldRow from '@/components/assistant/FoldRow.vue'
import WorkingDots from '@/components/assistant/WorkingDots.vue'
import IconButton from '@/components/ui/IconButton.vue'
import type { ChatMessage } from '@/lib/assistant/types'
import { formatDateTime, relativeTime } from '@/lib/utils'
import { ArrowDown, Pencil, Radar } from '@lucide/vue'

/** How far above the end still counts as reading the newest turn. */
const END_GAP = 160

const props = withDefaults(defineProps<{
  messages: ChatMessage[]
  /** True while a turn writes into this chat, the person's or a watcher's. */
  working: boolean
  /** An approval waits: its card stands above the message box and nothing is under way. */
  waiting?: boolean
  workingLabel?: string
  /** `full` is the page: larger type and wider bubbles. */
  size?: 'compact' | 'full'
}>(), { workingLabel: 'Working', size: 'compact' })
const emit = defineEmits<{ (e: 'retry', messageId: string): void; (e: 'reuse', text: string): void }>()

const scroller = ref<HTMLElement | null>(null)
const atEnd = ref(true)
// Background updates the reader unfolded to read in full.
const unfolded = ref(new Set<string>())

function toggleUpdate(id: string) {
  const next = new Set(unfolded.value)
  if (!next.delete(id)) next.add(id)
  unfolded.value = next
}

// The answer under way is the newest message, so the indicator sits under it.
const writing = computed(() => {
  const last = props.messages.at(-1)
  return props.working && last?.role === 'assistant' ? last.id : ''
})
/** The person's newest message, the one worth writing again. */
const newest = computed(() => props.messages.filter((message) => message.role === 'user' && !message.marker && !message.background).at(-1)?.id)

function ago(at: number): string {
  return Number.isFinite(at) ? relativeTime(new Date(at).toISOString()) : ''
}

function exact(at: number): string {
  return Number.isFinite(at) ? formatDateTime(at) : ''
}

function distanceToEnd(): number {
  const element = scroller.value
  return element ? element.scrollHeight - element.scrollTop - element.clientHeight : 0
}

function scrollTo(top: number) {
  const element = scroller.value
  if (element && typeof element.scrollTo === 'function') element.scrollTo({ top })
}

/** Where the newest message of the person stands at the top; a longer answer is read from its start. */
function askedTop(): number {
  const element = scroller.value
  const asked = element && typeof element.querySelectorAll === 'function' ? [...element.querySelectorAll<HTMLElement>('[data-asked]')].at(-1) : undefined
  return element && asked ? asked.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop - 12 : Infinity
}

// An open question of the assistant stands at the end and waits, so it is brought into view.
const asking = computed(() => (props.messages.at(-1)?.calls ?? []).some((call) => call.view?.kind === 'question' && !call.view.answer))

function toNewest(force: boolean) {
  const element = scroller.value
  if (!element) return
  const top = askedTop()
  // Who read on past the start of the answer keeps following its end.
  const past = !force && element.scrollTop > top + 4
  scrollTo(asking.value || past ? element.scrollHeight : Math.min(top, element.scrollHeight))
}

// Follow the newest turn, but leave a reader who scrolled up where they are.
// Nearness is read before the DOM grows, so a tall card arriving at once
// cannot push the reader out of range before it is measured.
function follow(force: boolean) {
  const near = distanceToEnd() < END_GAP
  void nextTick(() => {
    if (force || near) toNewest(force)
    measure()
  })
}

function toEnd() {
  scrollTo(scroller.value?.scrollHeight ?? 0)
  measure()
}

// An unmeasurable list counts as read to the end, so the button stays away.
function measure() {
  if (scroller.value) atEnd.value = !(distanceToEnd() > END_GAP)
}

// What the newest turn's tool calls look like: a row appearing, a call
// settling, or a card arriving all change this key.
function callsKey(): string {
  const calls = props.messages.at(-1)?.calls ?? []
  return calls.map((call) => `${call.id}:${call.state}:${call.view ? 'card' : ''}`).join('|')
}

// A new turn or another chat shows the newest question and its answer; streamed text only follows on.
watch(() => `${props.messages.length}:${props.messages.at(-1)?.id ?? ''}`, () => follow(true))
watch(() => props.messages.at(-1)?.text ?? '', () => follow(false))
watch(() => props.messages.at(-1)?.error ?? '', () => follow(false))
watch(callsKey, () => follow(false))
// Held apart from the ref, which is already cleared when the hook runs.
let listening: HTMLElement | null = null
let resized: ResizeObserver | null = null
onMounted(() => {
  follow(true)
  listening = scroller.value
  listening?.addEventListener('scroll', measure)
  if (!listening || typeof ResizeObserver === 'undefined') return
  // The card of an approval takes room from the list; the end stays in view for who was reading there.
  // So does what grows late in an answer under way, such as a card that read its data.
  const inner = listening.firstElementChild
  resized = new ResizeObserver((entries) => {
    if (atEnd.value && (props.working || entries.some((entry) => entry.target === listening))) toNewest(false)
    else measure()
  })
  resized.observe(listening)
  if (inner) resized.observe(inner)
})
onUnmounted(() => {
  listening?.removeEventListener('scroll', measure)
  resized?.disconnect()
})
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col">
    <div ref="scroller" class="chat-scroller scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto w-full" :class="props.size === 'full' ? 'chat-column space-y-7 py-6' : 'space-y-5 px-3 py-3'">
        <template v-for="message in messages" :key="message.id">
          <!-- A watcher's update is machinery, folded like the steps of an answer. -->
          <div v-if="message.background" class="min-w-0 space-y-1.5">
            <FoldRow :open="unfolded.has(message.id)" :label="message.text" @toggle="toggleUpdate(message.id)">
              <template #icon><Radar class="size-4" aria-hidden="true" /></template>
              <time v-if="message.at" class="text-xs text-muted-foreground" :title="exact(message.at)">{{ ago(message.at) }}</time>
            </FoldRow>
          </div>
          <!-- A row the portal wrote for the reader, such as a model change. -->
          <div v-else-if="message.marker" class="flex justify-center">
            <span class="rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-xs text-muted-foreground">
              {{ message.text }}
            </span>
          </div>
          <div v-else-if="message.role === 'user'" class="flex items-end justify-end gap-1.5" data-asked>
            <IconButton v-if="message.id === newest" label="Put it back into the message box" class="size-7 shrink-0 text-muted-foreground max-md:size-9" @click="emit('reuse', message.text)"><Pencil class="size-3.5" /></IconButton>
            <div
              class="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-chosen px-3.5 py-2 leading-relaxed text-foreground"
              :class="props.size === 'full' ? 'text-sm' : 'text-[13px]'"
              :title="exact(message.at) || undefined"
            >{{ message.text }}</div>
          </div>
          <AssistantMessage
            v-else
            :message="message"
            :live="message.id === writing"
            :waiting="props.waiting"
            :working-label="workingLabel"
            :retryable="!props.working"
            :size="props.size"
            @retry="emit('retry', message.id)"
          />
        </template>

        <WorkingDots v-if="working && !writing" :label="workingLabel" />
      </div>
    </div>

    <button
      v-if="!atEnd"
      type="button"
      class="absolute inset-x-0 bottom-2 mx-auto grid size-8 place-items-center rounded-full border border-border bg-card text-foreground shadow-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:size-10"
      title="Scroll to the end"
      @click="toEnd"
    >
      <ArrowDown class="size-4" aria-hidden="true" />
      <span class="sr-only">Scroll to the end</span>
    </button>
  </div>
</template>
