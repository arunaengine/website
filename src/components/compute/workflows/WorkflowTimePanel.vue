<script setup lang="ts">
// Where the time of a run went: its numbers, the critical path as one bar and a table, and the
// steps by time, CPU, memory and I/O. A node without the time facet gets a bar per task and the
// steps added up from the task list instead; what nobody measured stays unknown.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { ChartGantt, Hourglass, Layers2, ListOrdered, Pause, Route, Timer } from '@lucide/vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import FactTile from '@/components/ui/FactTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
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
  reportedResources,
  runLength,
  scaleSegments,
  sortSteps,
  stepsFromTasks,
  STEP_ORDERS,
  stepValue,
  taskBars,
  timeTiles,
  type PathSegment,
  type ScaledSegment,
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
// The tasks that failed; null while that is not known, so no part is then called finished.
const failed = shallowRef<ReadonlySet<string> | null>(null)
const failedSteps = shallowRef<ReadonlySet<string>>(new Set())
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
    const every = async (state?: 'failed') => {
      const listed: WorkflowTask[] = []
      let cursor: string | undefined
      do {
        const page = await props.source.tasks(cursor, active.signal, state)
        if (!current()) return null
        listed.push(...page.items)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      return listed
    }
    if (found) {
      data.value = found
      tasks.value = null
      failed.value = props.state === 'succeeded' ? new Set() : null
      failedSteps.value = new Set()
      if (failed.value) return
      const listed = await every('failed').catch(() => null)
      if (!current() || !listed) return
      failed.value = new Set(listed.map((task) => task.task_id))
      failedSteps.value = new Set(listed.map((task) => task.step))
      return
    }
    const listed = await every()
    if (!listed) return
    data.value = null
    tasks.value = listed
    failedSteps.value = new Set(listed.filter((task) => task.state === 'failed').map((task) => task.step))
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

type Part = 'finished' | 'failed' | 'ran' | 'waited' | 'between'
const PARTS: Array<{ part: Part; label: string; bar: string; about?: string }> = [
  { part: 'finished', label: 'Finished', bar: 'bg-mark-ok' },
  { part: 'failed', label: 'Failed', bar: 'bg-mark-failed' },
  { part: 'ran', label: 'Ran', bar: 'bg-mark-royal' },
  { part: 'waited', label: 'Waited to start', bar: 'bg-mark-warn' },
  { part: 'between', label: 'Setup and storage', bar: 'bg-mark-idle', about: 'Loading, planning and storing between the tasks' },
]
const taskFailed = (task: string) => failed.value?.has(task) === true
function partOf(segment: PathSegment): Part {
  if (segment.kind !== 'ran' || !segment.task) return segment.kind
  return failed.value === null ? 'ran' : taskFailed(segment.task.task) ? 'failed' : 'finished'
}
const barOf = (segment: PathSegment) => PARTS.find((entry) => entry.part === partOf(segment))!.bar
const tiles = computed(() => (data.value ? timeTiles(data.value) : null))
const segments = computed(() => (data.value ? pathSegments(data.value) : []))
const scaled = computed(() => (data.value ? scaleSegments(segments.value, runLength(data.value)) : []))
// A part this wide has room for the name above the bar and the time below it.
const named = (segment: ScaledSegment) => segment.kind === 'ran' && Boolean(segment.task) && !segment.task!.reused && segment.width > 0.12
// The legend: every part the path has, with its time.
const parts = computed(() => PARTS
  .map((entry) => ({ ...entry, time: segments.value.filter((segment) => partOf(segment) === entry.part).reduce((sum, segment) => sum + segment.time, 0) }))
  .filter((entry) => entry.time > 0))
// The bar names its tasks with their times; the legend adds the parts nobody named there.
const unnamed = computed(() => parts.value.filter((part) => scaled.value.some((segment) => partOf(segment) === part.part && !named(segment))))
const path = computed(() => data.value?.criticalPath ?? [])
// The table repeats the bar where every task is named and none waited or was tried again.
const plain = computed(() => scaled.value.filter((segment) => segment.kind === 'ran').every(named)
  && path.value.every((task) => !task.waited && !task.reused && task.attempts === 1))
const pathPages = usePagedList(path)
const ms = (value: number) => formatDuration(value) || '0s'
const percent = (fraction: number) => `${(fraction * 100).toFixed(3)}%`

// ── Steps ────────────────────────────────────────────────────────────────────

const order = ref<StepOrder>('ran')
const ORDER_OPTIONS = STEP_ORDERS.map((entry) => ({ ...entry }))
const steps = computed<StepTime[]>(() => (data.value ? data.value.steps : tasks.value ? stepsFromTasks(tasks.value) : []))
const sorted = computed(() => sortSteps(steps.value, order.value))
// A step wears the color of its state, as in the path; while the failed ones are not known it only ran.
const stepBar = (step: string) => (failedSteps.value.has(step) ? 'bg-mark-failed' : data.value && failed.value === null ? 'bg-mark-royal' : props.state === 'running' ? 'bg-mark-sky' : 'bg-mark-ok')
const largest = computed(() => (sorted.value.length ? stepValue(sorted.value[0], order.value) ?? 0 : 0))
const share = (step: StepTime) => (largest.value > 0 ? ((stepValue(step, order.value) ?? 0) / largest.value) * 100 : 0)
const stepPages = usePagedList(sorted)
const measured = computed(() => steps.value.some((step) => step.cpuMs !== null || step.memoryPeak !== null))
const resources = computed(() => reportedResources(steps.value))
const figure = (value: number | null, show: (value: number) => string) => (value === null ? 'Unknown' : show(value))
// With one task per step the name of the step says nothing more than the task.
const stepNamed = computed(() => path.value.some((task) => (steps.value.find((step) => step.step === task.step)?.tasks ?? 2) > 1))

// ── Task bars, without the facet ─────────────────────────────────────────────

const bars = computed(() => (tasks.value ? taskBars(tasks.value) : null))
const barList = computed(() => bars.value?.bars ?? [])
const barPages = usePagedList(barList)
function barTone(task: WorkflowTask): string {
  if (task.state === 'failed') return 'bg-mark-failed'
  if (task.cached) return 'bg-mark-idle'
  if (task.state === 'running') return 'bg-mark-sky'
  return task.state === 'succeeded' ? 'bg-mark-ok' : 'bg-mark-royal'
}
const taskName = (task: WorkflowTask) => `${task.step}${task.index !== null && task.index !== undefined ? ` #${task.index + 1}` : ''}`
</script>

<template>
  <div class="space-y-6">
    <SectionSkeleton v-if="loading && !data && !tasks" />
    <ErrorPanel v-else-if="error && !data && !tasks" :message="error" @retry="load" />
    <template v-else>
      <Notice v-if="error" tone="warning">The times could not be read again: {{ error }}</Notice>

      <template v-if="data && tiles">
        <dl class="surface grid grid-cols-2 gap-x-6 gap-y-5 p-5 lg:grid-cols-4" aria-label="Run times">
          <FactTile :icon="Timer" label="Total task time"><span class="tabular-nums">{{ ms(tiles.ran) }}</span></FactTile>
          <FactTile :icon="Layers2" label="Concurrent tasks"><span class="tabular-nums">{{ tiles.parallel.toFixed(1) }}</span></FactTile>
          <FactTile :icon="Hourglass" label="Start delay"><span class="tabular-nums">{{ ms(tiles.waited) }}</span></FactTile>
          <FactTile :icon="Pause" label="Idle time"><span class="tabular-nums">{{ ms(tiles.idle) }}</span></FactTile>
        </dl>

        <section aria-labelledby="critical-path-heading">
          <SectionHeading id="critical-path-heading" title="Critical path" :icon="Route" :level="3" info="The chain of tasks that set the length of the run." :count="path.length ? `${formatCount(path.length)} ${path.length === 1 ? 'task' : 'tasks'}` : undefined" />
          <EmptyState v-if="!path.length" compact :icon="Route" title="No tasks ran" />
          <div v-else class="surface overflow-hidden">
            <div class="p-5">
              <div class="relative h-[62px]" role="group" :aria-label="`Critical path: ${parts.map((part) => `${part.label} ${ms(part.time)}`).join(', ')}`" data-critical-path>
                <component
                  :is="segment.task ? 'button' : 'span'"
                  v-for="(segment, index) in scaled"
                  :key="index"
                  :type="segment.task ? 'button' : undefined"
                  class="absolute inset-y-0 flex min-w-[3px] flex-col gap-2 pr-0.5 text-left last:pr-0"
                  :style="{ left: percent(segment.offset), width: percent(segment.width) }"
                  :title="`${ms(segment.time)} ${segment.what.toLowerCase()}${segment.task ? `: ${segment.task.name}` : ''}`"
                  :data-kind="segment.kind"
                  :data-part="partOf(segment)"
                  @click="segment.task && emit('open-task', segment.task.task)"
                >
                  <span class="h-[18px] text-[13px] font-medium leading-[18px] text-foreground"><MiddleText v-if="named(segment)" :text="segment.task!.name" :tail="6" data-path-task /></span>
                  <span class="bar-cut block h-2.5" :class="barOf(segment)" />
                  <span v-if="named(segment)" class="truncate text-xs tabular-nums" :class="partOf(segment) === 'failed' ? 'text-status-failed' : 'text-muted-foreground'">{{ ms(segment.time) }}<template v-if="partOf(segment) === 'failed'">&ensp;Failed</template></span>
                </component>
              </div>
              <ul v-if="unnamed.length" class="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] leading-[18px] text-muted-foreground" aria-label="Parts of the path">
                <li v-for="part in unnamed" :key="part.part" class="flex items-center gap-2" :title="part.about"><span class="bar-cut h-2 w-4" :class="part.bar" aria-hidden="true" />{{ part.label }} <span class="font-medium tabular-nums text-foreground">{{ ms(part.time) }}</span></li>
              </ul>
            </div>
            <table v-if="!plain" class="data-table border-t border-border-subtle">
              <thead>
                <tr class="[&>th]:whitespace-nowrap"><th class="pl-5">Task</th><th v-if="failed?.size" class="max-sm:hidden"><span class="sr-only">State</span></th><th v-if="stepNamed" class="max-sm:hidden">Step</th><th class="num max-sm:hidden">Before task</th><th class="num">Waited</th><th class="num max-sm:pr-5">Ran</th><th class="num pr-5 max-sm:hidden">Attempts</th></tr>
              </thead>
              <tbody>
                <tr v-for="task in pathPages.shown.value" :key="task.task" class="cursor-pointer" @click="emit('open-task', task.task)">
                  <td class="w-full max-w-0 pl-5 text-[13px]"><MiddleText :text="task.name" :tail="6" data-path-task /><StatusPill v-if="taskFailed(task.task)" state="Failed" class="mb-1 mt-1.5 sm:hidden" /></td>
                  <td v-if="failed?.size" class="max-sm:hidden"><StatusPill v-if="taskFailed(task.task)" state="Failed" /></td>
                  <td v-if="stepNamed" class="whitespace-nowrap font-mono text-xs max-sm:hidden">{{ task.step }}</td>
                  <td class="num whitespace-nowrap text-xs max-sm:hidden">{{ ms(task.gap) }}</td>
                  <td class="num whitespace-nowrap text-xs">{{ ms(task.waited) }}</td>
                  <td class="num whitespace-nowrap text-xs max-sm:pr-5">{{ task.reused ? (task.reused === 'cache' ? 'From cache' : `From run ${task.reused}`) : ms(task.ran) }}</td>
                  <td class="num pr-5 text-xs max-sm:hidden">{{ formatCount(task.attempts) }}</td>
                </tr>
              </tbody>
            </table>
            <ListPager v-if="!plain && pathPages.paged.value" v-model:page="pathPages.page.value" v-model:page-size="pathPages.pageSize.value" :total="pathPages.total.value" class="border-t border-border-subtle" />
          </div>
        </section>
      </template>

      <section v-else-if="tasks" aria-labelledby="task-times-heading">
        <SectionHeading id="task-times-heading" title="Tasks over time" :icon="ChartGantt" :level="3" info="The node reports no critical path for this run." />
        <EmptyState v-if="!bars" compact :icon="ChartGantt" title="No finished tasks" />
        <div v-else class="surface overflow-hidden">
          <ul class="divide-y divide-border-subtle">
            <li v-for="bar in barPages.shown.value" :key="bar.task.task_id" class="grid grid-cols-[minmax(6rem,12rem)_minmax(0,1fr)] items-center gap-3 px-5 py-1.5">
              <button type="button" class="truncate text-left font-mono text-xs text-foreground hover:underline" :title="taskName(bar.task)" @click="emit('open-task', bar.task.task_id)">{{ taskName(bar.task) }}</button>
              <div class="bar-cut relative h-2.5 bg-mark-track">
                <span class="absolute inset-y-0 min-w-[2px]" :class="barTone(bar.task)" :style="{ left: percent(bar.offset), width: percent(bar.width) }" :title="ms(Date.parse(bar.task.finished_at ?? '') - Date.parse(bar.task.started_at ?? ''))" />
              </div>
            </li>
          </ul>
          <div class="flex justify-between border-t border-border-subtle px-5 py-1 text-xs tabular-nums text-muted-foreground"><span>0s</span><span>{{ ms(bars.ended - bars.started) }}</span></div>
          <ListPager v-if="barPages.paged.value" v-model:page="barPages.page.value" v-model:page-size="barPages.pageSize.value" :total="barPages.total.value" class="border-t border-border-subtle" />
        </div>
      </section>

      <section aria-labelledby="step-times-heading">
        <SectionHeading id="step-times-heading" title="Steps" :icon="ListOrdered" :level="3" :info="resources.missing ?? undefined">
          <template v-if="steps.length > 1" #actions>
            <Select :model-value="order" :options="ORDER_OPTIONS" aria-label="Order steps by" class="h-8 w-48 text-xs" @update:model-value="(value: string) => (order = value as StepOrder)" />
          </template>
        </SectionHeading>
        <EmptyState v-if="!sorted.length" compact :icon="ListOrdered" :title="measured || order === 'ran' ? 'No step metrics' : 'No CPU, memory or I/O metrics'" />
        <div v-else class="surface overflow-hidden">
          <table class="data-table">
            <thead>
              <tr>
                <th class="pl-5">Step</th>
                <th class="max-sm:hidden"><span class="sr-only">Compared with the longest</span></th>
                <th class="num">Run time</th>
                <th class="num">Tasks</th>
                <th class="num max-md:pr-5" :class="resources.shown.length ? '' : 'pr-5'">Waited</th>
                <th v-for="entry in resources.shown" :key="entry.key" class="num last:pr-5 max-md:hidden">{{ entry.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="step in stepPages.shown.value" :key="step.step">
                <td class="pl-5 font-mono text-xs">
                  <span class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 max-sm:flex-col max-sm:items-start">{{ step.step }}<StatusPill v-if="failedSteps.has(step.step)" state="Failed" class="font-sans" /></span>
                  <span class="bar-cut mb-1 mt-2 block h-2 overflow-hidden bg-mark-track sm:hidden" aria-hidden="true"><span class="block h-2" :class="stepBar(step.step)" :style="{ width: `${share(step)}%` }" /></span>
                </td>
                <td class="w-1/2 max-sm:hidden"><span class="bar-cut mx-1 block h-2 overflow-hidden bg-mark-track" aria-hidden="true"><span class="block h-2" :class="stepBar(step.step)" :style="{ width: `${share(step)}%` }" /></span></td>
                <td class="num whitespace-nowrap text-[13px] font-medium">{{ ms(step.ran) }}</td>
                <td class="num text-xs text-muted-foreground">{{ formatCount(step.tasks) }}</td>
                <td class="num whitespace-nowrap text-xs text-muted-foreground max-md:pr-5" :class="resources.shown.length ? '' : 'pr-5'">{{ figure(step.waited, ms) }}</td>
                <td v-for="entry in resources.shown" :key="entry.key" class="num whitespace-nowrap text-xs text-muted-foreground last:pr-5 max-md:hidden">{{ figure(step[entry.key], entry.key === 'cpuMs' ? ms : bytesText) }}</td>
              </tr>
            </tbody>
          </table>
          <ListPager v-if="stepPages.paged.value" v-model:page="stepPages.page.value" v-model:page-size="stepPages.pageSize.value" :total="stepPages.total.value" class="border-t border-border-subtle" />
        </div>
      </section>
    </template>
  </div>
</template>
