<script setup lang="ts">
// Two runs of a workflow side by side: what differs between them (version, parameters, inputs),
// whether their outputs have the same content by BLAKE3 digest, what each took and staged, and
// task by task what changed. Each run is read from the node that holds it (?firstNode, ?secondNode).
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import MiddleText from '@/components/compute/starts/MiddleText.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import ListPager from '@/components/ui/ListPager.vue'
import FactTile from '@/components/ui/FactTile.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { failureText } from '@/lib/api'
import { getWorkflowRunSnapshot, listWorkflowTasks, type WorkflowRunSnapshot, type WorkflowTask } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { compareRuns, figureDelta, filterPairs, type CompareFilter, type RunComparison, type TaskPair } from '@/lib/workflows/compare'
import { bytesText, runStateLabel } from '@/lib/workflows/runState'
import { formatBytes, formatDateTime, formatDuration, truncateMiddle } from '@/lib/utils'
import { CalendarDays, Clock, Diff, GitBranch, GitCompare, ListTodo, Server } from '@lucide/vue'

interface Side {
  run: WorkflowRunSnapshot
  tasks: WorkflowTask[]
  node: string | null
}

const route = useRoute()
const router = useRouter()
const { sessionEpoch } = useAruna()
const firstId = computed(() => String(route.params.firstId ?? ''))
const secondId = computed(() => String(route.params.secondId ?? ''))
const nodeOf = (value: unknown) => (typeof value === 'string' && value ? value : null)
const firstNode = computed(() => nodeOf(route.query.firstNode))
const secondNode = computed(() => nodeOf(route.query.secondNode))

const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<string | null>(null)
const sides = shallowRef<{ first: Side; second: Side } | null>(null)
let generation = 0
let controller: AbortController | null = null

async function readSide(runId: string, node: string | null, epoch: number, signal: AbortSignal): Promise<Side> {
  const client = await nodeClientReady(node, epoch, signal)
  const run = await getWorkflowRunSnapshot(runId, client, signal)
  const tasks: WorkflowTask[] = []
  let cursor: string | undefined
  do {
    const page = await listWorkflowTasks(runId, { cursor, limit: 100 }, client, signal)
    tasks.push(...page.items)
    cursor = page.next_cursor ?? undefined
  } while (cursor && !signal.aborted)
  return { run, tasks, node }
}

async function load() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  const id = ++generation
  const epoch = sessionEpoch.value
  const asked = [firstId.value, secondId.value, firstNode.value, secondNode.value].join('|')
  const current = () => id === generation && epoch === sessionEpoch.value && asked === [firstId.value, secondId.value, firstNode.value, secondNode.value].join('|')
  state.value = 'loading'
  error.value = null
  sides.value = null
  if (!firstId.value || !secondId.value) return
  try {
    const [first, second] = await Promise.all([
      readSide(firstId.value, firstNode.value, epoch, active.signal),
      readSide(secondId.value, secondNode.value, epoch, active.signal),
    ])
    if (!current()) return
    sides.value = { first, second }
    state.value = 'ready'
  } catch (cause) {
    if (!current() || active.signal.aborted) return
    state.value = 'error'
    error.value = failureText(cause)
  }
}

watch([firstId, secondId, firstNode, secondNode, sessionEpoch], () => void load(), { immediate: true })
onScopeDispose(() => {
  generation++
  controller?.abort()
})

const comparison = computed<RunComparison | null>(() => (sides.value ? compareRuns(sides.value.first, sides.value.second) : null))

// ── Filter, in the URL ───────────────────────────────────────────────────────

const FILTERS: CompareFilter[] = ['all', 'changed', 'outputs', 'first', 'second', 'same']
const FILTER_LABEL: Record<CompareFilter, string> = {
  all: 'All',
  changed: 'Changed',
  outputs: 'Outputs differ',
  first: 'Only in A',
  second: 'Only in B',
  same: 'Identical',
}
const filter = computed<CompareFilter>(() => FILTERS.find((entry) => entry === route.query.filter) ?? 'all')
const chips = computed(() => FILTERS.map((value) => ({
  value,
  label: FILTER_LABEL[value],
  count: comparison.value ? (value === 'all' ? comparison.value.pairs.length : comparison.value.counts[value]) : undefined,
})))
function setFilter(next: string) {
  const query = { ...route.query }
  if (next === 'all') delete query.filter
  else query.filter = next
  void router.replace({ query })
}
const shownPairs = computed(() => (comparison.value ? filterPairs(comparison.value.pairs, filter.value) : []))
const { page, pageSize, shown, total, paged } = usePagedList(shownPairs)
watch(filter, () => (page.value = 1))

// ── Text ─────────────────────────────────────────────────────────────────────

const runRoute = (side: Side) => ({ name: 'workflow-run', params: { runId: side.run.run_id }, query: side.node ? { node: side.node } : {} })
const duration = (ms: number | null) => (ms === null ? 'Unknown' : formatDuration(ms) || '0s')
const signedDuration = (ms: number | null) => (ms === null ? 'Unknown' : ms === 0 ? 'Same' : `${ms > 0 ? '+' : '-'}${formatDuration(Math.abs(ms)) || '0s'}`)
const signedBytes = (bytes: number | null) => (bytes === null ? 'Unknown' : bytes === 0 ? 'Same' : `${bytes > 0 ? '+' : '-'}${formatBytes(Math.abs(bytes))}`)
const valueText = (value: unknown) => (value === undefined ? 'Not set' : Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value.join(', ') : typeof value === 'string' ? value : JSON.stringify(value))
const taskName = (pair: TaskPair) => `${pair.step}${pair.index !== null ? ` #${pair.index + 1}` : ''}`
const sideState = (task: WorkflowTask | null) => (!task ? 'None' : task.cached ? 'From cache' : runStateLabel(task.state))

/** What differs for a pair, one short line each: what it does, its outputs, how it ended. */
function differences(pair: TaskPair): string[] {
  const lines = [...pair.reasons]
  for (const output of pair.outputs) {
    if (output.verdict === 'differs') lines.push(`Output ${output.name} has other content`)
    else if (output.verdict === 'only-first') lines.push(`Output ${output.name} only in A`)
    else if (output.verdict === 'only-second') lines.push(`Output ${output.name} only in B`)
    else if (output.verdict === 'unknown') lines.push(`Output ${output.name} has no digest to compare`)
  }
  if (pair.first && pair.second) {
    if (pair.first.state !== pair.second.state) lines.push(`Ended ${runStateLabel(pair.first.state).toLowerCase()} in A, ${runStateLabel(pair.second.state).toLowerCase()} in B`)
    if (Boolean(pair.first.cached) !== Boolean(pair.second.cached)) lines.push(pair.first.cached ? 'From cache in A, ran in B' : 'Ran in A, from cache in B')
  }
  return lines
}

const verdict = computed(() => {
  const found = comparison.value?.reproducibility
  if (!found) return null
  if (found.verdict === 'identical') return { tone: 'success' as const, title: 'Outputs identical', text: `All ${formatCount(found.compared)} compared outputs have the same BLAKE3 digest.` }
  if (found.verdict === 'differs') return { tone: 'warning' as const, title: 'Outputs differ', text: `${formatCount(found.differing)} of ${formatCount(found.compared)} outputs have other content or are only in one run.` }
  if (found.verdict === 'unknown') return { tone: 'info' as const, title: 'Content not comparable', text: `${formatCount(found.unknown)} of ${formatCount(found.compared)} outputs have no digest in both runs.` }
  return { tone: 'info' as const, title: 'No outputs to compare', text: 'No task of both runs wrote an output.' }
})

const sameAll = computed(() => Boolean(comparison.value && comparison.value.sameVersion && !comparison.value.values.length && !comparison.value.inputs.length))
const totalsRows = computed(() => {
  const found = comparison.value
  if (!found) return []
  const { first, second } = found.totals
  return [
    { label: 'Run took', first: duration(first.wallMs), second: duration(second.wallMs), delta: signedDuration(figureDelta(first.wallMs, second.wallMs)) },
    { label: 'Tasks together', first: duration(first.taskMs), second: duration(second.taskMs), delta: signedDuration(figureDelta(first.taskMs, second.taskMs)) },
    { label: 'Staged between nodes', first: bytesText(first.stagedBytes), second: bytesText(second.stagedBytes), delta: signedBytes(figureDelta(first.stagedBytes, second.stagedBytes)) },
  ]
})
</script>

<template>
  <div>
    <PageHeader title="Compare runs" :icon="GitCompare" tone="indigo" :crumbs="[{ label: 'Runs', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' } }, { label: 'Compare' }]" :docs="{ topic: 'compute-run', section: 'Follow the run' }" />

    <div class="w-full space-y-6 px-4 py-6 sm:px-6">
      <SectionSkeleton v-if="state === 'loading'" />
      <ErrorPanel v-else-if="state === 'error'" :message="error || 'The runs could not be read.'" @retry="load" />
      <template v-else-if="sides && comparison">
        <Notice v-if="!comparison.sameWorkflow" tone="warning">These runs belong to different workflows, so most tasks will not pair.</Notice>

        <section class="grid gap-4 md:grid-cols-2" aria-label="Runs">
          <div v-for="(side, index) in [sides.first, sides.second]" :key="side.run.run_id" class="surface space-y-4 p-5" :data-side="index ? 'B' : 'A'">
            <div class="flex flex-wrap items-center gap-2">
              <span class="type-card-title">{{ index ? 'Run B' : 'Run A' }}</span>
              <RouterLink :to="runRoute(side)" class="flex min-w-0 flex-1 font-mono text-xs text-primary hover:underline"><span :title="side.run.run_id">{{ truncateMiddle(side.run.run_id) }}</span></RouterLink>
              <StatusPill :state="runStateLabel(side.run.state)" />
            </div>
            <dl class="grid gap-x-6 gap-y-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
              <FactTile :icon="GitBranch" label="Workflow"><MiddleText :text="`${side.run.workflow_name || side.run.workflow_id}@${side.run.version}`" :tail="10" /></FactTile>
              <FactTile :icon="CalendarDays" label="Started">{{ side.run.created_at ? formatDateTime(side.run.created_at) : 'Unknown' }}</FactTile>
              <FactTile :icon="ListTodo" label="Tasks"><span class="tabular-nums">{{ formatCount(side.tasks.length) }}</span></FactTile>
              <FactTile :icon="Server" label="Node"><NodeLabel v-if="side.run.node_id || side.node" :node-id="(side.run.node_id || side.node)!" class="*:text-[15px]" /><span v-else class="font-normal text-muted-foreground">Unknown</span></FactTile>
            </dl>
          </div>
        </section>

        <Notice v-if="verdict" :tone="verdict.tone" :title="verdict.title" data-verdict>{{ verdict.text }}</Notice>

        <section aria-labelledby="figures-heading">
          <SectionHeading id="figures-heading" title="Time and transfer" :icon="Clock" tone="indigo" />
          <div class="surface overflow-x-auto">
          <table class="data-table">
            <thead><tr><th class="pl-5">Figure</th><th class="num">Run A</th><th class="num">Run B</th><th class="num pr-5">B against A</th></tr></thead>
            <tbody>
              <tr v-for="row in totalsRows" :key="row.label">
                <td class="pl-5 text-sm">{{ row.label }}</td>
                <td class="num whitespace-nowrap text-xs">{{ row.first }}</td>
                <td class="num whitespace-nowrap text-xs">{{ row.second }}</td>
                <td class="num whitespace-nowrap pr-5 text-xs" data-delta>{{ row.delta }}</td>
              </tr>
            </tbody>
          </table>
          </div>
        </section>

        <section aria-labelledby="differences-heading">
          <SectionHeading id="differences-heading" title="Differences" :icon="Diff" tone="indigo" />
          <div class="surface space-y-3 p-5">
          <p v-if="sameAll" class="text-sm text-muted-foreground">The runs have the same workflow version, parameters and inputs.</p>
          <template v-else>
            <p v-if="!comparison.sameVersion" class="text-sm">
              Workflow <span :title="sides.first.run.workflow_id">{{ sides.first.run.workflow_name || truncateMiddle(sides.first.run.workflow_id) }}, version {{ sides.first.run.version }}</span> in A,
              <span :title="sides.second.run.workflow_id">{{ sides.second.run.workflow_name || truncateMiddle(sides.second.run.workflow_id) }}, version {{ sides.second.run.version }}</span> in B.
            </p>
            <div v-if="comparison.values.length || comparison.inputs.length" class="overflow-x-auto rounded-md border border-border">
              <table class="data-table">
                <thead><tr><th class="pl-3">Value</th><th>Run A</th><th class="pr-3">Run B</th></tr></thead>
                <tbody>
                  <tr v-for="change in [...comparison.values, ...comparison.inputs]" :key="change.path" :data-change="change.path">
                    <td class="pl-3 font-mono text-xs">{{ change.path }}</td>
                    <td class="max-w-[24rem] truncate font-mono text-xs" :title="valueText(change.first)">{{ valueText(change.first) }}</td>
                    <td class="max-w-[24rem] truncate pr-3 font-mono text-xs" :title="valueText(change.second)">{{ valueText(change.second) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
          </div>
        </section>

        <section aria-labelledby="tasks-heading">
          <SectionHeading id="tasks-heading" title="Tasks" :icon="ListTodo" />
          <div class="surface overflow-hidden">
          <div class="flex flex-wrap items-center gap-3 border-b border-border-subtle px-5 py-3">
            <FilterChips :model-value="filter" :options="chips" aria-label="Task pairs" @update:model-value="setFilter" />
          </div>
          <EmptyState v-if="!shownPairs.length" compact :title="filter === 'all' ? 'Neither run has tasks' : 'No task pairs match'" class="rounded-none border-0 shadow-none" />
          <div v-else class="overflow-x-auto">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="pl-5">Task</th>
                  <th>Run A</th>
                  <th>Run B</th>
                  <th class="num">Runtime</th>
                  <th class="num">Staged</th>
                  <th class="pr-5">What differs</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="pair in shown" :key="pair.key" :data-pair="pair.key" :data-pairing="pair.pairing">
                  <td class="pl-5 font-mono text-xs">{{ taskName(pair) }}</td>
                  <td class="whitespace-nowrap text-xs">{{ sideState(pair.first) }}</td>
                  <td class="whitespace-nowrap text-xs">{{ sideState(pair.second) }}</td>
                  <td class="num whitespace-nowrap text-xs">{{ pair.first && pair.second ? signedDuration(pair.runtimeDelta) : '' }}</td>
                  <td class="num whitespace-nowrap text-xs">{{ pair.first && pair.second ? signedBytes(pair.stagedDelta) : '' }}</td>
                  <td class="pr-5 text-xs">
                    <ul v-if="differences(pair).length" class="space-y-0.5">
                      <li v-for="line in differences(pair)" :key="line">{{ line }}</li>
                    </ul>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />
          </div>
        </section>
      </template>
    </div>
  </div>
</template>
