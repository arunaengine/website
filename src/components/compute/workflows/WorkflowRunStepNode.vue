<script setup lang="ts">
// One step or task of a run on the graph: its live state, and for a scatter the count of its
// tasks by state. A wide scatter is one card whose Expand tasks opens the Tasks view.
import { computed, type Component } from 'vue'
import { Ban, CircleCheck, CircleHelp, CircleX, Clock, LoaderCircle, Zap } from '@lucide/vue'
import { Handle, Position } from '@vue-flow/core'
import Button from '@/components/ui/Button.vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import { formatCount } from '@/lib/formatCount'
import { STATE_WORDS } from '@/lib/terms'
import type { Direction } from '@/lib/workflows/graphLayout'
import { RUN_IN, RUN_OUT, runTool, type RunNodeState, type RunStepNodeData } from './nodeData'

const props = defineProps<{ data: RunStepNodeData; direction: Direction }>()
const emit = defineEmits<{ (e: 'open', data: RunStepNodeData): void; (e: 'expand', step: string): void }>()

// The frame and the state word carry the state; the word keeps the colour of the frame.
const LOOK: Record<RunNodeState, { label: string; frame: string; text: string; icon: Component; tone: TileTone }> = {
  queued: { label: 'Queued', frame: 'border-border', text: 'text-muted-foreground', icon: Clock, tone: 'muted' },
  running: { label: 'Running', frame: 'border-mark-sky', text: 'text-status-running', icon: LoaderCircle, tone: 'running' },
  succeeded: { label: STATE_WORDS.completed, frame: 'border-mark-ok', text: 'text-status-ok', icon: CircleCheck, tone: 'ok' },
  cached: { label: 'From cache', frame: 'border-mark-indigo', text: 'text-tone-neutral', icon: Zap, tone: 'neutral' },
  failed: { label: 'Failed', frame: 'border-mark-failed', text: 'text-status-failed', icon: CircleX, tone: 'failed' },
  cancelled: { label: 'Canceled', frame: 'border-dashed border-mark-navy shadow-none!', text: 'text-muted-foreground', icon: Ban, tone: 'muted' },
  unknown: { label: 'Unknown', frame: 'border-border', text: 'text-muted-foreground', icon: CircleHelp, tone: 'muted' },
}
const look = computed(() => LOOK[props.data.state])

// The counts of a scatter, in the order a run moves through them.
const COUNTED = [
  ['running', 'running'],
  ['queued', 'queued'],
  ['succeeded', 'done'],
  ['cached', 'cached'],
  ['failed', 'failed'],
  ['cancelled', 'cancelled'],
] as const
const counts = computed(() => COUNTED
  .map(([key, label]) => ({ key, label, value: props.data.counts[key] ?? 0 }))
  .filter((entry) => entry.value > 0))
const heading = computed(() => (props.data.index !== null ? `${props.data.title} #${props.data.index + 1}` : props.data.title))
// The tool is named only where its name says more than the step's.
const tool = computed(() => runTool(props.data))
</script>

<template>
  <div class="surface border text-left" :class="look.frame" :data-run-step="data.id" :data-state="data.state">
    <Handle :id="RUN_IN" type="target" :position="direction === 'right' ? Position.Left : Position.Top" :connectable="false" />
    <button type="button" class="nodrag flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-muted/40" @click="emit('open', data)">
      <IconTile :icon="look.icon" :tone="look.tone" size="sm" />
      <span class="min-w-0 flex-1">
      <span class="line-clamp-2 text-[13px] font-semibold leading-[18px] text-foreground [overflow-wrap:anywhere]" :title="heading">{{ heading }}</span>
      <span v-if="tool" class="block truncate text-xs text-muted-foreground" :title="data.tool">{{ tool }}</span>
      <span class="flex min-w-0 items-center gap-x-2 text-xs text-muted-foreground">
        <span class="font-medium" :class="look.text">{{ look.label }}</span>
        <NodeLabel v-if="data.nodeId" :node-id="data.nodeId" size="sm" class="min-w-0 truncate" />
      </span>
      </span>
    </button>
    <div v-if="data.folded" class="border-t border-border-subtle px-3 py-1.5">
      <p class="text-xs tabular-nums text-muted-foreground">
        <template v-if="data.total !== null">{{ formatCount(data.total) }}&nbsp;tasks</template>
        <template v-else>Tasks not known yet</template>
        <template v-for="entry in counts" :key="entry.key">, {{ formatCount(entry.value) }}&nbsp;{{ entry.label }}</template>
      </p>
      <Button variant="outline" size="sm" class="nodrag mt-1.5 h-7 w-full text-xs" @click.stop="emit('expand', data.step)">Expand tasks</Button>
    </div>
    <Handle :id="RUN_OUT" type="source" :position="direction === 'right' ? Position.Right : Position.Bottom" :connectable="false" />
  </div>
</template>
