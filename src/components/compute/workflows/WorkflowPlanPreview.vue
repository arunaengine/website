<script setup lang="ts">
// Where the run would go before it starts: compute to data, data to compute or mixed, the nodes,
// what moves between them and what comes from the cache. A plan that cannot see dynamic branches
// or scatters says so. Every figure is the planner's estimate, never a measurement.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { PlanState } from '@/composables/useWorkflowLaunch'
import type { WorkflowRunPlan } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { bytesText, modeLabel, planSummary, VERDICT_LABEL, type PlanVerdict } from '@/lib/workflows/runState'

const props = withDefaults(defineProps<{
  plan: WorkflowRunPlan | null
  state?: PlanState
  error?: string | null
  /** A node the run is pinned to; empty places by locality. */
  pinnedNode?: string
  /** False on this computer: there is only one place to run. */
  placeable?: boolean
}>(), { state: 'ready', error: null, pinnedNode: '', placeable: true })
const emit = defineEmits<{ (e: 'update:pinnedNode', value: string): void }>()

const { targets, displayName } = useRealmNodes()
const summary = computed(() => (props.plan ? planSummary(props.plan) : null))

const VARIANT: Record<PlanVerdict, 'success' | 'sky' | 'warn' | 'accent' | 'outline'> = {
  compute_to_data: 'success',
  data_to_compute: 'sky',
  mixed: 'warn',
  cached: 'accent',
  unknown: 'outline',
}

const mode = ref<'auto' | 'pinned'>(props.pinnedNode ? 'pinned' : 'auto')
watch(() => props.pinnedNode, (node) => {
  if (node) mode.value = 'pinned'
})
const MODES = [
  { value: 'auto', label: 'Auto locality (recommended)' },
  { value: 'pinned', label: 'Pin to a node' },
]
const nodeOptions = computed(() => targets.value.map((node) => ({ value: node.nodeId, label: displayName(node.nodeId) })))
function setMode(value: string) {
  mode.value = value === 'pinned' ? 'pinned' : 'auto'
  if (mode.value === 'auto') emit('update:pinnedNode', '')
  else if (!props.pinnedNode && nodeOptions.value[0]) emit('update:pinnedNode', nodeOptions.value[0].value)
}

const page = ref(1)
const pageSize = ref(10)
const steps = computed(() => props.plan?.tasks ?? [])
watch(steps, () => (page.value = 1))
const pageSteps = computed(() => steps.value.length > 10 ? steps.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : steps.value)
</script>

<template>
  <section class="space-y-3" aria-label="Run plan">
    <div v-if="placeable" class="flex flex-wrap items-center gap-2">
      <OptionToggle :model-value="mode" :options="MODES" aria-label="Placement" @update:model-value="setMode" />
      <Select
        v-if="mode === 'pinned'"
        :model-value="pinnedNode"
        :options="nodeOptions"
        aria-label="Pinned node"
        class="h-8 w-56 text-xs"
        @update:model-value="(value: string) => emit('update:pinnedNode', value)"
      />
    </div>

    <Notice v-if="state === 'incomplete'" tone="info">Fill in the required values to see where the run would go.</Notice>
    <p v-else-if="state === 'waiting' || state === 'loading'" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Planning" /> Planning…</p>
    <Notice v-else-if="state === 'error'" tone="error" title="The plan could not be made">{{ error }}</Notice>

    <template v-if="summary && plan && (state === 'ready' || state === 'waiting' || state === 'loading')">
      <div class="flex flex-wrap items-center gap-2" data-plan-banner>
        <Badge :variant="VARIANT[summary.verdict]">{{ VERDICT_LABEL[summary.verdict] }}</Badge>
        <Badge v-if="summary.partial" variant="warn" data-partial>Partial plan</Badge>
      </div>
      <p v-if="summary.partial" class="text-xs text-muted-foreground">Some branches or scatters are known only at run time, so the plan covers part of the run.</p>

      <dl class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
        <dt class="text-muted-foreground">Nodes</dt>
        <dd class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <NodeLabel v-for="node in summary.nodes" :key="node" :node-id="node" />
          <span v-if="!summary.nodes.length" class="text-muted-foreground">Placed at run time</span>
        </dd>
        <dt class="text-muted-foreground">Moved between nodes</dt>
        <dd class="tabular-nums" data-staged>{{ bytesText(summary.stagedBytes) }}</dd>
        <dt class="text-muted-foreground">From the cache</dt>
        <dd class="tabular-nums">{{ formatCount(summary.cachedSteps) }} of {{ formatCount(summary.steps) }} {{ summary.steps === 1 ? 'step' : 'steps' }}</dd>
      </dl>
      <p class="text-xs text-muted-foreground">Estimated at planning time, not measured.</p>

      <div v-if="steps.length" class="surface overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead>
              <tr>
                <th class="pl-4">Step</th>
                <th>Node</th>
                <th>Placement</th>
                <th class="num">Moved</th>
                <th class="pr-4">Cache</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(step, index) in pageSteps" :key="`${step.step}:${index}`">
                <td class="pl-4 font-mono text-xs">{{ step.step }}<span v-if="step.task_count !== undefined" class="ml-1 font-sans text-muted-foreground">({{ step.task_count === null ? 'tasks known at run time' : `${formatCount(step.task_count)} ${step.task_count === 1 ? 'task' : 'tasks'}` }})</span></td>
                <td><NodeLabel v-if="step.node_id" :node-id="step.node_id" /><span v-else class="text-xs text-muted-foreground">At run time</span></td>
                <td class="whitespace-nowrap text-xs">{{ modeLabel(step.mode) }}</td>
                <td class="num whitespace-nowrap text-xs">{{ step.cached ? '-' : bytesText(step.bytes) }}</td>
                <td class="pr-4 text-xs">{{ step.cached ? 'From cache' : 'Runs' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ListPager v-if="steps.length > 10" :page="page" :page-size="pageSize" :total="steps.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
      </div>
      <p v-if="plan.rejected?.length" class="text-xs text-muted-foreground">{{ formatCount(plan.rejected.length) }} {{ plan.rejected.length === 1 ? 'node was' : 'nodes were' }} not eligible.</p>
    </template>
  </section>
</template>
