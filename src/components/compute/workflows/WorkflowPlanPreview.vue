<script setup lang="ts">
// Where the run would go before it starts, in one plain sentence: the nodes, what input data moves
// and what comes from the cache, then the steps. A plan that cannot see dynamic branches or
// scatters says so. Every figure is the planner's estimate, never a measurement.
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
import { bytesText, planSummary } from '@/lib/workflows/runState'
import { formatDuration } from '@/lib/utils'
import { ChevronDown } from '@lucide/vue'

const props = withDefaults(defineProps<{
  plan: WorkflowRunPlan | null
  state?: PlanState
  error?: string | null
  /** A node the run is pinned to; empty places by locality. */
  pinnedNode?: string
  /** False on this computer: there is only one place to run. */
  placeable?: boolean
  /** What earlier runs of the workflow took, as one sentence; empty leaves the line out. */
  earlier?: string
  /** False for a person who may only read the workflow, who is not told the run is ready to start. */
  startable?: boolean
}>(), { state: 'ready', error: null, pinnedNode: '', placeable: true, earlier: '', startable: true })
const emit = defineEmits<{ (e: 'update:pinnedNode', value: string): void }>()

const { targets, displayName } = useRealmNodes()
const summary = computed(() => (props.plan ? planSummary(props.plan) : null))

// The node checks the values with the plan; an error there means the run would be refused.
const ready = computed(() => Boolean(props.plan) && !(props.plan?.diagnostics ?? []).some((entry) => entry.severity !== 'warning'))
const transfer = computed(() => {
  const times = (props.plan?.tasks ?? []).filter((task) => !task.cached).map((task) => task.transfer_ms)
  if (!times.length || times.some((ms) => typeof ms !== 'number')) return ''
  const total = times.reduce<number>((sum, ms) => sum + (ms ?? 0), 0)
  return total < 60_000 ? 'in less than a minute' : `in about ${formatDuration(total)}`
})
const rejectedOpen = ref(false)

const mode = ref<'auto' | 'pinned'>(props.pinnedNode ? 'pinned' : 'auto')
watch(() => props.pinnedNode, (node) => {
  if (node) mode.value = 'pinned'
})
const MODES = [
  { value: 'auto', label: 'Automatic (recommended)' },
  { value: 'pinned', label: 'Pick a node' },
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
    <div v-if="placeable && nodeOptions.length" class="flex flex-wrap items-center gap-2">
      <OptionToggle :model-value="mode" :options="MODES" aria-label="Placement" @update:model-value="setMode" />
      <Select
        v-if="mode === 'pinned'"
        :model-value="pinnedNode"
        :options="nodeOptions"
        aria-label="Node"
        class="h-8 w-56 text-xs"
        @update:model-value="(value: string) => emit('update:pinnedNode', value)"
      />
    </div>

    <p v-if="state === 'incomplete'" class="text-[13px] leading-[18px] text-muted-foreground">The node shows here once the required inputs are chosen.</p>
    <p v-else-if="state === 'waiting' || state === 'loading'" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Planning" /> Planning…</p>
    <Notice v-else-if="state === 'error'" tone="error" title="The plan could not be made">{{ error }}</Notice>

    <template v-if="summary && plan && (state === 'ready' || state === 'waiting' || state === 'loading')">
      <div class="flex flex-wrap items-center gap-2" data-plan-banner>
        <template v-if="ready"><Badge state v-if="startable" variant="success">Ready to start</Badge></template>
        <Badge state v-else variant="warn">Check the values</Badge>
        <Badge state v-if="summary.partial" variant="warn" data-partial>Partial plan</Badge>
      </div>
      <p class="text-sm text-foreground" data-plan-sentence>
        <template v-if="summary.verdict === 'cached'">Every step comes from the cache, so nothing runs again.</template>
        <template v-else-if="!summary.nodes.length">The nodes are chosen when the run starts.</template>
        <template v-else>
          Runs on <template v-for="(node, index) in summary.nodes" :key="node"><template v-if="index">{{ index === summary.nodes.length - 1 ? ' and ' : ', ' }}</template><NodeLabel :node-id="node" /></template>.
          <template v-if="summary.verdict === 'compute_to_data'">It runs next to the input data, so no input data moves.</template>
          <template v-else-if="summary.stagedBytes === null">An unknown amount of input data moves there.</template>
          <template v-else><span class="tabular-nums" data-staged>{{ bytesText(summary.stagedBytes) }}</span> of input data moves there<template v-if="transfer">, {{ transfer }}</template>.</template>
        </template>
      </p>
      <p v-if="summary.partial" class="text-xs text-muted-foreground">Some branches or scatters are known only at run time, so the plan covers part of the run.</p>

      <dl class="space-y-2 text-sm">
        <div>
          <dt class="text-xs text-muted-foreground">Reused from cache</dt>
          <dd class="tabular-nums">{{ formatCount(summary.cachedSteps) }} of {{ formatCount(summary.steps) }} {{ summary.steps === 1 ? 'step' : 'steps' }}</dd>
        </div>
        <div v-if="earlier">
          <dt class="text-xs text-muted-foreground">Earlier runs</dt>
          <dd data-earlier>{{ earlier }}</dd>
        </div>
      </dl>

      <div v-if="steps.length" class="surface overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead>
              <tr>
                <th class="pl-4">Step</th>
                <th class="num">Moved</th>
                <th class="pr-4">Cache</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(step, index) in pageSteps" :key="`${step.step}:${index}`">
                <td class="pl-4 text-xs">
                  <span class="font-mono">{{ step.step }}</span>
                  <span v-if="step.task_count !== undefined" class="block text-muted-foreground">{{ step.task_count === null ? 'Tasks known at run time' : `${formatCount(step.task_count)} ${step.task_count === 1 ? 'task' : 'tasks'}` }}</span>
                </td>
                <td class="num whitespace-nowrap text-xs">{{ step.cached ? '-' : bytesText(step.bytes) }}</td>
                <td class="pr-4 text-xs">{{ step.cached ? 'From cache' : 'Runs' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ListPager v-if="steps.length > 10" :page="page" :page-size="pageSize" :total="steps.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
      </div>
      <p class="text-xs text-muted-foreground">Placement and transfer sizes are estimated before the run starts, not measured.</p>
      <div v-if="plan.rejected?.length" class="border-t border-border-subtle pt-2">
        <button type="button" class="flex w-full items-center gap-2 text-left text-sm font-medium text-foreground" :aria-expanded="rejectedOpen" @click="rejectedOpen = !rejectedOpen">
          <ChevronDown class="size-4 shrink-0 transition-transform" :class="rejectedOpen ? '' : '-rotate-90'" />
          Nodes that could not take it ({{ formatCount(plan.rejected.length) }})
        </button>
        <ul v-if="rejectedOpen" class="mt-2 space-y-1 text-xs" data-rejected>
          <li v-for="entry in plan.rejected" :key="entry.node_id" class="flex flex-wrap items-center gap-x-2">
            <NodeLabel :node-id="entry.node_id" size="sm" />
            <span class="text-muted-foreground">{{ entry.verdict ? entry.verdict[0].toUpperCase() + entry.verdict.slice(1) : 'No reason given' }}</span>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
