<script setup lang="ts">
// Where the time of a run went: its numbers, the critical path as one bar and a table, and the
// steps by time, CPU, memory and I/O. A node without the time facet gets a bar per task and the
// steps added up from the task list instead; what nobody measured stays unknown.
import { computed, onScopeDispose, ref, watch } from 'vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import MiddleText from '@/components/compute/starts/MiddleText.vue'
import type { TimeSource } from '@/composables/useWorkflowRun'
import { usePagedList } from '@/composables/usePagedList'
import { ApiError, apiErrorMessage } from '@/lib/api'
import type { WorkflowTask } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { bytesText } from '@/lib/workflows/runState'
import {
  pathSegments,
  readTimeSpent,
  runLength,
  scaleSegments,
  segmentTotals,
  sortSteps,
  stepsFromTasks,
  STEP_ORDERS,
  stepValue,
  taskBars,
  timeTiles,
  type SegmentKind,
  type StepOrder,
  type StepTime,
  type TimeSpent,
} from '@/lib/workflows/timeline'
import { formatDuration } from '@/lib/utils'

const props = defineProps<{
  runId: string
  source: TimeSource
  /** The run's state; a change reads the times again. */
  state: string
}>()
const emit = defineEmits<{ (e: 'open-task', taskId: string): void }>()

const data = ref<TimeSpent | null>(null)
const tasks = ref<WorkflowTask[] | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
let generation = 0
let controller: AbortController | null = null

// A node that does not serve the time facet answers 404 or 501; the task list stands in then.
const unserved = (cause: unknown) => cause instanceof ApiError && (cause.status === 404 || cause.status === 501)

async function load() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  const id = ++generation
  const run = props.runId
  const current = () => id === generation && run === props.runId && !active.signal.aborted
  loading.value = true
  error.value = null
  try {
    let found: TimeSpent | null = null
    try {
      found = readTimeSpent(await props.source.time(active.signal))
    } catch (cause) {
      if (!unserved(cause)) throw cause
    }
    if (!current()) return
    if (found) {
      data.value = found
      tasks.value = null
      return
    }
    const listed: WorkflowTask[] = []
    let cursor: string | undefined
    do {
      const page = await props.source.tasks(cursor, active.signal)
      if (!current()) return
      listed.push(...page.items)
      cursor = page.next_cursor ?? undefined
    } while (cursor)
    data.value = null
    tasks.value = listed
  } catch (cause) {
    if (current()) error.value = apiErrorMessage(cause)
  } finally {
    if (id === generation) loading.value = false
  }
}

watch(() => [props.runId, props.state], () => void load(), { immediate: true })
onScopeDispose(() => {
  generation++
  controller?.abort()
})

// ── Critical path ────────────────────────────────────────────────────────────

const PARTS: Array<{ kind: SegmentKind; label: string; bar: string; line: string }> = [
  { kind: 'ran', label: 'Ran', bar: 'bg-primary', line: 'border-primary' },
  { kind: 'waited', label: 'Waited to start', bar: 'bg-status-warn/70', line: 'border-status-warn/70' },
  { kind: 'between', label: 'Loading, planning and storing', bar: 'bg-muted-foreground/30', line: 'border-muted-foreground/30' },
]
const partOf = (kind: SegmentKind) => PARTS.find((part) => part.kind === kind)!
const tiles = computed(() => (data.value ? timeTiles(data.value) : null))
const segments = computed(() => (data.value ? pathSegments(data.value) : []))
const scaled = computed(() => (data.value ? scaleSegments(segments.value, runLength(data.value)) : []))
const totals = computed(() => segmentTotals(segments.value))
const path = computed(() => data.value?.criticalPath ?? [])
const pathPages = usePagedList(path)
const ms = (value: number) => formatDuration(value) || '0s'
const percent = (fraction: number) => `${(fraction * 100).toFixed(3)}%`

// ── Steps ────────────────────────────────────────────────────────────────────

const order = ref<StepOrder>('ran')
const ORDER_OPTIONS = STEP_ORDERS.map((entry) => ({ ...entry }))
const steps = computed<StepTime[]>(() => (data.value ? data.value.steps : tasks.value ? stepsFromTasks(tasks.value) : []))
const sorted = computed(() => sortSteps(steps.value, order.value))
const largest = computed(() => (sorted.value.length ? stepValue(sorted.value[0], order.value) ?? 0 : 0))
const share = (step: StepTime) => (largest.value > 0 ? ((stepValue(step, order.value) ?? 0) / largest.value) * 100 : 0)
const stepPages = usePagedList(sorted)
const measured = computed(() => steps.value.some((step) => step.cpuMs !== null || step.memoryPeak !== null))
const figure = (value: number | null, show: (value: number) => string) => (value === null ? 'Unknown' : show(value))

// ── Task bars, without the facet ─────────────────────────────────────────────

const bars = computed(() => (tasks.value ? taskBars(tasks.value) : null))
const barList = computed(() => bars.value?.bars ?? [])
const barPages = usePagedList(barList)
function barTone(task: WorkflowTask): string {
  if (task.state === 'failed') return 'bg-destructive'
  if (task.cached) return 'bg-muted-foreground/30'
  if (task.state === 'running') return 'bg-status-running/60'
  return 'bg-primary'
}
const taskName = (task: WorkflowTask) => `${task.step}${task.index !== null && task.index !== undefined ? ` #${task.index + 1}` : ''}`
</script>

<template>
  <div class="space-y-5">
    <SectionSkeleton v-if="loading && !data && !tasks" />
    <ErrorPanel v-else-if="error && !data && !tasks" :message="error" @retry="load" />
    <template v-else>
      <Notice v-if="error" tone="warning">The times could not be read again: {{ error }}</Notice>

      <template v-if="data && tiles">
        <section class="surface grid grid-cols-2 gap-x-6 gap-y-3 p-5 sm:grid-cols-3 lg:grid-cols-5" aria-label="Run times">
          <div><p class="text-xs text-muted-foreground">Length of the run</p><p class="tabular-nums text-sm font-medium">{{ ms(tiles.length) }}</p></div>
          <div><p class="text-xs text-muted-foreground">All tasks together</p><p class="tabular-nums text-sm font-medium">{{ ms(tiles.ran) }}</p></div>
          <div><p class="text-xs text-muted-foreground">Tasks at a time</p><p class="tabular-nums text-sm font-medium">{{ tiles.parallel.toFixed(1) }}</p></div>
          <div><p class="text-xs text-muted-foreground">Waited to start</p><p class="tabular-nums text-sm font-medium">{{ ms(tiles.waited) }}</p></div>
          <div><p class="text-xs text-muted-foreground">No task ran</p><p class="tabular-nums text-sm font-medium">{{ ms(tiles.idle) }}</p></div>
        </section>

        <section class="surface space-y-3 p-5" aria-labelledby="critical-path-heading">
          <h3 id="critical-path-heading" class="text-sm font-semibold text-foreground">Critical path</h3>
          <p class="text-xs text-muted-foreground">
            <template v-if="path.length">The chain of {{ formatCount(path.length) }} {{ path.length === 1 ? 'task' : 'tasks' }} that set the length of the run.</template>
            <template v-else>No task ran, so the run spent its time before any task.</template>
          </p>
          <template v-if="path.length">
            <div class="relative h-8 overflow-hidden rounded-md bg-muted" role="img" :aria-label="`Critical path: ${PARTS.map((part) => `${part.label} ${ms(totals[part.kind])}`).join(', ')}`" data-critical-path>
              <component
                :is="segment.task ? 'button' : 'span'"
                v-for="(segment, index) in scaled"
                :key="index"
                :type="segment.task ? 'button' : undefined"
                class="absolute inset-y-0 overflow-hidden border-r border-background text-left last:border-r-0"
                :class="partOf(segment.kind).bar"
                :style="{ left: percent(segment.offset), width: percent(segment.width) }"
                :title="`${ms(segment.time)} ${segment.what.toLowerCase()}${segment.task ? `: ${segment.task.name}` : ''}`"
                :data-kind="segment.kind"
                @click="segment.task && emit('open-task', segment.task.task)"
              >
                <span v-if="segment.kind === 'ran' && segment.task && !segment.task.reused && segment.width > 0.08" class="block truncate px-1.5 text-[11px] leading-8 text-primary-foreground">{{ segment.task.name }}</span>
              </component>
            </div>
            <div class="flex justify-between text-[11px] tabular-nums text-muted-foreground"><span>0s</span><span>{{ ms(runLength(data)) }}</span></div>
            <ul class="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" aria-label="Parts of the path">
              <li v-for="part in PARTS" :key="part.kind" class="border-b-2 pb-0.5" :class="part.line">{{ part.label }} <span class="tabular-nums text-foreground">{{ ms(totals[part.kind]) }}</span></li>
            </ul>
            <div class="-mx-5 -mb-5 overflow-x-auto border-t border-border-subtle">
              <table class="data-table">
                <thead>
                  <tr><th class="pl-5">Task</th><th class="max-sm:hidden">Step</th><th class="num max-sm:hidden">Before it</th><th class="num">Waited</th><th class="num max-sm:pr-5">Ran</th><th class="num pr-5 max-sm:hidden">Attempts</th></tr>
                </thead>
                <tbody>
                  <tr v-for="task in pathPages.shown.value" :key="task.task" class="cursor-pointer" @click="emit('open-task', task.task)">
                    <td class="max-w-0 pl-5 text-xs max-sm:w-full"><MiddleText :text="task.name" :tail="6" data-path-task /></td>
                    <td class="font-mono text-xs max-sm:hidden">{{ task.step }}</td>
                    <td class="num whitespace-nowrap text-xs max-sm:hidden">{{ ms(task.gap) }}</td>
                    <td class="num whitespace-nowrap text-xs">{{ ms(task.waited) }}</td>
                    <td class="num whitespace-nowrap text-xs max-sm:pr-5">{{ task.reused ? (task.reused === 'cache' ? 'From cache' : `From run ${task.reused}`) : ms(task.ran) }}</td>
                    <td class="num pr-5 text-xs max-sm:hidden">{{ formatCount(task.attempts) }}</td>
                  </tr>
                </tbody>
              </table>
              <ListPager v-if="pathPages.paged.value" v-model:page="pathPages.page.value" v-model:page-size="pathPages.pageSize.value" :total="pathPages.total.value" class="border-t border-border-subtle" />
            </div>
          </template>
        </section>
      </template>

      <section v-else-if="tasks" class="surface space-y-3 p-5" aria-labelledby="task-times-heading">
        <h3 id="task-times-heading" class="text-sm font-semibold text-foreground">Tasks over time</h3>
        <p class="text-xs text-muted-foreground">This node does not report the critical path, so each task shows from its start to its end.</p>
        <EmptyState v-if="!bars" compact title="No task has finished yet." />
        <div v-else class="-mx-5 -mb-5 overflow-hidden border-t border-border-subtle">
          <ul class="divide-y divide-border-subtle">
            <li v-for="bar in barPages.shown.value" :key="bar.task.task_id" class="grid grid-cols-[minmax(6rem,12rem)_minmax(0,1fr)] items-center gap-3 px-5 py-1.5">
              <button type="button" class="truncate text-left font-mono text-xs text-foreground hover:underline" :title="taskName(bar.task)" @click="emit('open-task', bar.task.task_id)">{{ taskName(bar.task) }}</button>
              <div class="relative h-3 rounded-sm bg-muted">
                <span class="absolute inset-y-0 min-w-[2px] rounded-sm" :class="barTone(bar.task)" :style="{ left: percent(bar.offset), width: percent(bar.width) }" :title="ms(Date.parse(bar.task.finished_at ?? '') - Date.parse(bar.task.started_at ?? ''))" />
              </div>
            </li>
          </ul>
          <div class="flex justify-between border-t border-border-subtle px-5 py-1 text-[11px] tabular-nums text-muted-foreground"><span>0s</span><span>{{ ms(bars.ended - bars.started) }}</span></div>
          <ListPager v-if="barPages.paged.value" v-model:page="barPages.page.value" v-model:page-size="barPages.pageSize.value" :total="barPages.total.value" class="border-t border-border-subtle" />
        </div>
      </section>

      <section class="surface space-y-3 p-5" aria-labelledby="step-times-heading">
        <div class="flex flex-wrap items-center gap-3">
          <h3 id="step-times-heading" class="flex-1 text-sm font-semibold text-foreground">Steps</h3>
          <Select :model-value="order" :options="ORDER_OPTIONS" aria-label="Order steps by" class="h-8 w-52 text-xs" @update:model-value="(value: string) => (order = value as StepOrder)" />
        </div>
        <p v-if="!sorted.length" class="text-xs text-muted-foreground">
          {{ measured || order === 'ran' ? 'No step has a figure to show here.' : 'No task has a measure of CPU time, memory or I/O.' }}
        </p>
        <div v-else class="-mx-5 -mb-5 overflow-x-auto border-t border-border-subtle">
          <table class="data-table">
            <thead>
              <tr>
                <th class="pl-5">Step</th>
                <th class="num">Tasks</th>
                <th class="num">Ran, together</th>
                <th class="num max-md:pr-5">Waited</th>
                <th class="num max-md:hidden">CPU time</th>
                <th class="num max-md:hidden">Peak memory</th>
                <th class="num max-md:hidden">Read</th>
                <th class="num max-md:hidden">Written</th>
                <th class="num pr-5 max-md:hidden">Staged</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="step in stepPages.shown.value" :key="step.step">
                <td class="pl-5 font-mono text-xs">
                  {{ step.step }}
                  <span class="mt-1 block h-1 rounded-full bg-muted" aria-hidden="true"><span class="block h-1 rounded-full bg-primary/70" :style="{ width: `${share(step)}%` }" /></span>
                </td>
                <td class="num text-xs">{{ formatCount(step.tasks) }}</td>
                <td class="num whitespace-nowrap text-xs">{{ ms(step.ran) }}</td>
                <td class="num whitespace-nowrap text-xs max-md:pr-5">{{ figure(step.waited, ms) }}</td>
                <td class="num whitespace-nowrap text-xs max-md:hidden">{{ figure(step.cpuMs, ms) }}</td>
                <td class="num whitespace-nowrap text-xs max-md:hidden">{{ figure(step.memoryPeak, bytesText) }}</td>
                <td class="num whitespace-nowrap text-xs max-md:hidden">{{ figure(step.readBytes, bytesText) }}</td>
                <td class="num whitespace-nowrap text-xs max-md:hidden">{{ figure(step.writeBytes, bytesText) }}</td>
                <td class="num whitespace-nowrap pr-5 text-xs max-md:hidden">{{ figure(step.stagedBytes, bytesText) }}</td>
              </tr>
            </tbody>
          </table>
          <ListPager v-if="stepPages.paged.value" v-model:page="stepPages.page.value" v-model:page-size="stepPages.pageSize.value" :total="stepPages.total.value" class="border-t border-border-subtle" />
        </div>
      </section>
    </template>
  </div>
</template>
