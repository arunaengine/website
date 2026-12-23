<script setup lang="ts">
// The open approval, directly above the message box: what will happen, to what, and the two answers. It
// takes no click in its first moments, so a press meant for what stood there before decides nothing, and
// no key decides on its own. Every approval has a card of its own (its key is the call), so the moment
// starts anew for the next one. The rest of a long call and the call as sent open in a dialog.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Check, X } from '@lucide/vue'
import ApprovalDetails from '@/components/assistant/ApprovalDetails.vue'
import ApprovalFacts from '@/components/assistant/ApprovalFacts.vue'
import ApprovalFiles from '@/components/assistant/ApprovalFiles.vue'
import ContentPeek from '@/components/assistant/ContentPeek.vue'
import { thingIcon } from '@/components/assistant/things'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import PageTile from '@/components/ui/PageTile.vue'
import { useApproval } from '@/composables/useApproval'
import { loadStored, type PendingApproval } from '@/composables/useAssistantChat'
import { peekLines } from '@/lib/assistant/peekLines'
import { formatCount } from '@/lib/formatCount'

/** A value of more characters may not fit its two lines in the narrow window. */
const TWO_LINES = 70
/** How long the card lets every press pass after it came up. */
const GUARD_MS = 700

const props = withDefaults(defineProps<{
  pending: PendingApproval
  /** The chat is high enough for a longer look at files and content. */
  roomy?: boolean
  /** Set in the floating window, so the details open above it. */
  raised?: boolean
}>(), { roomy: false, raised: false })

const request = computed(() => props.pending.request)
const words = useApproval(request, loadStored)
const text = computed(() => words.value!)
// The line in the conversation says the same as the card, also once a deleted thing has no name any more.
watch(() => text.value.about, (about) => props.pending.rename(about), { immediate: true })

const armed = ref(false)
const timer = setTimeout(() => (armed.value = true), GUARD_MS)
onBeforeUnmount(() => clearTimeout(timer))

function decide(approved: boolean) {
  if (armed.value) props.pending.decide(approved)
}

// Beside a content the files are named by a fact and only the leading facts stand on the card.
const room = computed(() => {
  const content = Boolean(text.value.content)
  return props.roomy
    ? { facts: content ? 6 : 10, files: content ? 0 : 5, lines: 12, changes: 10 }
    : { facts: content ? 3 : 7, files: content ? 0 : 3, lines: 4, changes: 6 }
})
const facts = computed(() => text.value.facts.slice(0, room.value.facts))
const files = computed(() => text.value.files.slice(0, room.value.files))
const changes = computed(() => text.value.changes.slice(0, room.value.changes).map((line) => {
  const label = /^[A-Z][^:]{0,40}: /.exec(line)?.[0] ?? ''
  return { label, rest: line.slice(label.length) }
}))
// A low window shows less than the card holds; then a line marks where the rest is cut.
const body = ref<HTMLElement | null>(null)
const inner = ref<HTMLElement | null>(null)
const { height: shown } = useElementSize(body)
const { height: whole } = useElementSize(inner)
const scrolls = computed(() => whole.value > shown.value + 1)
/** The card leaves something out, so its button says that there is more to read. */
const cut = computed(() => {
  const { content } = text.value
  return scrolls.value || text.value.facts.length > facts.value.length || text.value.files.length > files.value.length || text.value.changes.length > changes.value.length
    || text.value.facts.some((fact) => fact.value.length + (fact.was?.length ?? 0) > TWO_LINES) || (content !== undefined && peekLines(content, room.value.lines).hidden > 0)
})

const root = ref<HTMLElement | null>(null)
const details = ref(false)
defineExpose({ holds: (node: Element | null) => Boolean(node && root.value?.contains(node)), focus: () => root.value?.focus({ preventScroll: true }) })
</script>

<template>
  <section
    ref="root"
    role="group"
    tabindex="-1"
    aria-labelledby="approval-title"
    data-approval
    class="surface flex min-h-0 flex-col overflow-hidden rounded-2xl text-[13px] leading-[18px] shadow-lg outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2"
  >
    <header class="flex shrink-0 items-start gap-3 px-3.5 pb-3 pt-3.5">
      <PageTile :tone="text.danger ? 'danger' : 'neutral'" class="size-9! rounded-[10px]"><component :is="thingIcon(text.about.thing)" class="size-[18px]" /></PageTile>
      <div class="min-w-0 flex-1">
        <p class="flex justify-between gap-3 text-xs font-medium leading-4"><span class="text-status-warn">Needs your approval</span><span v-if="pending.total > 1" class="whitespace-nowrap tabular-nums text-muted-foreground" data-place>{{ pending.place }} of {{ pending.total }}</span></p>
        <h3 id="approval-title" class="mt-0.5 font-display text-[15px] font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{{ text.about.name ? `${text.about.action} “${text.about.name}”` : text.about.action }}</h3>
      </div>
    </header>

    <div v-if="facts.length || files.length || changes.length || text.content" ref="body" class="scrollbar-thin min-h-0 shrink overflow-y-auto border-b px-3.5" :class="scrolls ? 'border-border' : 'border-transparent'">
      <div ref="inner" class="space-y-3">
        <ApprovalFacts v-if="facts.length" :facts="facts" short />
        <div v-if="files.length" class="rounded-lg border border-border-subtle px-3 py-2.5">
          <p v-if="text.filesLabel !== 'Files'" class="type-label mb-1.5">{{ text.filesLabel }}</p>
          <ApprovalFiles :files="files" />
          <p v-if="text.files.length > files.length" class="mt-1.5 pl-6 text-muted-foreground">{{ formatCount(text.files.length - files.length) }} more</p>
        </div>
        <ul v-if="changes.length" class="space-y-1.5">
          <li v-for="(line, index) in changes" :key="index" class="break-words text-foreground"><span v-if="line.label" class="text-muted-foreground">{{ line.label }}</span>{{ line.rest }}</li>
        </ul>
        <div v-if="text.content" class="overflow-hidden rounded-lg border border-border-subtle">
          <p class="type-label border-b border-border-subtle px-3 py-1.5">{{ text.content.title }}</p>
          <ContentPeek :content="text.content" :most="room.lines" />
        </div>
      </div>
    </div>

    <div class="shrink-0 space-y-3 px-3.5 pb-3.5 pt-3">
      <Notice v-if="text.warning" :tone="text.danger ? 'error' : 'warning'" class="py-2">{{ text.warning }}</Notice>
      <div class="flex items-center gap-2">
        <Button variant="ghost" size="sm" class="-ml-2 px-2 text-muted-foreground max-md:h-10" @click="details = true">{{ cut ? 'All details' : 'Details' }}</Button>
        <Button variant="outline" size="sm" class="ml-auto transition-opacity max-md:h-10" :disabled="!armed" @click="decide(false)"><X class="size-3.5" /> Decline</Button>
        <Button
          :variant="text.danger ? 'destructive' : 'default'"
          size="sm"
          class="transition-opacity max-md:h-10"
          :class="text.danger ? '' : 'disabled:bg-aruna-royal! disabled:text-white! disabled:opacity-50!'"
          :disabled="!armed"
          @click="decide(true)"
        ><Check class="size-3.5" /> Approve</Button>
      </div>
    </div>

    <ApprovalDetails v-if="details" :text="text" :request="request" :raised="raised" @close="details = false" />
  </section>
</template>
