<script setup lang="ts">
// One workflow run, live: its graph with each step's state, its tasks, outputs and inputs in
// URL tabs, and each task in the centered task dialog. The run is read from the node that holds
// it (?node=), or from this computer's node for a local run (?place=local). Run again opens the
// launch page filled from this run; nothing starts from here without it.
import { useNow } from '@/composables/useNow'
import FactTile from '@/components/ui/FactTile.vue'
import ShareBar, { type Share } from '@/components/ui/ShareBar.vue'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import IconButton from '@/components/ui/IconButton.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Pagination from '@/components/ui/Pagination.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import { stateTone } from '@/lib/stateBadge'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import RunComparePicker from '@/components/compute/workflows/RunComparePicker.vue'
import WorkflowDagCanvas from '@/components/compute/workflows/WorkflowDagCanvas.vue'
import WorkflowTaskDialog from '@/components/compute/workflows/WorkflowTaskDialog.vue'
import WorkflowTimePanel from '@/components/compute/workflows/WorkflowTimePanel.vue'
import { graphPlacer, runGraph, type RunStepNodeData } from '@/components/compute/workflows/nodeData'
import { saveBlob } from '@/composables/useKeyedRead'
import { PAGE_SIZES } from '@/composables/useListPages'
import { usePagedList } from '@/composables/usePagedList'
import { useWorkflowRun } from '@/composables/useWorkflowRun'
import { askNodes, useHostNodes } from '@/components/compute/starts/nodes'
import { sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { providePageContext } from '@/composables/usePageContext'
import { ApiError } from '@/lib/api'
import { getWorkflowRunSnapshot } from '@/lib/api/workflows'
import type { WorkflowRunState, WorkflowTask } from '@/lib/api/workflows'
import { folderRoute } from '@/lib/crate/dataIdentity'
import { formatCount } from '@/lib/formatCount'
import { bytesText, isActiveRun, isCutOff, isEndedRun, isFinishedRun, planSummary, runStateLabel, VERDICT_LABEL } from '@/lib/workflows/runState'
import { formatDateTime, formatDuration, relativeTime, urlSegments } from '@/lib/utils'
import { Ban, CalendarDays, ChartGantt, CircleCheck, Clock, Ellipsis, FileInput, FileOutput, GitBranch, ListTodo, Play, RotateCcw, ScrollText, Trash2, Upload, Workflow, Waypoints, Server } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const runId = computed(() => String(route.params.runId ?? ''))
const node = computed(() => (typeof route.query.node === 'string' && route.query.node ? route.query.node : null))
const local = computed(() => route.query.place === 'local')

// A run lives on the node that made it. An address without ?node= asks every node that hosts
// workflows, as the run lists do, and names the holder in the address once one has the run.
const { realmInfo, currentUser, canAdminGroups } = useAruna()
const hosts = useHostNodes()
const located = ref('')
const unanswered = ref<string[]>([])
let finding: AbortController | null = null
async function locate() {
  finding?.abort()
  unanswered.value = []
  const id = runId.value
  if (!id || node.value || local.value) {
    located.value = id
    return
  }
  located.value = ''
  if (!realmInfo.value) return
  const control = (finding = new AbortController())
  try {
    const found = await askNodes(hosts.value, (client, _cursor, signal) => getWorkflowRunSnapshot(id, client, signal).then(
      (snapshot) => ({ items: [snapshot] }),
      (cause) => {
        if (cause instanceof ApiError && cause.status === 404) return { items: [] }
        throw cause
      },
    ), { epoch: sessionEpoch.value, signal: control.signal, pages: 1 })
    if (control.signal.aborted) return
    const holder = found.items[0]
    if (holder?.nodeId) void router.replace({ query: { ...route.query, node: holder.nodeId } })
    else if (holder || !found.failed.length) located.value = id
    else unanswered.value = found.failed.map((entry) => entry.name)
  } catch {
    // The session ended or the address changed; the newer search answers.
  }
}
watch([runId, node, local, sessionEpoch, () => Boolean(realmInfo.value), () => hosts.value.map((host) => host.nodeId).join()], () => void locate(), { immediate: true })
onScopeDispose(() => finding?.abort())
const run = useWorkflowRun({ runId: located, node, local })
const snapshot = run.snapshot

// ── URL state ────────────────────────────────────────────────────────────────

const VIEWS = ['graph', 'tasks', 'timeline', 'outputs', 'inputs'] as const
type View = (typeof VIEWS)[number]
// The graph of a run is wider than a phone, so there the tasks open first.
const first: View = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639.98px)').matches ? 'tasks' : 'graph'
const view = computed<View>(() => VIEWS.find((entry) => entry === route.query.view) ?? first)
function setQuery(patch: Record<string, string | undefined>) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries({ ...route.query, ...patch })) if (typeof value === 'string' && value) query[key] = value
  void router.replace({ query })
}
const setView = (next: string) => setQuery({ view: next === first ? undefined : next })
const openTaskId = computed(() => (typeof route.query.task === 'string' ? route.query.task : null))
const openTask = (taskId: string) => setQuery({ task: taskId })

// The Tasks view follows ?step= and ?state=.
watch(() => [route.query.step, route.query.state], ([step, state]) => {
  run.taskStep.value = typeof step === 'string' ? step : ''
  run.taskState.value = (typeof state === 'string' ? state : '') as '' | WorkflowRunState
}, { immediate: true })
watch([view, () => run.loadState.value, runId], ([shown, loaded]) => {
  if (shown === 'tasks' && loaded === 'ready') run.reloadTasks()
}, { immediate: true })

// ── Summary ──────────────────────────────────────────────────────────────────

const state = computed(() => snapshot.value?.state ?? 'unknown')
const active = computed(() => isActiveRun(state.value))
const finished = computed(() => isFinishedRun(state.value))
const ended = computed(() => isEndedRun(state.value))
const title = computed(() => snapshot.value?.workflow_name || (snapshot.value ? `Run ${snapshot.value.run_id}` : 'Workflow run'))
providePageContext(() => (snapshot.value ? { kind: 'workflow run', title: title.value, details: { 'run id': runId.value, state: state.value, node: node.value ?? '' } } : null))
const nodes = computed(() => {
  const seen: string[] = []
  for (const step of snapshot.value?.steps ?? []) if (step.node_id && !seen.includes(step.node_id)) seen.push(step.node_id)
  if (!seen.length && snapshot.value?.node_id) seen.push(snapshot.value.node_id)
  return seen
})
const plan = computed(() => (snapshot.value?.plan ? planSummary(snapshot.value.plan) : null))
const now = useNow()
const duration = computed(() => {
  const start = snapshot.value?.started_at ? Date.parse(snapshot.value.started_at) : NaN
  const end = snapshot.value?.finished_at ? Date.parse(snapshot.value.finished_at) : active.value ? now.value : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? formatDuration(end - start) : ''
})
// An older node leaves `writable` out; then the node decides on each action, as before.
const mayAct = computed(() => snapshot.value?.writable !== false)
const RESUME_HINT = 'Resume runs only unfinished steps.'
const cutOff = computed(() => isCutOff(snapshot.value))
const noticeText = computed(() => (cutOff.value ? 'The node that manages this run does not answer, so this copy may be out of date.' : snapshot.value?.notice ?? ''))
// A run that is cut off is resumed only by its owner or a realm admin (runs/control.rs active).
const resumable = computed(() => mayAct.value && snapshot.value?.resumable !== false && (cutOff.value
  ? canAdminGroups.value || (Boolean(currentUser.value) && snapshot.value?.created_by === currentUser.value?.id)
  : ended.value && state.value !== 'succeeded'))
const outputFolder = computed(() => {
  const output = snapshot.value?.output
  if (!output?.bucket || local.value) return null
  const to = folderRoute(output.bucket, output.prefix ?? '')
  return { text: `${output.bucket}/${output.prefix ?? ''}`, to: { ...to, query: { ...to.query, ...(output.node_id ? { node: output.node_id } : {}) } } }
})
// Run again fills the launch page from this run on the node that holds it.
const againRoute = computed(() => snapshot.value && {
  name: 'workflow-launch',
  params: { workflowId: snapshot.value.workflow_id },
  query: { again: snapshot.value.run_id, ...(node.value ? { node: node.value } : {}) },
})
const LIVE_TEXT: Record<string, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', failed: 'Not live' }

// ── Graph ────────────────────────────────────────────────────────────────────

// The layout is kept while the set of cards stays; a state change only recolors them.
const place = graphPlacer()
const room = ref(0)
const written = computed(() => (snapshot.value?.outputs ? new Set(snapshot.value.outputs.filter((file) => file.key).map((file) => file.name)) : null))
const canvas = computed(() => place(run.graph.value ? runGraph(run.graph.value, snapshot.value?.steps ?? [], written.value) : { nodes: [], edges: [] }, room.value))
/** An input or output card leads to the tab that lists its values or files. */
const openEnd = (id: string) => setView(canvas.value.nodes.find((node) => node.id === id)?.data.kind === 'output' ? 'outputs' : 'inputs')
const stepNames = computed(() => (run.graph.value?.nodes ?? []).filter((entry) => entry.kind === 'step' || entry.kind === 'subworkflow').map((entry) => entry.id))

function expand(step: string) {
  setQuery({ view: 'tasks', step, state: undefined })
}
function openCard(data: RunStepNodeData) {
  if (data.taskId) openTask(data.taskId)
  else expand(data.step)
}

// How many steps the workflow has. The node lists a step only once it has a task, so until the run
// completed only a graph that is complete and holds every listed step tells; null is not known.
const stepTotal = computed(() => {
  const steps = snapshot.value?.steps ?? []
  if (state.value === 'succeeded') return steps.length
  return run.graph.value?.complete && steps.every((step) => stepNames.value.includes(step.step)) ? stepNames.value.length : null
})
// The steps by state, for the summary and the way to the failed one.
const progress = computed(() => {
  const steps = snapshot.value?.steps ?? []
  if (!steps.length) return null
  const count = (...states: string[]) => steps.filter((step) => states.includes(step.state)).length
  const done = count('succeeded', 'cached')
  const parts: Share[] = [
    { label: 'Completed', value: done, tone: 'ok' },
    { label: 'Running', value: count('running'), tone: 'active' },
    { label: 'Failed', value: count('failed'), tone: 'failed' },
  ]
  return { done, total: stepTotal.value, parts: [...parts, { label: 'Not done', value: (stepTotal.value ?? steps.length) - parts.reduce((sum, part) => sum + part.value, 0), tone: 'muted' as const }] }
})
// The first thing a person asks: how is it doing.
const headline = computed(() => {
  const steps = snapshot.value?.steps ?? []
  const at = (wanted: string) => {
    const place = steps.findIndex((step) => step.state === wanted) + 1
    return place ? `Step ${place}${stepTotal.value === null ? '' : ` of ${stepTotal.value}`}` : ''
  }
  if (state.value === 'failed') return at('failed') || 'Failed'
  if (active.value) return at('running') || 'Waiting to run'
  return stateTone(state.value ?? '') === 'done' ? 'Completed' : 'Stopped'
})
const errorText = computed(() => (snapshot.value?.error ?? '').replace(/^./, (first) => first.toUpperCase()))
const failedStep = computed(() => snapshot.value?.steps?.find((step) => step.state === 'failed')?.step ?? '')

// ── Tasks ────────────────────────────────────────────────────────────────────

const STATES = ['running', 'queued', 'succeeded', 'failed', 'cancelled'] as const
// The node counts the tasks of each step by state; a reused task counts as completed too. Without
// those counts for every step in question the choices show no number, and none is left out.
const taskCounts = computed(() => {
  const steps = (snapshot.value?.steps ?? []).filter((step) => !run.taskStep.value || step.step === run.taskStep.value)
  if (!steps.length || steps.some((step) => !step.counts || step.total === null || step.total === undefined)) return null
  return Object.fromEntries(STATES.map((entry) => [entry, steps.reduce((sum, step) => sum + (step.counts[entry] ?? 0), 0)])) as Record<(typeof STATES)[number], number>
})
const stateOptions = computed(() => {
  const counts = taskCounts.value
  return [
    { value: '', label: 'All', count: counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : undefined },
    ...STATES.map((entry) => ({ value: entry as string, label: runStateLabel(entry), count: counts?.[entry] })),
  ].filter((option) => !option.value || option.count !== 0 || option.value === run.taskState.value)
})
const statePicks = computed(() => stateOptions.value.map(({ value, label, count }) => ({ value, label: count === undefined ? label : `${label} ${formatCount(count)}` })))
// One task alone has nothing to filter.
const manyTasks = computed(() => run.tasks.value.length > 1 || run.taskPage.value > 1 || run.tasksHaveNext.value || Boolean(run.taskStep.value || run.taskState.value))
const failedOnly = computed(() => run.taskState.value === 'failed')
const pickState = (value: string) => setQuery({ state: value || undefined })
const stepOptions = computed(() => [{ value: '', label: 'All steps' }, ...stepNames.value.map((name) => ({ value: name, label: name }))])
const SIZES = PAGE_SIZES.filter((size) => size <= 100).map((size) => ({ value: String(size), label: String(size) }))
const tasksState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (run.tasksError.value && !run.tasks.value.length) return 'error'
  if (run.tasksLoading.value && !run.tasks.value.length) return 'loading'
  return run.tasks.value.length || run.taskPage.value > 1 ? 'ready' : 'empty'
})
const tasksRange = computed(() => {
  const first = (run.taskPage.value - 1) * run.taskPageSize.value + 1
  const listed = run.tasks.value.length
  if (!listed) return ''
  const total = run.taskTotal.value
  return total !== null ? `${formatCount(first)}-${formatCount(first + listed - 1)} of ${formatCount(total)}` : `${formatCount(first)}-${formatCount(first + listed - 1)}`
})
// How long a task ran, or runs until now; null while the node gives no time.
const taskMs = (task: WorkflowTask) => {
  const start = task.started_at ? Date.parse(task.started_at) : NaN
  const end = task.finished_at ? Date.parse(task.finished_at) : task.state === 'running' ? now.value : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null
}
const longestTask = computed(() => Math.max(0, ...run.tasks.value.map((task) => taskMs(task) ?? 0)))
const taskShare = (task: WorkflowTask) => (longestTask.value ? `${((taskMs(task) ?? 0) / longestTask.value) * 100}%` : '0%')
const TASK_BARS: Record<string, string> = { succeeded: 'bg-mark-ok', failed: 'bg-mark-failed', running: 'bg-mark-sky' }
const taskBar = (task: WorkflowTask) => TASK_BARS[task.state ?? ''] ?? 'bg-mark-idle'
const taskTime = (task: WorkflowTask) => {
  const ms = taskMs(task)
  return ms === null ? '-' : formatDuration(ms) || '0s'
}

// A task that never started says so; one that ran without a word on the cache stays unknown.
const waitingTask = (task: WorkflowTask) => !task.started_at && ['queued', 'planning', 'cancelled'].includes(task.state ?? '')
const startedText = (task: WorkflowTask) => (task.started_at ? relativeTime(task.started_at) : waitingTask(task) ? 'Not started' : 'Unknown')
const cacheText = (task: WorkflowTask) => (task.cached ? 'Yes' : task.state === 'succeeded' || task.state === 'running' || (task.started_at && task.cached === false) ? 'No' : waitingTask(task) ? '-' : 'Unknown')

// ── Outputs and inputs ───────────────────────────────────────────────────────

const outputs = computed(() => snapshot.value?.outputs ?? [])
const outputPage = ref(1)
const outputSize = ref(10)
const pagedOutputs = computed(() => outputs.value.length > 10 ? outputs.value.slice((outputPage.value - 1) * outputSize.value, outputPage.value * outputSize.value) : outputs.value)
const namedTexts = (values?: Record<string, unknown> | null) => Object.entries(values ?? {}).map(([name, value]) => ({ name, text: typeof value === 'string' ? value : JSON.stringify(value) }))
const valueRows = computed(() => namedTexts(snapshot.value?.values))
// The numbers and texts the run gives as results; a long text opens on its own.
const resultRows = computed(() => namedTexts(snapshot.value?.result_values))
const { page: resultPage, pageSize: resultSize, total: resultTotal, shown: shownResults, paged: resultsPaged } = usePagedList(resultRows)
const LONG_RESULT = 240
const openResults = ref(new Set<string>())
function toggleResult(name: string) {
  const next = new Set(openResults.value)
  if (!next.delete(name)) next.add(name)
  openResults.value = next
}
const pinRows = computed(() => Object.entries(snapshot.value?.inputs ?? {}).flatMap(([name, pins]) => (Array.isArray(pins) ? pins : [pins]).map((pin) => ({ name, pin }))))
const { page: pinPage, pageSize: pinSize, total: pinTotal, shown: shownPins, paged: pinsPaged } = usePagedList(pinRows)

// ── Actions ──────────────────────────────────────────────────────────────────

// Cancel, Delete and Publish show their failure in their dialog; the other actions above the run.
const DIALOG_ACTIONS: string[] = ['cancel', 'delete', 'publish']
const failureOf = (name: string) => (run.actionFailed.value === name ? run.actionError.value : null)
const pageFailure = computed(() => (DIALOG_ACTIONS.includes(run.actionFailed.value ?? '') ? null : run.actionError.value))
// A dialog opens without the failure of its last try.
function forget(name: string) {
  if (run.actionFailed.value !== name) return
  run.actionError.value = null
  run.actionFailed.value = null
}
const deleting = ref(false)
const cancelOpen = ref(false)
async function confirmCancel() {
  if (await run.cancel()) cancelOpen.value = false
}
const comparing = ref(false)
function runAgain() {
  if (againRoute.value) void router.push(againRoute.value)
}
async function resume() {
  const next = await run.again('resume')
  if (!next) return
  const holder = next.node_id ?? node.value
  void router.push({ name: 'workflow-run', params: { runId: next.run_id }, query: { ...(holder ? { node: holder } : {}), ...(local.value ? { place: 'local' } : {}) } })
}
async function confirmDelete() {
  if (await run.remove()) void router.push({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' })
}
async function saveReport() {
  const file = await run.report()
  if (file) saveBlob(file.blob, file.filename)
}
async function saveCrate() {
  const file = await run.crate()
  if (file) saveBlob(file.blob, file.filename)
}

// A run of this computer reaches the group only when its owner publishes it.
const publishing = ref(false)
const publishTarget = ref<{ bucket: string; nodeId: string } | null>(null)
const publishPrefix = ref('runs/')
async function publish() {
  if (!publishTarget.value) return
  const done = await run.publish({ node_id: publishTarget.value.nodeId, bucket: publishTarget.value.bucket, prefix: publishPrefix.value.trim() || undefined })
  if (done) publishing.value = false
}
</script>

<template>
  <div>
    <PageHeader :title="title" :crumbs="[{ label: 'Runs', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' } }, { label: title }]" :docs="{ topic: 'compute-run', section: 'Follow the run' }">
      <template v-if="snapshot" #actions>
        <div class="flex flex-nowrap items-center gap-2">
          <Button v-if="active && mayAct" variant="outline" size="sm" :disabled="run.acting.value === 'cancel'" @click="forget('cancel'); cancelOpen = true"><Ban class="size-3.5" /> Cancel</Button>
          <Button v-if="resumable" size="sm" :disabled="Boolean(run.acting.value)" title="Repeats the unfinished steps" @click="resume"><Play class="size-3.5" /> Resume</Button>
          <Button v-if="ended && mayAct && !local && againRoute" variant="outline" size="sm" title="Opens the start page with the values of this run" @click="runAgain"><RotateCcw class="size-3.5" /> Run again</Button>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <IconButton label="More actions" variant="outline" size="icon-sm"><Ellipsis class="size-4" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-64 p-1.5">
              <DropdownMenuItem v-if="!local" class="cursor-pointer" @click="comparing = true">Compare</DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer" @click="saveCrate">Export RO-Crate metadata (JSON-LD)</DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer" @click="saveReport">Export report (.html file)</DropdownMenuItem>
              <template v-if="ended && mayAct">
                <DropdownMenuSeparator />
                <DropdownMenuItem class="cursor-pointer gap-2 text-destructive focus:text-destructive" @click="forget('delete'); deleting = true"><Trash2 class="size-3.5" /> Delete run</DropdownMenuItem>
              </template>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
    </PageHeader>

    <div class="w-full space-y-5 page-x py-6">
      <ErrorPanel v-if="unanswered.length" :message="`This run was not found on the nodes that answered. No answer from ${unanswered.join(', ')}.`" @retry="locate" />
      <SectionSkeleton v-else-if="run.loadState.value === 'loading'" />
      <ErrorPanel v-else-if="run.loadState.value === 'error'" :message="run.error.value || 'Run unavailable'" @retry="run.reload" />
      <template v-else-if="snapshot">
        <Notice v-if="pageFailure" tone="error" data-run-failure>{{ pageFailure }}</Notice>
        <Notice v-if="noticeText" tone="warning" data-run-notice>{{ noticeText }}</Notice>
        <Notice v-if="run.streamError.value" tone="warning">Live updates stopped: {{ run.streamError.value }}</Notice>

        <!-- The reason of a failure follows the progress; beside each other the facts come first. -->
        <section class="surface grid gap-x-8 gap-y-5 p-5 text-sm lg:grid-cols-[minmax(0,1.35fr)_minmax(0,3fr)]" aria-label="Summary">
          <div class="flex min-w-0 flex-col justify-center gap-3.5 lg:border-r lg:border-border-subtle lg:pr-8">
            <p class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span class="font-display text-2xl font-semibold leading-8 text-foreground" data-run-headline>{{ headline }}</span>
              <StatusPill :state="runStateLabel(state)" :tone="stateTone(state ?? '') === 'done' ? 'done' : undefined" />
              <span v-if="active && run.live.value !== 'live' && LIVE_TEXT[run.live.value]" class="text-xs text-muted-foreground">{{ LIVE_TEXT[run.live.value] }}</span>
            </p>
            <div v-if="progress">
              <!-- Shares of an unknown whole would look like progress, so then only the words stand here. -->
              <ShareBar v-if="progress.total !== null" :parts="progress.parts" class="!h-2" />
              <p class="mt-1.5 text-xs tabular-nums text-muted-foreground" :class="headline.startsWith('Step') && progress.total !== null ? 'sr-only' : ''">{{ progress.done }}{{ progress.total === null ? '' : ` of ${progress.total}` }} completed</p>
            </div>
          </div>
          <Notice v-if="snapshot.error" tone="error" class="lg:order-last lg:col-span-2">
            <div class="flex gap-x-4 gap-y-3 max-sm:flex-col sm:items-center">
              <div class="min-w-0 flex-1">
                <p v-if="failedStep" class="font-medium"><span class="font-mono text-[13px]">{{ failedStep }}</span> failed</p>
                <p v-else class="font-medium">{{ errorText }}</p>
                <p class="flex flex-wrap gap-x-4 text-muted-foreground empty:hidden"><span v-if="failedStep">{{ errorText }}</span><span v-if="resumable" data-resume-hint>{{ RESUME_HINT }}</span></p>
              </div>
              <Button v-if="failedStep" variant="outline" size="sm" class="shrink-0 self-start text-foreground sm:self-center" @click="expand(failedStep)"><ScrollText class="size-3.5" /> View failed task</Button>
            </div>
          </Notice>
          <p v-else-if="resumable" class="text-xs text-muted-foreground lg:order-last lg:col-span-2" data-resume-hint>{{ RESUME_HINT }}</p>
          <dl class="grid grid-cols-2 gap-x-6 gap-y-5 xl:grid-cols-3">
            <FactTile :icon="GitBranch" label="Workflow"><RouterLink :to="{ name: 'workflow-detail', params: { workflowId: snapshot.workflow_id }, query: { version: snapshot.version } }" class="text-primary hover:underline">{{ snapshot.workflow_name || 'Open the workflow' }}</RouterLink><span class="block text-xs font-normal text-muted-foreground">Version {{ snapshot.version }}</span></FactTile>
            <FactTile v-if="outputFolder" :icon="FileOutput" label="Results folder" class="max-sm:order-last max-sm:col-span-2"><RouterLink :to="outputFolder.to" class="block font-mono text-xs leading-[18px] text-primary [overflow-wrap:anywhere] hover:underline" data-output-folder><span class="block">{{ outputFolder.text.split('/', 1)[0] }}/</span><template v-for="(part, index) in urlSegments(outputFolder.text.slice(outputFolder.text.indexOf('/') + 1))" :key="index"><wbr v-if="index" />{{ part }}</template></RouterLink></FactTile>
            <FactTile :icon="Server" label="Node">
              <span class="flex flex-wrap items-center gap-1.5">
                <span v-if="local">This computer</span>
                <template v-else>
                  <NodeLabel v-for="id in nodes" :key="id" :node-id="id" class="*:text-[15px] max-sm:[&_.truncate]:whitespace-normal" data-placement-node />
                  <span v-if="!nodes.length" class="font-normal text-muted-foreground">Not placed yet</span>
                  <Badge v-if="plan" variant="outline" size="sm">{{ VERDICT_LABEL[plan.verdict] }}</Badge>
                </template>
              </span>
              <!-- The lists name the node that keeps the run; its steps may work on another. -->
              <span v-if="!local && snapshot.node_id && nodes.length && !nodes.includes(snapshot.node_id)" class="mt-0.5 block text-xs font-normal text-muted-foreground" data-managing-node>Managed by <NodeLabel :node-id="snapshot.node_id" class="[&>span]:text-xs" /></span>
            </FactTile>
            <FactTile v-if="snapshot.started_at || snapshot.created_at" :icon="CalendarDays" :label="snapshot.started_at ? 'Started' : 'Created'"><span :title="formatDateTime(snapshot.started_at || snapshot.created_at!)">{{ relativeTime(snapshot.started_at || snapshot.created_at!) }}</span></FactTile>
            <FactTile v-if="duration" :icon="Clock" :label="active ? 'Elapsed' : 'Duration'"><span class="tabular-nums">{{ duration }}</span></FactTile>
            <FactTile :icon="Waypoints" label="Provenance" class="max-sm:order-last max-sm:col-span-2">
              <RouterLink v-if="snapshot.provenance?.document_id" :to="{ name: 'dataset', params: { id: snapshot.provenance.document_id } }" class="text-primary hover:underline">Provenance dataset</RouterLink>
              <span v-else class="font-normal text-muted-foreground">{{ snapshot.local_only ? 'Kept on this computer' : active ? 'Pending' : 'No record yet' }}</span>
            </FactTile>
          </dl>
        </section>
        <Notice v-if="snapshot.local_only" tone="info" class="flex flex-wrap items-center gap-2">
          <span class="flex-1">Run and results stored locally only</span>
          <Button v-if="finished" variant="outline" size="sm" @click="forget('publish'); publishing = true">Publish results to group</Button>
        </Notice>

        <Tabs :model-value="view" @update:model-value="setView">
          <TabsList>
            <TabsTrigger value="graph" :icon="Waypoints">Graph</TabsTrigger>
            <TabsTrigger value="tasks" :icon="ListTodo">Tasks</TabsTrigger>
            <TabsTrigger value="timeline" :icon="ChartGantt">Timeline</TabsTrigger>
            <TabsTrigger value="outputs" :icon="FileOutput">Outputs</TabsTrigger>
            <TabsTrigger value="inputs" :icon="FileInput">Inputs</TabsTrigger>
          </TabsList>

          <TabsContent value="graph">
            <WorkflowDagCanvas v-if="run.graph.value" mode="run" :nodes="canvas.nodes" :edges="canvas.edges" :direction="canvas.direction" :editable="false" @room="(width: number) => (room = width)" @configure="openEnd" @open="openCard" @expand="expand" />
            <EmptyState v-else title="Graph unavailable" />
          </TabsContent>

          <TabsContent value="tasks">
            <ListShell
              :state="tasksState"
              :error="run.tasksError.value || 'Tasks unavailable'"
              :empty-title="run.taskStep.value || run.taskState.value ? 'No tasks match' : 'No tasks yet'"
              @retry="run.reloadTasks"
            >
              <template v-if="manyTasks" #filters>
                <Select v-if="stepOptions.length > 2 || run.taskStep.value" :model-value="run.taskStep.value" :options="stepOptions" label="Step" aria-label="Step" class="h-8 w-auto text-xs max-sm:w-full" @update:model-value="(value: string) => setQuery({ step: value || undefined })" />
                <FilterChips class="max-sm:hidden" :model-value="run.taskState.value" :options="stateOptions" aria-label="Task state" @update:model-value="pickState" />
                <!-- A phone has one chooser for the state, and the failed tasks one tap away. -->
                <span class="flex w-full gap-2 sm:hidden">
                  <Select :model-value="run.taskState.value" :options="statePicks" label="State" aria-label="Task state" class="h-8 min-w-0 flex-1 text-xs" @update:model-value="pickState" />
                  <Button v-if="failedOnly || taskCounts?.failed !== 0" variant="outline" size="sm" :aria-pressed="failedOnly" :class="failedOnly ? 'border-chosen-edge bg-chosen hover:bg-chosen' : ''" data-failed-tasks @click="pickState(failedOnly ? '' : 'failed')">Failed<span v-if="taskCounts" class="tabular-nums text-muted-foreground">{{ formatCount(taskCounts.failed) }}</span></Button>
                </span>
              </template>
              <div class="overflow-x-auto">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th class="pl-5">Task</th>
                      <th>State</th>
                      <th class="hidden md:table-cell">Node</th>
                      <th class="hidden text-right sm:table-cell">Started</th>
                      <th class="pl-8 max-sm:hidden" colspan="2">Duration</th>
                      <th class="num pr-5 sm:hidden">Duration</th>
                      <th class="pr-5 max-sm:hidden" title="Whether the result came from an earlier run">Reused</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="task in run.tasks.value" :key="task.task_id" class="cursor-pointer" @click="openTask(task.task_id)">
                      <td class="pl-5">
                        <button type="button" class="block text-left font-mono text-xs text-foreground [overflow-wrap:anywhere] hover:underline" @click.stop="openTask(task.task_id)">
                          {{ task.step }}<template v-if="task.index !== null && task.index !== undefined"> #{{ task.index + 1 }}</template>
                        </button>
                      </td>
                      <td class="whitespace-nowrap">
                        <StatusPill v-if="stateTone(task.state ?? '') === 'done'" :state="runStateLabel(task.state)" tone="done" />
                        <StatusPill v-else :state="runStateLabel(task.state)" />
                      </td>
                      <td class="hidden whitespace-nowrap text-muted-foreground md:table-cell"><NodeLabel v-if="task.node_id" :node-id="task.node_id" /></td>
                      <td class="hidden whitespace-nowrap text-right text-xs text-muted-foreground sm:table-cell">{{ startedText(task) }}</td>
                      <td class="w-2/5 pl-8 max-sm:hidden"><span class="block" aria-hidden="true" data-task-bar><span class="bar-cut block h-2" :class="taskBar(task)" :style="{ width: taskShare(task) }" /></span></td>
                      <td class="num whitespace-nowrap text-[13px] font-medium max-sm:pr-5">
                        {{ taskTime(task) }}
                        <!-- A phone draws the time below its number. -->
                        <span class="ml-auto mt-1 block w-[76px] pr-0.5 sm:hidden" aria-hidden="true"><span class="bar-cut ml-auto block h-1.5" :class="taskBar(task)" :style="{ width: taskShare(task) }" /></span>
                      </td>
                      <td class="whitespace-nowrap pr-5 text-xs text-muted-foreground max-sm:hidden">{{ cacheText(task) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <template v-if="run.tasks.value.length > 10 || run.taskPage.value > 1 || run.tasksHaveNext.value" #footer>
                <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span class="tabular-nums">{{ tasksRange }}</span>
                  <div class="flex flex-wrap items-center gap-3">
                    <label class="flex items-center gap-2 max-sm:hidden">
                      Rows per page
                      <Select :model-value="String(run.taskPageSize.value)" :options="SIZES" aria-label="Rows per page" class="h-8 w-20 text-xs text-foreground" @update:model-value="(value: string) => run.setTaskPageSize(Number(value))" />
                    </label>
                    <Pagination
                      :page="run.taskPage.value"
                      :has-next="run.tasksHaveNext.value"
                      :disabled="run.tasksLoading.value"
                      @update:page="(next: number) => (next > run.taskPage.value ? run.nextTasks() : run.previousTasks())"
                    />
                  </div>
                </div>
              </template>
            </ListShell>
          </TabsContent>

          <TabsContent value="timeline">
            <WorkflowTimePanel v-if="view === 'timeline'" :run-id="runId" :source="run.timeSource" :state="state" @open-task="openTask" />
          </TabsContent>

          <TabsContent value="outputs" class="space-y-5">
            <div v-if="resultRows.length" class="surface overflow-hidden" data-run-results>
              <table class="data-table">
                <thead><tr><th class="w-1/3 pl-5">Output</th><th class="pr-5">Value</th></tr></thead>
                <tbody>
                  <tr v-for="row in shownResults" :key="row.name">
                    <td class="pl-5 font-mono text-xs [overflow-wrap:anywhere]" :class="row.text.length > LONG_RESULT ? 'align-top' : ''"><template v-for="(part, index) in row.name.split(/(?<=_)/)" :key="index"><wbr v-if="index" />{{ part }}</template></td>
                    <td class="pr-5 font-mono text-xs">
                      <span class="[overflow-wrap:anywhere]" :class="openResults.has(row.name) ? 'block whitespace-pre-wrap' : row.text.length > LONG_RESULT ? 'line-clamp-3' : ''">{{ row.text }}</span>
                      <button v-if="row.text.length > LONG_RESULT" type="button" class="mt-1 font-sans text-xs font-medium text-primary hover:underline" :aria-expanded="openResults.has(row.name)" @click="toggleResult(row.name)">{{ openResults.has(row.name) ? 'Show less' : 'Show more' }}</button>
                    </td>
                  </tr>
                </tbody>
              </table>
              <ListPager v-if="resultsPaged" v-model:page="resultPage" v-model:page-size="resultSize" :total="resultTotal" />
            </div>
            <div v-if="outputs.length || !resultRows.length" class="surface overflow-hidden">
              <p v-if="snapshot.output && !outputFolder" class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-2 text-xs text-muted-foreground">
                Written to <span class="font-mono text-foreground">s3://{{ snapshot.output.bucket }}/{{ snapshot.output.prefix ?? '' }}</span>
                <NodeLabel v-if="snapshot.output.node_id" :node-id="snapshot.output.node_id" />
              </p>
              <div v-if="outputs.length" class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th class="pl-5">Output</th><th>Object</th><th class="num">Size</th><th class="pr-5">Node</th></tr></thead>
                  <tbody>
                    <tr v-for="file in pagedOutputs" :key="`${file.name}/${file.bucket}/${file.key}/${file.version_id ?? ''}`">
                      <td class="pl-5 font-mono text-xs">{{ file.name }}</td>
                      <td class="max-w-0 truncate font-mono text-xs" :title="file.bucket && file.key ? `s3://${file.bucket}/${file.key}` : undefined">{{ file.bucket && file.key ? `s3://${file.bucket}/${file.key}` : 'Unknown' }}</td>
                      <td class="num whitespace-nowrap text-xs">{{ bytesText(file.size) }}</td>
                      <td class="pr-5"><NodeLabel v-if="file.node_id" :node-id="file.node_id" /></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="px-5 py-4 text-sm text-muted-foreground">{{ active ? 'Outputs show here as steps finish.' : 'No outputs' }}</p>
              <ListPager v-if="outputs.length > 10" :page="outputPage" :page-size="outputSize" :total="outputs.length" @update:page="(next: number) => (outputPage = next)" @update:page-size="(size: number) => (outputSize = size)" />
            </div>
          </TabsContent>

          <TabsContent value="inputs">
            <div class="surface space-y-4 p-5">
              <dl v-if="valueRows.length" class="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
                <template v-for="row in valueRows" :key="row.name">
                  <dt class="font-mono text-xs text-muted-foreground">{{ row.name }}</dt>
                  <dd class="min-w-0 truncate font-mono text-xs" :title="row.text">{{ row.text }}</dd>
                </template>
              </dl>
              <p v-else class="text-sm text-muted-foreground">No values provided</p>
              <ul v-if="pinRows.length" class="divide-y divide-border-subtle rounded-md border border-border text-xs">
                <li v-for="(row, index) in shownPins" :key="index" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5" data-run-input>
                  <span class="shrink-0 font-mono text-muted-foreground">{{ row.name }}</span>
                  <span class="min-w-0 flex-1 truncate font-mono">s3://{{ row.pin.bucket }}/{{ row.pin.key }}</span>
                  <span v-if="row.pin.version_id" class="hash shrink-0 text-muted-foreground" :title="row.pin.version_id">version {{ row.pin.version_id.slice(0, 8) }}</span>
                  <NodeLabel v-if="row.pin.source_node_id" :node-id="row.pin.source_node_id" size="sm" />
                </li>
              </ul>
              <ListPager v-if="pinsPaged" v-model:page="pinPage" v-model:page-size="pinSize" :total="pinTotal" />
            </div>
          </TabsContent>
        </Tabs>
      </template>
    </div>

    <WorkflowTaskDialog
      :open="Boolean(openTaskId)"
      :task-id="openTaskId"
      :update="openTaskId ? run.taskUpdates.value.get(openTaskId) ?? null : null"
      :source="run.taskSource"
      @update:open="(open: boolean) => { if (!open) setQuery({ task: undefined }) }"
      @save="saveBlob"
    />
    <RunComparePicker v-if="snapshot && !local" :open="comparing" :run="snapshot" :node="node" @update:open="(open: boolean) => (comparing = open)" />
    <ConfirmDialog
      :open="cancelOpen"
      title="Cancel run"
      description="You can resume this run later."
      confirm-label="Cancel run"
      :busy="run.acting.value === 'cancel'"
      :error="failureOf('cancel')"
      @update:open="(open: boolean) => (cancelOpen = open)"
      @confirm="confirmCancel"
    />
    <ConfirmDialog
      :open="deleting"
      title="Delete run"
      description="Deletes the run record and logs. Bucket outputs remain."
      confirm-label="Delete"
      :busy="run.acting.value === 'delete'"
      :error="failureOf('delete')"
      @update:open="(open: boolean) => (deleting = open)"
      @confirm="confirmDelete"
    />
    <DetailDialog :open="publishing" fit content-class="max-w-2xl" @update:open="(open: boolean) => (publishing = open)">
      <template #header>
        <DialogTitle :icon="Upload">Publish results to group</DialogTitle>
        <DialogDescription>Copies the outputs into a realm bucket and writes the run crate there.</DialogDescription>
      </template>
      <div class="space-y-3">
        <div v-if="publishTarget" class="flex flex-wrap items-center gap-2 text-xs">
          <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ publishTarget.bucket }}</span>
          <NodeLabel :node-id="publishTarget.nodeId" size="sm" />
          <Button variant="ghost" size="sm" @click="publishTarget = null">Choose another bucket</Button>
        </div>
        <BucketChooser v-else :group-id="snapshot?.group_id" @choose="(chosen) => (publishTarget = { bucket: chosen.bucket, nodeId: chosen.nodeId })" />
        <label class="grid gap-1 text-sm">
          <span class="text-muted-foreground">Prefix</span>
          <Input v-model="publishPrefix" class="h-8 font-mono text-xs" />
        </label>
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <Notice v-if="failureOf('publish') && run.acting.value === ''" tone="error" class="mr-auto">{{ failureOf('publish') }}</Notice>
          <Button variant="outline" @click="publishing = false">Cancel</Button>
          <Button :disabled="!publishTarget || run.acting.value === 'publish'" @click="publish">Publish</Button>
        </div>
      </template>
    </DetailDialog>
  </div>
</template>
