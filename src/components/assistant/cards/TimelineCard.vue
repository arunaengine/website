<script setup lang="ts">
// Dated events in order: a run's history, a file's versions or a sync's activity. The icon of each step
// tells its state, and the time between two steps stands beside the line that joins them.
import { computed, ref, type Component } from 'vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import ListPager from '@/components/ui/ListPager.vue'
import type { TimelineView } from '@/lib/assistant/types'
import { stateTone, type StateTone } from '@/lib/stateBadge'
import { stateIcon } from '@/lib/stateIcon'
import { formatClock, formatDate, formatDateTime, formatDuration } from '@/lib/utils'
import { Check, History, LoaderCircle, Play, TriangleAlert, X } from '@lucide/vue'

const props = defineProps<{ view: TimelineView }>()

const PAGE = 10
const page = ref(1)
const pageSize = ref(PAGE)

const oneDay = computed(() => new Set(props.view.events.map((event) => formatDate(event.at))).size === 1)
const meta = computed(() => (oneDay.value ? formatDate(props.view.events[0]?.at ?? '') : `${props.view.events.length} events`))

const LOOKS: Partial<Record<StateTone, { icon: Component; color: string }>> = {
  done: { icon: Check, color: 'border-status-ok-edge bg-status-ok-ground text-status-ok' },
  progress: { icon: Play, color: 'border-status-running-edge bg-status-running-ground text-status-running' },
  attention: { icon: TriangleAlert, color: 'border-status-warn-edge bg-status-warn-ground text-status-warn' },
  failed: { icon: X, color: 'border-status-failed-edge bg-status-failed-ground text-status-failed' },
}
const QUIET = 'border-border-subtle bg-muted text-muted-foreground'

// The time between two steps matters for something that ran, less for a list of versions.
const timed = computed(() => props.view.events.some((event) => event.state))

const steps = computed(() => props.view.events.map((event, index) => {
  const last = index === props.view.events.length - 1
  const tone = event.state ? stateTone(event.state) : 'count'
  const look = LOOKS[tone] ?? { icon: event.state ? stateIcon(event.state) : null, color: QUIET }
  const next = props.view.events[index + 1]
  const gap = next ? Date.parse(next.at) - Date.parse(event.at) : 0
  return {
    ...event,
    // Only what still goes on turns; a step that was running once is done.
    icon: tone === 'progress' && last ? LoaderCircle : look.icon,
    turns: tone === 'progress' && last,
    color: look.color,
    time: oneDay.value ? formatClock(event.at) : formatDate(event.at),
    exact: formatDateTime(event.at),
    after: timed.value && gap >= 1000 ? formatDuration(gap) : '',
    last,
  }
}))
const shown = computed(() => steps.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
</script>

<template>
  <CardFrame :icon="History" :title="view.title" :meta="meta">
    <ol class="px-3 pb-1 pt-3" data-timeline>
      <li v-for="(step, index) in shown" :key="index" class="relative flex gap-3 pb-3">
        <span v-if="index < shown.length - 1" class="absolute left-3 w-px bg-border" :class="step.icon ? 'bottom-0 top-6' : '-bottom-[7px] top-[17px]'" aria-hidden="true" />
        <!-- An event without a state is only a place on the line. -->
        <span v-if="!step.icon" class="grid size-6 shrink-0 place-items-center" aria-hidden="true"><span class="size-2.5 rounded-full border-2 border-mark-idle bg-card" /></span>
        <span v-else class="grid size-6 shrink-0 place-items-center rounded-full border" :class="step.color" :title="step.state"><component :is="step.icon" class="size-3.5" :class="step.turns ? 'motion-safe:animate-spin' : ''" aria-hidden="true" /></span>
        <div class="min-w-0 flex-1 pt-[3px]">
          <p class="flex items-baseline gap-3">
            <span class="min-w-0 flex-1 break-words font-medium text-foreground">{{ step.label }}<span v-if="step.state" class="sr-only">, {{ step.state }}</span></span>
            <time class="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground" :datetime="step.at" :title="step.exact">{{ step.time }}</time>
          </p>
          <p v-if="step.detail" class="break-words text-muted-foreground">{{ step.detail }}</p>
          <p v-if="step.after && index < shown.length - 1" class="pt-1.5 text-xs tabular-nums text-muted-foreground" title="Until the next step">{{ step.after }}</p>
        </div>
      </li>
    </ol>
    <ListPager v-if="steps.length > PAGE" v-model:page="page" v-model:page-size="pageSize" :total="steps.length" compact raised class="border-t border-border-subtle px-3!" />
  </CardFrame>
</template>
