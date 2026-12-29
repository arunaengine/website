<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Notice from '@/components/ui/Notice.vue'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import FilterMenu from '@/components/compute/FilterMenu.vue'
import FilterFold from '@/components/ui/FilterFold.vue'
import KindTile from '@/components/compute/KindTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ShareBar from '@/components/ui/ShareBar.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { stateTone } from '@/lib/stateBadge'
import ListShell from '@/components/ui/ListShell.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Spinner from '@/components/ui/Spinner.vue'
import TaskDetailPanel from '@/components/compute/TaskDetailPanel.vue'
import NewRunMenu from '@/components/compute/NewRunMenu.vue'
import { useTes, isTesUnsupported, type ListTasksParams } from '@/composables/useTes'
import { useAruna } from '@/composables/useAruna'
import { useAuth } from '@/composables/useAuth'
import { useNow } from '@/composables/useNow'
import { useRefresh } from '@/composables/useRefresh'
import { useFirstPaint } from '@/composables/useFirstPaint'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { errorMessage, formatBytes, formatDateTime, formatDuration, relativeTime, spaced, truncateMiddle } from '@/lib/utils'
import { follow, onWake } from '@/lib/poll'
import { sessionRuntime } from '@/lib/notebook/submit'
import { sessionRuntimeById } from '@/lib/notebook/runtimes'
import { isDesktop } from '@/lib/desktop'
import { nodeClientReady } from '@/composables/aruna/state'
import { listWorkflowRuns, type WorkflowRun } from '@/lib/api/workflows'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { useHostedStarts, type HeldStart } from '@/components/compute/starts/started'
import { useStartNames } from '@/components/compute/starts/names'
import { useStartAccess } from '@/components/compute/starts/access'
import { activeGroupId } from '@/composables/useGroupSelection'
import { featureEnabled } from '@/lib/config'
import { progressText, startGroup, stepCount, stepParts } from '@/lib/automations/listing'
import { againLead } from '@/lib/automations/starting'
import { runEnded, runRejected, runState } from '@/lib/automations/states'
import { startedText } from '@/lib/automations/words'
import { isActiveRun, runStateLabel } from '@/lib/workflows/runState'
import { appletBuild, buildTitle, BUILD_KIND } from '@/lib/applets/builds'
import { againRun } from '@/components/workbench/monitor'
import { STATE_WORDS } from '@/lib/terms'
import {
  TES_GROUP_TAG,
  isActiveTesState,
  isLocalRun,
  isTerminalTesState,
  runListed,
  TES_STATE_META,
  type TesServiceInfo,
  type TesState,
  type TesTask,
} from '@/lib/tes'
import { Activity, ChevronRight, CircleCheck, Gauge, GitBranch, Laptop, NotebookPen, RotateCcw, Server, Timer, Workflow, FileJson2, Wrench } from '@lucide/vue'

// Run list section of the unified Compute view. ComputeView gates the feature
// flag and sign-in, but the panel tracks the session itself so a late or lost
// login never strands the list in its pre-fetch state.
const router = useRouter()
const route = useRoute()
const { getTesServiceInfo, listTasks } = useTes()
const { currentUser, myGroups, metadataAtPath, getRun } = useAruna()
const { authPending } = useAuth()

// Deep-linkable run drawer driven by the :taskId route param (the back button
// closes it, DataManagerView's bucket-param precedent).
// With `inPlace` the open run is the ?run= query of the current page, as JobsPanel keeps ?job=.
const openTaskId = computed(() => {
  if (props.inPlace) return typeof route.query.run === 'string' ? route.query.run : ''
  return route.name === 'task' && route.params.taskId ? String(route.params.taskId) : ''
})
function taskLink(id: string): RouteLocationRaw {
  return props.inPlace ? { query: { ...route.query, run: id }, hash: route.hash } : { name: 'task', params: { taskId: id } }
}
function closeTask() {
  void router.push(props.inPlace ? { query: { ...route.query, run: undefined }, hash: route.hash } : { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' })
}
function openTask(id: string) {
  void router.push(taskLink(id))
}
function rerun(id: string) {
  void router.push({ name: 'compute-new', query: { rerun: id } })
}
// The record is looked up only when asked for, as the run details find it.
const recordError = ref<string | null>(null)
async function openRecord(id: string) {
  recordError.value = null
  try {
    const record = (await metadataAtPath(`runs/${id}`))?.document_id ?? (await getRun(id)).run_crate
    if (record) void router.push({ name: 'dataset', params: { id: record } })
    else recordError.value = 'This run has no run record yet.'
  } catch {
    recordError.value = 'The run record could not be found.'
  }
}

// ── Service banner ───────────────────────────────────────────────────────────
const serviceInfo = ref<TesServiceInfo | null>(null)
const serviceState = ref<'idle' | 'loading' | 'ready' | 'unsupported' | 'error'>('idle')
const serviceError = ref<string | null>(null)

// Guards the service-info and init sequence the way `listRequestId` guards the
// list: a sign-out or an account swap mid-flight must not land on the session
// that replaced it.
let initRequestId = 0

/** Returns the request id it ran under, so a caller can drop a stale sequence. */
async function loadServiceInfo(): Promise<number> {
  const requestId = ++initRequestId
  if (!props.tes) {
    serviceState.value = 'ready'
    return requestId
  }
  serviceState.value = 'loading'
  serviceError.value = null
  try {
    const info = await getTesServiceInfo()
    if (requestId !== initRequestId) return requestId
    serviceInfo.value = info
    serviceState.value = 'ready'
  } catch (err) {
    if (requestId !== initRequestId) return requestId
    if (isTesUnsupported(err)) {
      serviceState.value = 'unsupported'
    } else {
      serviceState.value = 'error'
      serviceError.value = errorMessage(err)
    }
  }
  return requestId
}

// ── State filter ─────────────────────────────────────────────────────────────
// Chips cover only states the facade actually emits (aruna api tes.rs):
// PAUSED and PREEMPTED never occur; UNKNOWN (indeterminate) stays apart from failed.
// Starts of workflows add the states waiting, attention and skipped (lib/automations/listing.ts).
type StateFilterGroup = 'active' | 'done' | 'failed' | 'rejected' | 'canceled' | 'waiting' | 'attention' | 'skipped' | 'unknown'
const GROUP_STATES: Record<StateFilterGroup, TesState[]> = {
  active: ['QUEUED', 'INITIALIZING', 'RUNNING', 'CANCELING'],
  done: ['COMPLETE'],
  failed: ['EXECUTOR_ERROR', 'SYSTEM_ERROR'],
  rejected: [],
  canceled: ['CANCELED'],
  waiting: [],
  attention: [],
  skipped: [],
  unknown: ['UNKNOWN'],
}
const GROUP_LABELS: Record<StateFilterGroup, string> = {
  active: 'In progress',
  done: STATE_WORDS.completed,
  failed: STATE_WORDS.failed,
  rejected: 'Rejected',
  canceled: STATE_WORDS.cancelled,
  waiting: 'Waiting for approval',
  attention: 'Needs attention',
  skipped: 'Skipped',
  unknown: STATE_WORDS.unknown,
}
// The filters live in the address, under keys the other sections of the Monitor do not use.
const FILTER_KEYS = { kinds: 'run-kind', states: 'run-state', workflows: 'workflow' } as const
const listed = (key: string) => (typeof route.query[key] === 'string' && route.query[key] ? (route.query[key] as string).split(',') : [])
const stateGroups = ref<string[]>(listed(FILTER_KEYS.states))

// A notebook session is a kernel behind a notebook, a workflow run comes from the workflow
// runs list; every other run is a tool run.
type RunKind = 'tool' | 'workflow' | 'notebook'
const KIND_META: Record<RunKind, { label: string; word: string; icon: typeof Workflow }> = {
  tool: { label: 'Tool run', word: 'Tool', icon: Wrench },
  workflow: { label: 'Workflow run', word: 'Workflow', icon: GitBranch },
  notebook: { label: 'Notebook session', word: 'Notebook', icon: NotebookPen },
}
const KIND_FILTER_LABEL: Record<RunKind, string> = { tool: 'Tool runs', workflow: 'Workflows', notebook: 'Notebook sessions' }
const kindOf = (task: TesTask): RunKind => (sessionRuntime(task.tags) !== null ? 'notebook' : 'tool')
const kinds = ref<string[]>(listed(FILTER_KEYS.kinds))

const tasks = ref<TesTask[]>([])
const now = useNow(60_000)
// `sessions` false leaves notebook sessions out, for a page that lists them apart; `groupId` keeps one group.
const ownTasks = computed(() => tasks.value.filter((task) => (props.sessions || kindOf(task) !== 'notebook')
  && (!props.groupId || task.tags?.[TES_GROUP_TAG] === props.groupId)))
// Finished runs older than the list window drop out; a link still opens them.
const shownTasks = computed(() => ownTasks.value.filter((task) => runListed(task, now.value)))
const olderCount = computed(() => ownTasks.value.length - shownTasks.value.length)

// The desktop lists the runs of this computer and of the realm in one table.
const desktop = isDesktop()
type Place = 'all' | 'local' | 'realm'
const place = ref<Place>('all')
const inPlace = (task: TesTask, where: Place) => where === 'all' || isLocalRun(task.tags) === (where === 'local')
const placedTasks = computed(() => shownTasks.value.filter((task) => inPlace(task, place.value)))
const placeOptions = computed(() =>
  (['all', 'local', 'realm'] as const).map((where) => ({
    value: where,
    label: where === 'all' ? 'Everywhere' : where === 'local' ? 'This computer' : 'Realm',
    count: shownTasks.value.filter((task) => inPlace(task, where)).length + workflowRunsIn(where).length + startsIn(where).length,
  })),
)

function inGroup(task: TesTask, group: StateFilterGroup): boolean {
  return GROUP_STATES[group].includes(task.state ?? 'UNKNOWN')
}
const query = ref('')
const visibleTasks = computed(() => {
  const groups = stateGroups.value as StateFilterGroup[]
  const text = query.value.trim().toLowerCase()
  // A chosen workflow narrows the list to its runs; tool runs and sessions belong to none.
  if (workflowIds.value.length) return []
  return placedTasks.value.filter((task) =>
    (!groups.length || groups.some((group) => inGroup(task, group)))
    && (!kinds.value.length || kinds.value.includes(kindOf(task)))
    && (!text || [task.name, task.id, tool(task)].some((value) => value?.toLowerCase().includes(text))))
})
const stateOptions = computed(() => (Object.keys(GROUP_LABELS) as StateFilterGroup[]).map((group) => ({
  value: group,
  label: GROUP_LABELS[group],
  count: placedTasks.value.filter((task) => inGroup(task, group)).length
    + placedWorkflowRuns.value.filter((run) => WORKFLOW_GROUP_STATES[group].includes(run.state)).length
    + placedStarts.value.filter((run) => startIn(run, group)).length,
})))
const kindOptions = computed(() => (Object.keys(KIND_META) as RunKind[])
  .filter((kind) => (kind === 'workflow' ? listsWorkflows.value : props.tes) && (kind !== 'notebook' || props.sessions))
  .map((kind) => ({
    value: kind,
    label: KIND_FILTER_LABEL[kind],
    count: kind === 'workflow' ? placedWorkflowRuns.value.length + placedStarts.value.length : placedTasks.value.filter((task) => kindOf(task) === kind).length,
  })))

// ── Workflow runs ────────────────────────────────────────────────────────────
// Each node lists the workflow runs it holds; a row opens the run page on that node.
const WORKFLOW_GROUP_STATES: Record<StateFilterGroup, string[]> = {
  active: ['queued', 'planning', 'running', 'cancelling'],
  done: ['succeeded'],
  failed: ['failed'],
  rejected: [],
  canceled: ['cancelled'],
  waiting: [],
  attention: [],
  skipped: [],
  unknown: ['unknown'],
}
// A start an admin rejected is a state of its own, so "Failed" counts only what failed.
const startPart = (run: HeldStart): StateFilterGroup => (runRejected(run) ? 'rejected' : startGroup(run.state))
// A start that waits or needs attention has not ended, so it is in progress too, as the Monitor counts it.
const startIn = (run: HeldStart, group: StateFilterGroup) => startPart(run) === group || (group === 'active' && ['waiting', 'attention'].includes(startPart(run)))
interface FailedNode { id: string | null; name: string }
const workflowRuns = ref<Array<WorkflowRun & { holder: string | null }>>([])
const workflowFailed = ref<FailedNode[]>([])
const workflowTruncated = ref<string[]>([])
const workflowRunsIn = (where: Place) => workflowRuns.value.filter((run) => (where === 'all' || Boolean(run.local_only) === (where === 'local'))
  && !startIds.value.has((run as WorkflowRun & { firing_id?: string }).firing_id ?? ''))
const placedWorkflowRuns = computed(() => workflowRunsIn(place.value))
// `?workflow=` opens the list filtered, as the Workflows list and the run page of a start lead here.
const workflowIds = ref<string[]>(listed(FILTER_KEYS.workflows))
watch([kinds, stateGroups, workflowIds], ([kind, state, workflow]) => {
  const next = { [FILTER_KEYS.kinds]: kind.join(','), [FILTER_KEYS.states]: state.join(','), [FILTER_KEYS.workflows]: workflow.join(',') }
  if (Object.entries(next).every(([key, value]) => listed(key).join(',') === value)) return
  const query = { ...route.query }
  for (const [key, value] of Object.entries(next)) {
    if (value) query[key] = value
    else delete query[key]
  }
  void router.replace({ query, hash: route.hash })
})
watch(() => Object.values(FILTER_KEYS).map((key) => listed(key).join(',')).join('|'), () => {
  for (const [field, key] of [[kinds, FILTER_KEYS.kinds], [stateGroups, FILTER_KEYS.states], [workflowIds, FILTER_KEYS.workflows]] as const) {
    if (field.value.join(',') !== listed(key).join(',')) field.value = listed(key)
  }
})

// ── Starts of workflows ──────────────────────────────────────────────────────
// The starts of the active group's workflows, from every node that hosts them. A workflow run a start
// made is part of that start's row, so it is not listed twice.
// The props are declared further down, so a watch there turns them on.
const startsShown = ref(false)
const startGroupId = computed(() => (startsShown.value ? activeGroupId.value ?? '' : ''))
const starts = useHostedStarts(startGroupId)
const hostedFlows = useHostedWorkflows(startGroupId)
const startIds = computed(() => new Set(starts.items.value.map((run) => run.firing_id)))
const startsIn = (where: Place) => (where === 'local' ? [] : starts.items.value)
const placedStarts = computed(() => startsIn(place.value))
function startName(run: HeldStart): string {
  const found = hostedFlows.items.value.find((flow) => flow.automation_id === run.automation_id)
  if (found) return found.name
  return hostedFlows.loaded.value && !hostedFlows.failed.value.length ? 'Deleted workflow' : `Workflow ${truncateMiddle(run.automation_id, 10, 6)}`
}
const visibleStarts = computed(() => {
  const groups = stateGroups.value as StateFilterGroup[]
  const text = query.value.trim().toLowerCase()
  return placedStarts.value.filter((run) =>
    (!groups.length || groups.some((group) => startIn(run, group)))
    && (!kinds.value.length || kinds.value.includes('workflow'))
    && (!workflowIds.value.length || workflowIds.value.includes(run.automation_id))
    && (!text || [startName(run), run.firing_id, startText(run), run.reason ?? ''].some((value) => value.toLowerCase().includes(text))))
})
const startNow = new Date()
const { names: startNames, want: wantNames } = useStartNames()
watch(() => starts.items.value, (found) => void wantNames(found.map((run) => (run.trigger_event?.kind === 'manual' ? run.trigger_event.actor : null)), []))
watch(() => placedWorkflowRuns.value.map((run) => run.created_by ?? '').join(), () => void wantNames(placedWorkflowRuns.value.map((run) => run.created_by), []))
// A run does not say which schedule started it, so one of several is not named.
function startText(run: HeldStart): string {
  const schedules = hostedFlows.items.value.find((flow) => flow.automation_id === run.automation_id)?.spec.triggers.filter((trigger) => trigger.kind === 'schedule') ?? []
  return startedText(run, startNow, startNames, schedules.length === 1 ? schedules[0] : undefined)
}
function startDuration(run: HeldStart): string {
  if (run.state === 'skipped') return ''
  const begin = Date.parse(run.created_at)
  const end = run.finished_at ? Date.parse(run.finished_at) : now.value
  const label = Number.isFinite(begin) && Number.isFinite(end) && end >= begin ? formatDuration(end - begin) : ''
  return label && !run.finished_at ? `${label}` : label
}
// Run again of a start opens a launch page by the one rule of every page; a row leaves it out when it
// cannot go or is not known yet, such as a start made by an event, whose kept events the list does not read.
const startAccess = useStartAccess()
function againOf(run: HeldStart) {
  if (!props.workflows) return null
  const automation = hostedFlows.items.value.find((flow) => flow.automation_id === run.automation_id) ?? null
  if (!automation) return null
  const lead = againLead(run, automation, null, startAccess.access(run.group_id), startAccess.features(run.group_id, automation.host_node), '')
  return lead && lead.kind !== 'why' ? lead.to : null
}
function openStart(run: HeldStart) {
  void router.push({ name: 'workflow-start', params: { startId: run.firing_id }, query: { node: run.holder ?? localNodeId.value ?? undefined } })
}
const workflowOptions = computed(() => {
  const found = new Map<string, { value: string; label: string; count: number }>()
  for (const run of placedWorkflowRuns.value) {
    const entry = found.get(run.workflow_id) ?? { value: run.workflow_id, label: run.workflow_name || run.workflow_id, count: 0 }
    entry.count++
    found.set(run.workflow_id, entry)
  }
  // Workflows of different groups may share a name; the group tells them apart.
  const named = [...found.values()]
  const shared = new Set(named.filter((entry) => named.some((other) => other !== entry && other.label === entry.label)))
  for (const entry of shared) {
    const run = placedWorkflowRuns.value.find((item) => item.workflow_id === entry.value)
    entry.label = `${entry.label} (${groupNameById.value.get(run?.group_id ?? '') ?? 'another group'})`
  }
  for (const run of placedStarts.value) {
    const entry = found.get(run.automation_id) ?? { value: run.automation_id, label: startName(run), count: 0 }
    entry.count++
    found.set(run.automation_id, entry)
  }
  // A workflow asked for in the address stays a choice before its runs are read.
  for (const id of workflowIds.value) if (!found.has(id)) found.set(id, { value: id, label: hostedFlows.items.value.find((flow) => flow.automation_id === id)?.name ?? 'This workflow', count: 0 })
  return [...found.values()].sort((left, right) => left.label.localeCompare(right.label))
})
const visibleWorkflowRuns = computed(() => {
  const groups = stateGroups.value as StateFilterGroup[]
  const text = query.value.trim().toLowerCase()
  return placedWorkflowRuns.value.filter((run) =>
    (!groups.length || groups.some((group) => WORKFLOW_GROUP_STATES[group].includes(run.state)))
    && (!kinds.value.length || kinds.value.includes('workflow'))
    && (!workflowIds.value.length || workflowIds.value.includes(run.workflow_id))
    && (!text || [run.workflow_name, run.run_id, run.workflow_id].some((value) => value?.toLowerCase().includes(text))))
})

// Each node's own cursor of workflow runs; only a served cursor says that node holds more.
const flowCursors = new Map<string | null, string>()
async function fetchWorkflowRuns(more = false): Promise<{ runs: Array<WorkflowRun & { holder: string | null }>; failed: FailedNode[]; truncated: string[] } | null> {
  if (!listsWorkflows.value) return null
  const others = desktop ? [] : realmNodes.value.filter((node) => !node.isLocal && node.apiBase)
  const asked = [
    { id: null as string | null, nodeId: null as string | null, name: null as string | null },
    ...others.map((node) => ({ id: node.nodeId ?? node.apiBase ?? node.name, nodeId: node.nodeId, name: node.name ?? node.nodeId })),
  ]
  if (!more) flowCursors.clear()
  const answers = await Promise.all(asked.map(async (entry) => {
    const cursor = more ? flowCursors.get(entry.nodeId) : undefined
    if (more && !cursor) return { entry, runs: [], asked: false }
    try {
      const page = await listWorkflowRuns({ limit: 50, ...(cursor ? { cursor } : {}), ...(props.groupId ? { group_id: props.groupId } : {}) }, await nodeClientReady(entry.nodeId))
      if (page.next_cursor) flowCursors.set(entry.nodeId, page.next_cursor)
      else flowCursors.delete(entry.nodeId)
      return { entry, runs: page.items.map((run) => ({ ...run, holder: entry.nodeId ?? run.node_id ?? null })) }
    } catch {
      return { entry, runs: null }
    }
  }))
  const seen = new Set<string>()
  // A node that failed on the first page is not asked for the next one, so it still counts as failed.
  const priorFailed = new Set(workflowFailed.value.map((node) => node.id))
  const failed = answers
    .filter((answer) => !answer.runs || (answer.asked === false && priorFailed.has(answer.entry.id)))
    .map((answer) => ({ id: answer.entry.id, name: answer.entry.name ?? 'this node' }))
  const failedIds = new Set(failed.map((node) => node.id))
  // The connected node lists copies too; a copy opens there when the run's own node did not answer.
  const answered = (id: string | null | undefined) => asked.some((entry) => (entry.nodeId ?? localNodeId.value) === id && !failedIds.has(entry.id))
  return {
    runs: answers.flatMap((answer) => (answer.runs ?? []).map((run) => (answer.entry.nodeId || answered(run.node_id) ? run : { ...run, holder: null }))).filter((run) => !seen.has(run.run_id) && Boolean(seen.add(run.run_id))),
    failed,
    truncated: asked.filter((entry) => flowCursors.has(entry.nodeId)).map((entry) => entry.name ?? 'this node'),
  }
}

function openWorkflowRun(run: WorkflowRun & { holder: string | null }) {
  void router.push({
    name: 'workflow-run',
    params: { runId: run.run_id },
    query: { ...(run.holder ? { node: run.holder } : {}), ...(run.local_only ? { place: 'local' } : {}) },
  })
}
// Run again fills the launch page from the run; nothing starts from the list itself.
const mayRunAgain = (run: WorkflowRun) => againRun(run, null, Boolean(props.workflows)) !== null
function runAgain(run: WorkflowRun & { holder: string | null }) {
  void router.push({ name: 'workflow-launch', params: { workflowId: run.workflow_id }, query: { again: run.run_id, ...(run.holder ? { node: run.holder } : {}) } })
}
function workflowDuration(run: WorkflowRun): string {
  const start = run.started_at ? Date.parse(run.started_at) : NaN
  const end = run.finished_at ? Date.parse(run.finished_at) : isActiveRun(run.state) ? Date.now() : NaN
  const label = Number.isFinite(start) && Number.isFinite(end) && end >= start ? formatDuration(end - start) : ''
  return label && !run.finished_at ? `${label}` : label
}

// TES runs, workflow runs and starts of workflows in one list, newest first.
const rows = computed(() => [
  ...visibleTasks.value.map((task) => ({ key: `tes:${task.id || task.name}`, created: task.creation_time ?? '', tes: [task], workflow: [] as Array<WorkflowRun & { holder: string | null }>, start: [] as HeldStart[] })),
  ...visibleWorkflowRuns.value.map((run) => ({ key: `workflow:${run.run_id}`, created: run.created_at ?? '', tes: [] as TesTask[], workflow: [run], start: [] as HeldStart[] })),
  ...visibleStarts.value.map((run) => ({ key: `start:${run.firing_id}`, created: run.created_at, tes: [] as TesTask[], workflow: [] as Array<WorkflowRun & { holder: string | null }>, start: [run] })),
].sort((a, b) => b.created.localeCompare(a.created)))
const page = ref(1)
const pageSize = ref(10)
const pagedRows = computed(() => (rows.value.length > 10 ? rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : rows.value))
watch([query, kinds, stateGroups, workflowIds, place], () => (page.value = 1))
// A page that emptied after a refresh falls back to the last page that still has rows.
watch(() => rows.value.length, (count) => {
  const last = Math.max(1, Math.ceil(count / pageSize.value))
  if (page.value > last) page.value = last
})
function clearFilters() {
  query.value = ''
  kinds.value = []
  stateGroups.value = []
  workflowIds.value = []
}
// The build of an applet's draft is named for its applet.
const runTitle = (task: TesTask) => {
  const build = appletBuild(task)
  return build ? buildTitle(build) : task.name || 'Untitled run'
}
// What a row says under its name: how the run started. The tool, the version and the resources are in
// the tooltip and on the page of the run.
const originLine = (task: TesTask) => (kindOf(task) === 'tool' && !appletBuild(task) ? 'Manual' : kindLine(task))
const runOrigin = (run: WorkflowRun) => (run.created_by ? `By ${startNames.person?.(run.created_by) || truncateMiddle(run.created_by, 6, 4)}` : 'Manual')
const startOrigin = (run: HeldStart) => startText(run).replace(/^Started by /, 'By ')
function kindLine(task: TesTask): string {
  if (appletBuild(task)) return BUILD_KIND
  const runtime = sessionRuntime(task.tags)
  const detail = runtime !== null ? (sessionRuntimeById(runtime)?.label ?? runtime) : tool(task)
  return detail || KIND_META[kindOf(task)].label
}

// The API of the other node that owns the open run; the serving node's own runs need none.
const openTaskApi = computed(() => {
  const owner = remoteNode.value.get(openTaskId.value)
  return (owner && realmNodes.value.find((node) => node.nodeId === owner)?.apiBase) || undefined
})

function onDeleted() {
  const id = openTaskId.value
  tasks.value = tasks.value.filter((task) => task.id !== id)
  closeTask()
}

// ── Task list ────────────────────────────────────────────────────────────────
const listState = ref<'idle' | 'loading' | 'ready' | 'error' | 'unsupported' | 'signed-out'>('idle')
const listError = ref<string | null>(null)
const nextPageToken = ref<string | undefined>(undefined)
const pagesLoaded = ref(0)
const refreshing = ref(false)
const lastPollError = ref<string | null>(null)
// Each node lists only the runs it owns, so the first page also reads the other nodes.
// Only places of the realm are asked; a device is its owner's computer.
const { targets: realmNodes, localNodeId, displayName } = useRealmNodes()
const otherNodes = ref<{ failed: FailedNode[]; truncated: string[] }>({ failed: [], truncated: [] })
// Each other node's own page token, by its API address; Load more reads on from it.
const tesTokens = new Map<string, string>()
function otherNodeTasks(more = false) {
  const others = (desktop ? [] : realmNodes.value.filter((node) => !node.isLocal && node.apiBase))
    .filter((node) => !more || tesTokens.has(node.apiBase!))
  return Promise.all(others.map((node) =>
    newestTasks(more ? tesTokens.get(node.apiBase!) : undefined, node.apiBase!)
      .then((page) => ({ node, page }), () => ({ node, page: null }))))
}
const WORKING_STATES: readonly TesState[] = ['QUEUED', 'INITIALIZING', 'RUNNING', 'PAUSED', 'CANCELING']
// A first page that holds more also reads every working run by its state, so a working run behind
// any count of newer finished ones is listed at once; later pages are never asked for them again.
async function newestTasks(pageToken: string | undefined, baseUrl?: string) {
  const read = (params: ListTasksParams) => (baseUrl ? listTasks(params, baseUrl) : listTasks(params))
  const page = await read({ view: 'BASIC', page_size: 50, page_token: pageToken, ...groupTag() })
  if (pageToken || !page.next_page_token) return page
  const working = await Promise.all(WORKING_STATES.map(async (state) => {
    const found: TesTask[] = []
    let token: string | undefined
    do {
      const next = await read({ view: 'BASIC', page_size: 50, state, page_token: token, ...groupTag() })
      found.push(...next.tasks)
      token = next.next_page_token && next.next_page_token !== token ? next.next_page_token : undefined
    } while (token)
    return found
  }))
  return { ...page, tasks: [...page.tasks, ...working.flat()] }
}
// The node each run from another node came from; the serving node's own runs are not in it.
const remoteNode = ref(new Map<string, string>())
function nodeOf(task: TesTask): string | null {
  return (task.id && remoteNode.value.get(task.id)) || localNodeId.value
}
// With `groupId` each node lists only the runs of that group.
const groupTag = () => (props.groupId ? { tag_key: TES_GROUP_TAG, tag_value: props.groupId } : {})
// Stale responses are dropped via a request id (ObjectBrowserPanel pattern).
let listRequestId = 0

const groupNameById = computed(() => new Map(myGroups.value.map((g) => [g.id, g.name] as const)))

function taskGroup(task: TesTask): { id: string; text: string; mono: boolean } | null {
  const id = task?.tags?.[TES_GROUP_TAG]
  if (!id) return null
  const name = groupNameById.value.get(id)
  return name ? { id, text: name, mono: false } : { id, text: truncateMiddle(id), mono: true }
}

// The tool is the image name without its registry, path and tag.
function tool(task: TesTask): string {
  return task.executors?.[0]?.image?.split('/').pop()?.split(/[:@]/)[0] ?? ''
}
const stateLabel = (task: TesTask) => TES_STATE_META[task.state ?? 'UNKNOWN'].label

// The facade always emits a `resources` object (`preemptible` is filled in even
// when the submitter asked for nothing), so an empty summary means no ceilings
// were requested, not that the field is missing.
function taskResources(task: TesTask): string {
  const r = task.resources
  if (!r) return ''
  const parts: string[] = []
  if (r.cpu_cores != null) parts.push(`${r.cpu_cores}\u00a0CPU`)
  if (r.ram_gb != null) parts.push(formatBytes(r.ram_gb * 1e9))
  if (r.disk_gb != null) parts.push(`${formatBytes(r.disk_gb * 1e9)} disk`)
  return spaced(parts)
}

function resourcesHint(task: TesTask): string | undefined {
  if (taskResources(task)) return undefined
  return 'No resource limits requested, the node decides what to apply.'
}

// Latest attempt, matching TaskDetailPanel; the facade currently emits one log.
function taskLog(task: TesTask) {
  const logs = task.logs
  return logs?.length ? logs[logs.length - 1] : undefined
}

function runMs(task: TesTask): number | null {
  const log = taskLog(task)
  if (!log?.start_time) return null
  const start = Date.parse(log.start_time)
  const end = log.end_time ? Date.parse(log.end_time) : isActiveTesState(task.state) ? Date.now() : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null
}

function taskDuration(task: TesTask): string {
  const ms = runMs(task)
  const label = ms === null ? '' : formatDuration(ms)
  if (!label) return ''
  return taskLog(task)?.end_time ? label : `${label}`
}

// Figures over the loaded runs only; older pages and nodes that did not answer are not in them.
const stats = computed(() => {
  const list = shownTasks.value
  const flows = placedWorkflowRuns.value
  const flowMs = (run: WorkflowRun): number | null => {
    const start = run.started_at ? Date.parse(run.started_at) : NaN
    const end = run.finished_at ? Date.parse(run.finished_at) : isActiveRun(run.state) ? now.value : NaN
    return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null
  }
  const times = [...list.map(runMs), ...flows.map(flowMs)].filter((ms): ms is number => ms !== null)
  const started = list.filter((task) => taskLog(task)?.start_time || !NOT_STARTED.includes(task.state)).length
    + flows.filter((run) => Boolean(run.created_at) && run.state !== 'queued' && run.state !== 'planning').length
  // A started run without timing makes the sum a lower bound; none timed leaves it unknown.
  const sum = formatDuration(times.reduce((total, ms) => total + ms, 0)) || '0s'
  const nodes = [...new Set([
    ...list.map(nodeOf),
    ...flows.map((run) => run.holder ?? run.node_id ?? localNodeId.value),
  ].filter((id): id is string => Boolean(id)))]
  // A start counts as a run; a skipped one never ran, so it is no run here.
  const begun = placedStarts.value.filter((run) => run.state !== 'skipped')
  return {
    total: list.length + flows.length + begun.length,
    completed: list.filter((task) => task.state === 'COMPLETE').length + flows.filter((run) => run.state === 'succeeded').length + begun.filter((run) => run.state === 'succeeded').length,
    active: list.filter((task) => isActiveTesState(task.state)).length + flows.filter((run) => isActiveRun(run.state)).length + begun.filter((run) => !runEnded(run.state)).length,
    waiting: list.filter((task) => task.state === 'QUEUED' || task.state === 'INITIALIZING').length + flows.filter((run) => run.state === 'queued' || run.state === 'planning').length,
    time: !started ? '0s' : !times.length ? 'Unknown' : times.length < started ? `at least ${sum}` : sum,
    started: started + begun.length,
    nodes,
    local: list.filter((task) => isLocalRun(task.tags)).length + flows.filter((run) => Boolean(run.local_only)).length,
  }
})
// The figures of every listed run, null until each list answered; `missing` names the nodes that did not.
interface RunTally { total: number; active: number; failed: number; completed: number; canceled: number; waiting: number; attention: number; other: Array<{ label: string; count: number }>; missing: string[]; partial: boolean }
const tally = computed<RunTally | null>(() => {
  if (listState.value !== 'ready' || (listsWorkflows.value && !starts.loaded.value && !starts.failed.value.length)) return null
  const list = placedTasks.value
  const flows = placedWorkflowRuns.value
  const begun = placedStarts.value
  const count = (group: StateFilterGroup) => list.filter((task) => inGroup(task, group)).length
    + flows.filter((run) => WORKFLOW_GROUP_STATES[group].includes(run.state)).length
    + begun.filter((run) => startPart(run) === group).length
  // A run that is neither in progress nor failed, completed or canceled is counted by its own state;
  // a run whose state is not known is not counted as in progress.
  const working = (task: TesTask) => isActiveTesState(task.state) && task.state !== undefined && task.state !== 'UNKNOWN'
  const going = (state: string) => !runEnded(state) && startGroup(state) !== 'unknown'
  const ended: StateFilterGroup[] = ['failed', 'done', 'canceled']
  const other = new Map<string, number>()
  const add = (label: string) => other.set(label, (other.get(label) ?? 0) + 1)
  for (const task of list) if (!working(task) && !ended.some((group) => inGroup(task, group))) add(stateLabel(task))
  for (const run of flows) if (!isActiveRun(run.state) && !ended.some((group) => WORKFLOW_GROUP_STATES[group].includes(run.state))) add(GROUP_LABELS.unknown)
  for (const run of begun) if (!going(run.state) && !ended.includes(startPart(run))) add(GROUP_LABELS[startPart(run)])
  return {
    total: list.length + flows.length + begun.length,
    active: list.filter(working).length + flows.filter((run) => isActiveRun(run.state)).length + begun.filter((run) => going(run.state)).length,
    failed: count('failed'),
    completed: count('done'),
    canceled: count('canceled'),
    waiting: count('waiting'),
    attention: count('attention'),
    other: [...other].map(([label, value]) => ({ label, count: value })),
    missing: [...new Set([...otherNodes.value.failed.map((node) => node.name), ...workflowFailed.value.map((node) => node.name), ...starts.failed.value.map((node) => node.name)])],
    partial: Boolean(otherNodes.value.truncated.length || workflowTruncated.value.length || starts.truncated.value.length || moreListed.value),
  }
})
// A node that did not answer leaves the whole number of runs unknown.
const unanswered = computed(() => Boolean(otherNodes.value.failed.length || workflowFailed.value.length || starts.failed.value.length))
const statsNote = computed(() =>
  otherNodes.value.failed.length || workflowFailed.value.length || workflowTruncated.value.length || starts.failed.value.length || starts.truncated.value.length || moreListed.value || olderHidden.value
    ? 'Counts the loaded runs only.'
    : undefined)

// A task the node has not started yet has no start time by design; one that is
// already past that point and still reports none cannot be timed here.
const NOT_STARTED: readonly (TesState | undefined)[] = [undefined, 'UNKNOWN', 'QUEUED', 'INITIALIZING']
function durationHint(task: TesTask): string | undefined {
  if (taskLog(task)?.start_time) return undefined
  return NOT_STARTED.includes(task.state) ? 'Not started yet.' : 'This node reported no start time for the run.'
}

// No session: drop any in-flight response and land on a terminal state, never
// on the pre-fetch skeleton. A session that is still resolving keeps loading.
function clearNoUser() {
  listRequestId++
  initRequestId++
  tasks.value = []
  workflowRuns.value = []
  workflowFailed.value = []
  workflowTruncated.value = []
  nextPageToken.value = undefined
  pagesLoaded.value = 0
  otherNodes.value = { failed: [], truncated: [] }
  remoteNode.value = new Map()
  tesTokens.clear()
  flowCursors.clear()
  listError.value = null
  lastPollError.value = null
  listState.value = authPending.value ? 'loading' : 'signed-out'
}

async function fetchList({ more = false, silent = false } = {}) {
  if (!currentUser.value) {
    clearNoUser()
    return
  }
  const requestId = ++listRequestId
  if (!silent) refreshing.value = true
  if (!more && !silent && !tasks.value.length) listState.value = 'loading'
  try {
    // Load more reads on every source that still holds more, each from its own place.
    const [res, others, flows] = await Promise.all([
      props.tes && (!more || nextPageToken.value)
        ? newestTasks(more ? nextPageToken.value : undefined)
        : Promise.resolve({ tasks: [] as TesTask[], next_page_token: undefined }),
      props.tes ? otherNodeTasks(more) : null,
      fetchWorkflowRuns(more),
      more ? starts.more() : null,
    ])
    if (requestId !== listRequestId) return
    if (!more) void starts.reload()
    if (flows) {
      const seen = new Set<string>()
      workflowRuns.value = [...(more ? workflowRuns.value : []), ...flows.runs].filter((run) => !seen.has(run.run_id) && Boolean(seen.add(run.run_id)))
      workflowFailed.value = flows.failed
      workflowTruncated.value = flows.truncated
    }
    if (others) {
      if (!more) tesTokens.clear()
      for (const entry of others) {
        if (!entry.page) continue
        if (entry.page.next_page_token) tesTokens.set(entry.node.apiBase!, entry.page.next_page_token)
        else tesTokens.delete(entry.node.apiBase!)
      }
      const nodes = desktop ? [] : realmNodes.value.filter((node) => !node.isLocal && node.apiBase)
      const keyOf = (node: { nodeId?: string; apiBase?: string | null; name?: string }) => node.nodeId ?? node.apiBase ?? node.name ?? ''
      const asked = new Set(others.map((entry) => keyOf(entry.node)))
      otherNodes.value = {
        failed: [
          ...(more ? otherNodes.value.failed.filter((entry) => !asked.has(entry.id ?? '')) : []),
          ...others.filter((entry) => !entry.page).map((entry) => ({ id: keyOf(entry.node), name: entry.node.name ?? entry.node.nodeId })),
        ],
        truncated: nodes.filter((node) => tesTokens.has(node.apiBase!)).map((node) => node.name ?? node.nodeId),
      }
      const before = more ? tasks.value : []
      const owners = new Map<string, string>(more ? remoteNode.value : [])
      const local = new Set([...before.filter((task) => !owners.has(task.id ?? '')), ...res.tasks].map((task) => task.id))
      for (const entry of others) {
        for (const task of entry.page?.tasks ?? []) {
          if (task.id && !local.has(task.id) && !owners.has(task.id)) owners.set(task.id, entry.node.nodeId)
        }
      }
      remoteNode.value = owners
      const seen = new Set<string>()
      tasks.value = [...before, ...res.tasks, ...others.flatMap((entry) => entry.page?.tasks ?? [])]
        .filter((task) => !seen.has(task.id ?? '') && Boolean(seen.add(task.id ?? '')))
        .sort((a, b) => (b.creation_time ?? '').localeCompare(a.creation_time ?? ''))
    } else {
      tasks.value = [...tasks.value, ...res.tasks]
    }
    nextPageToken.value = res.next_page_token
    pagesLoaded.value = more ? pagesLoaded.value + 1 : 1
    listState.value = 'ready'
    lastPollError.value = null
  } catch (err) {
    if (requestId !== listRequestId) return
    if (silent) {
      lastPollError.value = errorMessage(err)
    } else if (isTesUnsupported(err)) {
      listState.value = 'unsupported'
    } else {
      listState.value = 'error'
      listError.value = errorMessage(err)
    }
  } finally {
    // Only non-silent calls ever set `refreshing`, so clear it unconditionally
    // for them; a silent poll that superseded this request id must not leave
    // the spinner stuck on (a later poll never touches `refreshing`).
    if (!silent) refreshing.value = false
  }
}

function reload() {
  void fetchList()
}

const { busy: reloadBusy, refresh: onReload } = useRefresh(reload)
// The page header's refresh reads the runs again.
// `groupId` narrows the list to one group, `overview` false leaves out the cells and the heading
// for a page that draws its own, and `tally` hands the figures of the whole list up to it.
const props = withDefaults(defineProps<{
  refreshRevision?: number
  tes?: boolean
  workflows?: boolean
  inPlace?: boolean
  groupId?: string
  sessions?: boolean
  overview?: boolean
}>(), { tes: true, groupId: '', sessions: true, overview: true })
const emit = defineEmits<{ (e: 'tally', value: RunTally | null): void }>()
// Workflow runs and starts are listed while the portal has workflows at all: `workflows` false (off
// for the group, or hidden by the person) takes away Run again, never the runs that exist.
const listsWorkflows = computed(() => featureEnabled('workflows'))
watch(listsWorkflows, (shown) => (startsShown.value = shown), { immediate: true })
watch(() => props.refreshRevision, () => void onReload())
watch(() => props.groupId, () => {
  tasks.value = []
  workflowRuns.value = []
  void fetchList()
})
// The other servers of the realm may be known only after the first list.
watch(() => realmNodes.value.map((node) => node.nodeId).join(), () => void fetchList())
const spinning = computed(() => reloadBusy.value || refreshing.value)

// No listed run brings the run-mode chooser back.
const listEmpty = computed(() => !shownTasks.value.length && !workflowRuns.value.length && !starts.items.value.length)
const moreListed = computed(() => Boolean(nextPageToken.value))
const olderHidden = computed(() => olderCount.value > 0)
// Another node, the workflow runs or the starts may hold more while this node's list ended.
const anyMore = computed(() => moreListed.value || otherNodes.value.truncated.length > 0 || workflowTruncated.value.length > 0 || starts.truncated.value.length > 0)
watch(tally, (value) => emit('tally', value), { immediate: true })
const shellState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  switch (listState.value) {
    case 'idle':
    case 'loading':
      return 'loading'
    case 'error':
      return 'error'
    case 'unsupported':
    case 'signed-out':
      return 'empty'
    default:
      return listEmpty.value && !anyMore.value ? 'empty' : 'ready'
  }
})
// The service banner and the list paint together, once both have answered.
const painted = useFirstPaint(() =>
  serviceState.value !== 'idle' && serviceState.value !== 'loading'
  && listState.value !== 'idle' && listState.value !== 'loading')

const emptyTitle = computed(() => {
  if (listState.value === 'unsupported') return 'Runs cannot be listed until this node accepts them.'
  if (listState.value === 'signed-out') return 'Sign in to see the runs you started.'
  if (otherNodes.value.failed.length || workflowFailed.value.length || starts.failed.value.length) return 'No runs on the nodes that answered'
  return olderHidden.value ? 'No runs in the last 48 hours' : 'No runs yet'
})
const emptyDescription = computed(() => {
  if (listState.value !== 'ready' || otherNodes.value.failed.length || workflowFailed.value.length || starts.failed.value.length) return undefined
  return olderHidden.value
    ? 'Older finished runs excluded'
    : 'Start your first run from a script or a container image.'
})

async function init() {
  const requestId = await loadServiceInfo()
  // A sign-out or another account took over while the service info was in
  // flight: its state is the current one.
  if (requestId !== initRequestId) return
  // Skip the initial list fetch when service-info reports no TES backend, to
  // avoid a second failing request; the list area shows its own honest panel
  // and the Refresh button still allows a manual retry.
  if (serviceState.value === 'unsupported') {
    listState.value = 'unsupported'
    return
  }
  await fetchList()
}

// onMounted loads once, so authentication resolving (or dropping) afterwards
// has to drive the list: a new account reloads, a lost one clears immediately
// so the previous user's tasks cannot stay on screen.
watch([currentUser, authPending], ([user], [previous]) => {
  if (!user) clearNoUser()
  else if (user.id !== previous?.id) void init()
})

// Section-owned auto-refresh of page one (a multi-page view must not silently
// truncate): fast while a run works, slower otherwise, so deletions and runs
// from other browsers still arrive.
function pollIdle(): boolean {
  return !currentUser.value || refreshing.value || pagesLoaded.value !== 1
}
function pollDelay(): number {
  return tasks.value.some((t) => isActiveTesState(t.state)) || workflowRuns.value.some((run) => isActiveRun(run.state)) || starts.items.value.some((run) => !runEnded(run.state)) ? 10_000 : 30_000
}
async function pollList() {
  if (pollIdle()) return
  await fetchList({ silent: true })
}
let stopFollow: (() => void) | undefined
let stopWake: (() => void) | undefined
onMounted(() => {
  void init()
  stopFollow = follow(pollList, pollDelay)
  stopWake = onWake(() => void pollList())
})
onUnmounted(() => {
  stopFollow?.()
  stopWake?.()
})
</script>

<template>
  <div class="space-y-4">
    <ListSkeleton v-if="!painted" header :rows="5" label="Loading runs" />

    <Notice v-else-if="serviceState === 'unsupported'" tone="warning">
      This node does not accept runs. Configure a compute backend first.
    </Notice>
    <ErrorPanel v-else-if="serviceState === 'error'" :message="serviceError || 'Failed to load the run service info.'" @retry="loadServiceInfo" />

    <!-- Outside the list, so an empty list still shows what other nodes did not answer. -->
    <Notice v-if="otherNodes.failed.length" tone="error" class="flex items-center gap-2">
      <span class="flex-1">Runs on {{ otherNodes.failed.map((node) => node.name).join(', ') }} could not be read.</span>
      <Button variant="outline" size="sm" :disabled="spinning" @click="onReload">Retry</Button>
    </Notice>
    <Notice v-if="workflowFailed.length" tone="error" class="flex items-center gap-2">
      <span class="flex-1">Workflow runs on {{ workflowFailed.map((node) => node.name).join(', ') }} could not be read.</span>
      <Button variant="outline" size="sm" :disabled="spinning" @click="onReload">Retry</Button>
    </Notice>
    <Notice v-if="starts.failed.value.length" tone="error" class="flex items-center gap-2">
      <span class="flex-1">Starts of workflows on {{ starts.failed.value.map((node) => node.name).join(', ') }} could not be read.</span>
      <Button variant="outline" size="sm" :disabled="spinning" @click="onReload">Retry</Button>
    </Notice>
    <p v-if="starts.truncated.value.length" class="text-xs text-muted-foreground">More starts of workflows on {{ starts.truncated.value.map((node) => node.name).join(', ') }} are not listed yet.</p>
    <p v-if="otherNodes.truncated.length" class="text-xs text-muted-foreground">More runs of {{ otherNodes.truncated.join(', ') }} are not listed yet.</p>
    <p v-if="workflowTruncated.length" class="text-xs text-muted-foreground">More workflow runs of {{ workflowTruncated.join(', ') }} are not listed yet.</p>

    <section v-if="overview && painted && shellState === 'ready'">
    <SectionHeading title="Overview" :icon="Gauge" info="Finished tools and notebooks cover 48 hours. Workflow runs have no time limit." />
    <div class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <OverviewCell label="Runs" :icon="Workflow" :info="statsNote">
        <template #value>{{ stats.total }}</template>
        <span><b>{{ stats.completed }}/{{ stats.total }}</b> completed</span>
      </OverviewCell>
      <OverviewCell label="Active" :icon="Activity">
        <template #value>{{ stats.active }}</template>
        <span><b>{{ stats.waiting }}</b> waiting to start</span>
      </OverviewCell>
      <OverviewCell label="Compute time" :icon="Timer">
        <template #value>{{ stats.time }}</template>
        <span><b>{{ stats.started }}</b> {{ stats.started === 1 ? 'run' : 'runs' }} started</span>
      </OverviewCell>
      <OverviewCell v-if="desktop" label="On this computer" :icon="Laptop">
        <template #value>{{ stats.local }}</template>
        <span><b>{{ stats.total - stats.local }}</b> in the realm</span>
      </OverviewCell>
      <OverviewCell v-else label="Nodes with runs" :icon="Server">
        <template #value>{{ stats.nodes.length }}</template>
        <span v-for="id in stats.nodes.slice(0, 2)" :key="id" class="min-w-0">
          <Server /><RouterLink :to="{ name: 'node', params: { nodeId: id } }" class="truncate hover:text-foreground hover:underline">{{ displayName(id) }}</RouterLink>
        </span>
        <span v-if="stats.nodes.length > 2"><b>{{ stats.nodes.length - 2 }}</b> more</span>
      </OverviewCell>
    </div>
    </section>

    <!-- 'loading' also covers the pre-fetch gap while init() awaits service
         info and a session that has not resolved yet. -->
    <SectionHeading v-if="overview && painted && shellState === 'ready'" title="Runs" :icon="Workflow" class="!mb-0 pt-2" />
    <ListShell
      v-if="painted"
      :state="shellState"
      :error="listError || 'Failed to load the runs.'"
      :empty-title="emptyTitle"
      :empty-description="emptyDescription"
      :compact="listState !== 'ready'"
      @retry="reload"
    >
      <template #filters>
        <div class="flex flex-wrap items-center gap-3">
          <Input v-model="query" class="h-8 min-w-0 flex-1 text-xs sm:w-64 sm:flex-none" placeholder="Find a run" aria-label="Find a run" />
          <template v-if="desktop">
            <FilterChips v-model="place" :options="placeOptions" aria-label="Filter runs by place" />
            <span class="h-4 w-px bg-border" aria-hidden="true" />
          </template>
          <FilterFold :active="[kinds, workflowIds, stateGroups].filter((picked) => picked.length).length">
          <FilterMenu v-model="kinds" label="Kind" :options="kindOptions" />
          <FilterMenu v-if="workflowOptions.length" v-model="workflowIds" label="Workflow" :options="workflowOptions" />
          <FilterMenu v-model="stateGroups" label="State" :options="stateOptions" />
          </FilterFold>
        </div>
      </template>
      <template #tools>
        <span v-if="recordError" role="status" class="text-xs text-muted-foreground">{{ recordError }}</span>
        <span v-if="lastPollError" class="text-xs text-muted-foreground" :title="lastPollError">Refresh failed, retrying.</span>
      </template>

      <!-- The first-run empty state doubles as the run-mode chooser. -->
      <template #empty-actions>
        <div v-if="listState === 'ready'" class="space-y-4">
          <NewRunMenu size="sm" />
        </div>
      </template>

      <EmptyState
        v-if="!rows.length"
        compact
        class="rounded-none border-0 shadow-none"
        :title="query.trim() ? 'No run matches this name' : 'No matching runs'"
      >
        <Button variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
      </EmptyState>

      <div v-else class="overflow-x-auto">
        <table class="data-table data-table-tall">
          <thead class="max-sm:hidden">
            <tr>
              <th class="pl-5">Run</th>
              <th class="hidden sm:table-cell">State</th>
              <th v-if="desktop" class="hidden lg:table-cell">Runs on</th>
              <th v-else class="hidden lg:table-cell">Node</th>
              <th v-if="!groupId" class="hidden 2xl:table-cell">Group</th>
              <th class="hidden text-right sm:table-cell">Created</th>
              <th class="num hidden lg:table-cell">Duration</th>
              <th class="w-10 pr-4 sm:w-28 sm:pr-6"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in pagedRows" :key="row.key">
            <tr
              v-for="task in row.tes"
              :key="task.id || task.name"
              :class="task.id ? 'cursor-pointer' : ''"
              @click="task.id && openTask(task.id)"
            >
              <td class="w-full max-w-0 pl-5">
                <span class="flex items-center gap-3">
                  <KindTile :icon="KIND_META[kindOf(task)].icon" :label="KIND_META[kindOf(task)].label" />
                  <span class="min-w-0">
                    <RouterLink
                      v-if="task.id"
                      class="line-clamp-2 break-words font-medium text-foreground hover:underline"
                      :to="taskLink(task.id)"
                      @click.stop
                    >{{ runTitle(task) }}</RouterLink>
                    <span v-else class="line-clamp-2 break-words font-medium text-foreground">{{ runTitle(task) }}</span>
                    <span class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground" :title="spaced([kindLine(task), taskResources(task) || resourcesHint(task)])"><span class="sr-only">{{ KIND_META[kindOf(task)].word }}</span> <span v-if="originLine(task) !== KIND_META[kindOf(task)].label">{{ originLine(task) }}</span><span v-if="task.creation_time" class="sm:hidden"><span class="sr-only">Created </span>{{ relativeTime(task.creation_time) }}</span></span>
                    <span class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:hidden">
                      <StatusPill
                        v-if="task.state === 'COMPLETE'"
                        :state="stateLabel(task)"
                        tone="done"
                      />
                      <StatusPill v-else :state="stateLabel(task)" />
                    </span>
                  </span>
                </span>
              </td>
              <td class="hidden whitespace-nowrap sm:table-cell">
                <StatusPill
                  v-if="task.state === 'COMPLETE'"
                  :state="stateLabel(task)"
                  tone="done"
                />
                <StatusPill v-else :state="stateLabel(task)" />
              </td>
              <td v-if="desktop" class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">
                <span v-if="isLocalRun(task.tags)">This computer</span>
                <span v-else>Realm</span>
              </td>
              <td v-else class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">
                <RouterLink v-if="nodeOf(task)" :to="{ name: 'node', params: { nodeId: nodeOf(task)! } }" class="hover:underline" @click.stop>{{ displayName(nodeOf(task)) }}</RouterLink>
              </td>
              <td v-if="!groupId" class="hidden whitespace-nowrap text-[13px] text-muted-foreground 2xl:table-cell">
                <RouterLink v-if="taskGroup(task)" :to="{ name: 'group', params: { id: taskGroup(task)!.id } }" class="hover:underline" @click.stop>
                  <span :class="taskGroup(task)!.mono ? 'font-mono text-xs' : ''">{{ taskGroup(task)!.text }}</span>
                </RouterLink>
              </td>
              <td class="hidden whitespace-nowrap text-right text-xs text-muted-foreground sm:table-cell" :title="task.creation_time ? formatDateTime(task.creation_time) : undefined">
                {{ task.creation_time ? relativeTime(task.creation_time) : '-' }}
              </td>
              <td class="num hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell" :title="durationHint(task)">
                {{ taskDuration(task) || '-' }}
              </td>
              <td class="w-10 pr-4 sm:w-28 sm:pr-6">
                <span class="flex items-center justify-end gap-1">
                  <span v-if="task.id" class="hidden items-center gap-1 sm:inline-flex">
                    <IconButton v-if="isTerminalTesState(task.state)" label="Run again" @click.stop="rerun(task.id)"><RotateCcw class="h-4 w-4" /></IconButton>
                    <IconButton v-if="task.state === 'COMPLETE'" label="Open the run record" @click.stop="openRecord(task.id)"><FileJson2 class="h-4 w-4" /></IconButton>
                  </span>
                  <ChevronRight v-if="task.id" class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </td>
            </tr>
            <tr v-for="run in row.workflow" :key="run.run_id" class="cursor-pointer" data-workflow-run @click="openWorkflowRun(run)">
              <td class="w-full max-w-0 pl-5">
                <span class="flex items-center gap-3"><KindTile :icon="GitBranch" :label="KIND_META.workflow.label" /><span class="min-w-0">
                <button type="button" class="line-clamp-2 break-words text-left font-medium text-foreground hover:underline" @click.stop="openWorkflowRun(run)">{{ run.workflow_name || run.workflow_id }}</button>
                <span class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground" :title="`Version ${run.version}`"><span class="sr-only">Workflow</span> <span>{{ runOrigin(run) }}</span><span v-if="run.created_at" class="sm:hidden"><span class="sr-only">Created </span>{{ relativeTime(run.created_at) }}</span></span>
                <span class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:hidden">
                  <StatusPill v-if="stateTone(run.state) === 'done'" :state="runStateLabel(run.state)" tone="done" />
                  <StatusPill v-else :state="runStateLabel(run.state)" />
                </span>
                </span></span>
              </td>
              <td class="hidden whitespace-nowrap sm:table-cell">
                <StatusPill v-if="stateTone(run.state) === 'done'" :state="runStateLabel(run.state)" tone="done" />
                <StatusPill v-else :state="runStateLabel(run.state)" />
              </td>
              <td v-if="desktop" class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">{{ run.local_only ? 'This computer' : 'Realm' }}</td>
              <td v-else class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">{{ run.holder || run.node_id ? displayName(run.holder ?? run.node_id) : '' }}</td>
              <td v-if="!groupId" class="hidden whitespace-nowrap text-[13px] text-muted-foreground 2xl:table-cell">{{ groupNameById.get(run.group_id) ?? truncateMiddle(run.group_id) }}</td>
              <td class="hidden whitespace-nowrap text-right text-xs text-muted-foreground sm:table-cell" :title="run.created_at ? formatDateTime(run.created_at) : undefined">
                {{ run.created_at ? relativeTime(run.created_at) : '-' }}
              </td>
              <td class="num hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">{{ workflowDuration(run) || '-' }}</td>
              <td class="w-10 pr-4 sm:w-28 sm:pr-6">
                <span class="flex items-center justify-end gap-1">
                  <IconButton v-if="mayRunAgain(run)" label="Run again" class="hidden sm:inline-flex" @click.stop="runAgain(run)"><RotateCcw class="h-4 w-4" /></IconButton>
                  <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </td>
            </tr>
            <tr v-for="run in row.start" :key="run.firing_id" class="cursor-pointer" :data-start-run="run.state" @click="openStart(run)">
              <td class="w-full max-w-0 pl-5">
                <span class="flex items-center gap-3"><KindTile :icon="GitBranch" label="Workflow start" /><span class="min-w-0">
                <button type="button" class="line-clamp-2 break-words text-left font-medium text-foreground hover:underline" @click.stop="openStart(run)">{{ startName(run) }}</button>
                <span class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground" :title="startText(run)"><span class="sr-only">Workflow</span> <span>{{ startOrigin(run) }}</span><span v-if="run.created_at" class="sm:hidden"><span class="sr-only">Created </span>{{ relativeTime(run.created_at) }}</span></span>
                <span class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:hidden">
                  <Tooltip :label="progressText(run)"><StatusPill :state="runState(run).label" :tone="runState(run).tone" tabindex="0" /></Tooltip>
                  <span v-if="stepCount(run)" class="text-xs tabular-nums text-muted-foreground">{{ stepCount(run) }} steps<span class="sr-only"> completed</span></span>
                  <span v-else class="sr-only">{{ progressText(run) }}</span>
                </span>
                </span></span>
              </td>
              <td class="hidden whitespace-nowrap sm:table-cell">
                <span class="inline-flex items-center gap-2">
                  <span class="inline-flex xl:w-[9.5rem]"><Tooltip :label="progressText(run)"><StatusPill :state="runState(run).label" :tone="runState(run).tone" tabindex="0" /></Tooltip></span>
                  <template v-if="stepCount(run)">
                    <ShareBar :parts="stepParts(run)" class="w-16 max-xl:hidden" data-step-bar />
                    <span class="text-xs tabular-nums text-muted-foreground">{{ stepCount(run) }} steps<span class="sr-only"> completed</span></span>
                  </template>
                  <span v-else class="sr-only">{{ progressText(run) }}</span>
                </span>
              </td>
              <td v-if="desktop" class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">Realm</td>
              <td v-else class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">{{ displayName(run.holder ?? localNodeId) }}</td>
              <td v-if="!groupId" class="hidden whitespace-nowrap text-[13px] text-muted-foreground 2xl:table-cell">{{ groupNameById.get(run.group_id) ?? truncateMiddle(run.group_id) }}</td>
              <td class="hidden whitespace-nowrap text-right text-xs text-muted-foreground sm:table-cell" :title="formatDateTime(run.created_at)">{{ relativeTime(run.created_at) }}</td>
              <td class="num hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">{{ startDuration(run) || '-' }}</td>
              <td class="w-10 pr-4 sm:w-28 sm:pr-6">
                <span class="flex items-center justify-end gap-1">
                  <IconButton v-if="againOf(run)" label="Run again" class="hidden sm:inline-flex" data-start-again @click.stop="router.push(againOf(run)!)"><RotateCcw class="h-4 w-4" /></IconButton>
                  <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </td>
            </tr>
            </template>
          </tbody>
        </table>
      </div>

      <template #footer>
        <ListPager v-if="rows.length > 10" :page="page" :page-size="pageSize" :total="rows.length" :partial="unanswered" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
        <div v-if="rows.length <= 10 || anyMore || olderHidden || pagesLoaded > 1" class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground" :class="rows.length > 10 ? 'px-5 pb-2.5' : ''">
          <template v-if="rows.length <= 10">
            <span v-if="unanswered" data-runs-count>{{ rows.length }} of an unknown number of runs</span>
            <span v-else data-runs-count>{{ rows.length }} of {{ placedTasks.length + placedWorkflowRuns.length + placedStarts.length }} {{ placedTasks.length + placedWorkflowRuns.length + placedStarts.length === 1 ? 'run' : 'runs' }}</span>
          </template>
          <Button v-if="anyMore" variant="outline" size="sm" :disabled="refreshing" :aria-busy="refreshing" @click="fetchList({ more: true })">
            <Spinner v-if="refreshing" label="Loading more runs" class="text-current" /> Load more
          </Button>
          <span v-else-if="olderHidden">Finished runs started more than 48 hours ago are not listed.</span>
          <!-- The list updates itself only while it holds the first page of every source. -->
          <span v-if="pagesLoaded > 1" data-updates-paused>Updates paused. Refresh to see new runs.</span>
        </div>
      </template>
    </ListShell>

    <TaskDetailPanel
      v-if="openTaskId"
      :task-id="openTaskId"
      :api-base="openTaskApi"
      :open="!!openTaskId"
      @update:open="(v) => !v && closeTask()"
      @resolved="(id) => router.replace(taskLink(id))"
      @canceled="reload"
      @deleted="onDeleted"
    />
  </div>
</template>
