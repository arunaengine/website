<script setup lang="ts">
// The workflow studio: a composed workflow as a graph and as its `.uwe.yaml` text side by side,
// or the code of an imported language with the node's graph preview, and around the tools what
// starts it, its conditions, the steps after them and its limits. Tools come from the group's
// catalog; every check, setting and wire opens in the shared centered modal.
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import DiscardDraftConfirm from '@/components/ui/DiscardDraftConfirm.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSub from '@/components/ui/DropdownMenuSub.vue'
import DropdownMenuSubContent from '@/components/ui/DropdownMenuSubContent.vue'
import DropdownMenuSubTrigger from '@/components/ui/DropdownMenuSubTrigger.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Badge from '@/components/ui/Badge.vue'
import ConditionDialog from '@/components/compute/automations/ConditionDialog.vue'
import CopyDialog from '@/components/compute/automations/CopyDialog.vue'
import LimitsDialog from '@/components/compute/automations/LimitsDialog.vue'
import NameDialog from '@/components/compute/automations/NameDialog.vue'
import ReviewDialog from '@/components/compute/automations/ReviewDialog.vue'
import StageDialog from '@/components/compute/automations/StageDialog.vue'
import StartsPanel from '@/components/compute/automations/StartsPanel.vue'
import StudioParts from '@/components/compute/automations/StudioParts.vue'
import TriggerDialog from '@/components/compute/automations/TriggerDialog.vue'
import { actionOf, type AnyCondition, type ReviewOutcome, type WorkflowChoice } from '@/components/compute/automations/parts'
import AssistantEntry from '@/components/compute/automations/AssistantEntry.vue'
import { studioBridge } from '@/components/compute/automations/studioBridge'
import DiagnosticsStrip from '@/components/compute/workflows/DiagnosticsStrip.vue'
import EdgeInspectorDialog from '@/components/compute/workflows/EdgeInspectorDialog.vue'
import GraphNodeDialog from '@/components/compute/workflows/GraphNodeDialog.vue'
import StepConfigDialog from '@/components/compute/workflows/StepConfigDialog.vue'
import ToolExtractDialog from '@/components/compute/workflows/ToolExtractDialog.vue'
import ToolPalette from '@/components/compute/workflows/ToolPalette.vue'
import ToolPaletteDialog from '@/components/compute/workflows/ToolPaletteDialog.vue'
import WorkflowDagCanvas from '@/components/compute/workflows/WorkflowDagCanvas.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { arrangeGraph, cardSize, FLOW_IN, FLOW_OUT, flowGraph, graphPlacer, handleOut, previewGraph, studioGraph, type CanvasEdge, type CanvasGraph, type CanvasNode } from '@/components/compute/workflows/nodeData'
import { featureAnswer, featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { assistantAvailable } from '@/composables/assistantState'
import { provideStudioBridge } from '@/composables/useAssistantStudio'
import { providePageContext } from '@/composables/usePageContext'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRealm } from '@/composables/useRealm'
import { copySources, useStudioChoices, type CopySource } from '@/composables/useStudioChoices'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { useWorkflowLifecycle, type LifecycleStep } from '@/composables/useWorkflowLifecycle'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { ENTRYPOINTS, useWorkflowStudio, type SaveResult, type StudioDiagnostic } from '@/composables/useWorkflowStudio'
import { automationRefusal, checkAutomation, type Automation, type AutomationLimits, type AutomationScope, type AutomationStage, type AutomationTrigger, type CheckKind, type TriggerKind } from '@/lib/api/automations'
import { stageId, toolEnds } from '@/lib/automations/flow'
import { GAPS, type Direction } from '@/lib/workflows/graphLayout'
import { askedInputs, askedKeys, askInput, eventKeys, keptPins, openInputs, renameInput } from '@/lib/automations/bindings'
import { pickDefaultBucket } from '@/lib/workspaces'
import { needsAutomation, NEW_WORKFLOW, newStage, planProblems, specFrom, type OwnRun, type Plan, type Problem } from '@/lib/automations/plan'
import { featureText, refusalText } from '@/lib/automations/refusals'
import { STUDIO_PAGE } from '@/lib/assistant/prompt'
import type { Access, Features } from '@/lib/automations/rights'
import { runLead, startFields } from '@/lib/automations/starting'
import { pauseText, waitingFor, workflowState } from '@/lib/automations/states'
import { limitConditions, withLimitConditions } from '@/lib/automations/words'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { formatDateTime } from '@/lib/utils'
import { getWorkflowSchema, WORKFLOW_LANGUAGES, type ToolSummary, type WorkflowLanguage } from '@/lib/api/workflows'
import { addInput as addModelInput, exposePort, inputId, INPUT_PREFIX, isInputNode, isOutputNode, unwiredPorts, type ComposedModel, type End } from '@/lib/workflows/composedModel'
import { checkConnection, inputSupply, outputSupply, type InputPortDef } from '@/lib/workflows/portCompat'
import type { Schema } from '@/lib/workflows/schemaForm'
import { asyncChunkError } from '@/lib/chunk-recovery'
import { Check, Copy, Ellipsis, FileInput, FileOutput, GitBranch, Play, Plus, Redo2, Save, Undo2, ClipboardCheck, CircleCheck, CircleX } from '@lucide/vue'

// CodeMirror loads on its own chunk, only when the code is shown.
const WorkflowCodeEditor = defineAsyncComponent({
  loader: () => import('@/components/compute/workflows/WorkflowCodeEditor.vue'),
  onError: asyncChunkError,
})

const route = useRoute()
const router = useRouter()
const groups = useWorkflowGroups()
const { canAdminGroups, userInfo, sessionEpoch } = useAruna()
const { realmId } = useRealm()
const users = useUserDirectory()
const { names: startNames } = useStartNames()
const param = (key: string) => (typeof route.params[key] === 'string' ? (route.params[key] as string) : null)
const query = (key: string) => (typeof route.query[key] === 'string' && route.query[key] ? (route.query[key] as string) : null)
const workflowId = () => param('workflowId')
const automationId = () => param('automationId')
const groupId = ref('')
// The node that keeps the workflow counts once it is known, since not every link here names one.
const choices = useStudioChoices(groupId, (): string | null => studio.host.value ?? query('node'))
const outerShown = ref(false)
const studio = useWorkflowStudio({ outer: outerShown, workflowId, groupId, automationId, node: () => query('node'), copyOf: () => query('copy'), copyAutomation: () => query('copyAutomation'), pathOf: () => choices.pathOf.value, picked: (bucket) => choices.picked(bucket) })

// A new workflow starts in the active group when the caller may write there.
watch([() => activeGroupId.value, () => groups.writable.value.length], () => {
  if (workflowId() || groupId.value) return
  groupId.value = groups.canWrite(activeGroupId.value) ? activeGroupId.value : groups.writable.value[0]?.group_id ?? ''
}, { immediate: true })
// The top bar's group is the one choice of group: a new workflow follows it where the caller may write.
watch(() => activeGroupId.value, (id) => {
  if (isNew.value && groups.canWrite(id)) groupId.value = id
})

const canWrite = computed(() => {
  const summary = studio.workflow.value
  if (summary) return summary.can_write ?? groups.canWrite(summary.group_id)
  if (studio.automation.value) return groups.canWrite(studio.automation.value.group_id)
  return !workflowId() && !automationId() && groups.writable.value.length > 0
})
const canEdit = computed(() => canWrite.value && studio.editable.value)
const isNew = computed(() => !workflowId() && !automationId())

// ── What starts it: the outer level, its features and who may change it ─────

const host = computed(() => studio.host.value)
watch([groupId, host], ([group, node]) => {
  if (group) void loadFeatures(group, node)
}, { immediate: true })
const offReason = computed(() => (groupId.value ? featureAnswer(groupId.value, host.value)?.features.automations?.reason ?? null : null))
const automationsFeature = computed(() => (groupId.value ? featureInEffect('automations', groupId.value, host.value) : 'unknown'))
const features = computed<Features>(() => ({
  automations: automationsFeature.value === 'unknown' ? null : automationsFeature.value === 'on',
  applets: groupId.value ? ({ on: true, off: false, unknown: null } as const)[featureInEffect('applets', groupId.value, host.value)] : null,
}))
const access = computed<Access>(() => {
  const roles = userInfo.value?.groups.find((group) => group.group_id === groupId.value)?.roles ?? []
  const admin = ownRolesWrite(roles, `/${realmId.value}/g/${groupId.value}/admin`) || canAdminGroups.value
  const home = userInfo.value ? userInfo.value.user.user_id.split('@')[1] === realmId.value : null
  return { write: canWrite.value, admin: groupId.value ? admin : null, home }
})
const stored = computed(() => studio.automation.value)
const removed = computed(() => stored.value?.lifecycle === 'removed')
/** The outer level shows once the feature is on, or for a workflow that already starts by itself. */
const showOuter = computed(() => (automationsFeature.value === 'on' || Boolean(stored.value)) && !studio.startsUnread.value)
watch(showOuter, (shown) => (outerShown.value = shown), { immediate: true })
const outerEditable = computed(() => canWrite.value && automationsFeature.value === 'on' && !removed.value && !studio.startsUnread.value)
const now = ref(new Date())
let clock: ReturnType<typeof setInterval> | undefined
const names = computed(() => ({
  workflow: (id: string) => (id === studio.workflow.value?.workflow_id ? studio.name.value : choices.workflowName(id)),
  person: (id: string) => users.cachedUser(id)?.name ?? null,
  applet: startNames.applet,
}))
watch(stored, (found) => {
  const people = [found?.pending?.requested_by, found?.approved_by].filter((id): id is string => Boolean(id))
  if (people.length) void users.resolveUsers(people)
})
const workflowChoices = computed<WorkflowChoice[]>(() => choices.workflows.value
  .filter((entry) => entry.workflow_id !== studio.workflow.value?.workflow_id)
  .map((entry) => ({ id: entry.workflow_id, name: entry.name, latest: Number(entry.latest_version ?? 0) }))
  .filter((entry) => entry.latest > 0))
// A copy may also start from a workflow with triggers and steps but no tools of its own.
const copyChoices = computed(() => copySources(choices.workflows.value, choices.automations.value, studio.workflow.value?.workflow_id ?? null))
const copyState = computed(() => (choices.workflowState.value === 'ready' ? choices.automationState.value : choices.workflowState.value))
const groupName = computed(() => userInfo.value?.groups.find((group) => group.group_id === groupId.value)?.display_name ?? '')

// ── View mode in the URL ─────────────────────────────────────────────────────

type ViewMode = 'visual' | 'split' | 'code'
// Below 1024 px two panes do not fit side by side, so there is the graph or the code and no Split.
const narrow = useMediaQuery('(max-width: 1023.98px)')
const mode = computed<ViewMode>(() => {
  const asked = String(route.query.view)
  if (asked === 'split' && narrow.value) return 'visual'
  return ['visual', 'split', 'code'].includes(asked) ? (asked as ViewMode) : 'visual'
})
const MODES = computed(() => [
  { value: 'visual', label: 'Visual' },
  ...(narrow.value ? [] : [{ value: 'split', label: 'Split' }]),
  { value: 'code', label: 'Code' },
])
/** Opens the graph or the code beside what is shown, or in its place where only one fits. */
function reveal(part: 'visual' | 'code') {
  setMode(narrow.value ? part : 'split')
}
function setMode(next: string) {
  void router.replace({ query: { ...route.query, view: next === 'visual' ? undefined : next } })
}
const showCanvas = computed(() => mode.value !== 'code')
const showCode = computed(() => mode.value !== 'visual')
// Beside the code the graph needs the room of the parts list; "Add part" opens the parts then.
const partsShown = computed(() => !narrow.value && mode.value === 'visual' && (canEdit.value || outerEditable.value))

const LANGUAGES = WORKFLOW_LANGUAGES.filter((entry) => entry.value !== 'wir').map((entry) => ({ value: entry.value, label: entry.label.replace(' (.uwe.yaml)', '') }))
// Code of another language is edited as text, with the node's graph beside it.
function chooseLanguage(value: string) {
  studio.setLanguage(value as WorkflowLanguage)
  if (value !== 'uwe' && mode.value === 'visual') reveal('code')
}
const groupOptions = computed(() => groups.writable.value.map((group) => ({ value: group.group_id, label: group.display_name || group.group_id })))

const FIRST_TOOL = 'first-tool'

// ── The graph ────────────────────────────────────────────────────────────────

const toolGraph = computed<CanvasGraph>(() => {
  if (studio.editable.value) return studioGraph(studio.model.value, studio.check.value, canEdit.value)
  return studio.serverGraph.value ? previewGraph(studio.serverGraph.value) : { nodes: [], edges: [] }
})
// Imported code has no places of its own: its graph and the outer cards are laid out together.
const placed = graphPlacer()
const graph = computed(() => {
  const tools = toolGraph.value
  if (!showOuter.value) return onCanvas(tools)
  const wires = tools.edges.filter((edge) => !edge.data.outer).map((edge) => ({ from: edge.source, to: edge.target }))
  const toolIds = tools.nodes.map((node) => node.id)
  const { entries, sinks } = toolEnds({ ids: toolIds, wires })
  const flagged = tools.nodes.map((node): CanvasNode => (entries.includes(node.id) || sinks.includes(node.id) ? { ...node, data: { ...node.data, flow: true } as CanvasNode['data'] } : node))
  const outer = flowGraph(studio.plan.value, { ids: toolIds, wires }, {
    editable: outerEditable.value,
    now: now.value,
    names: names.value,
    warn: (stage) => (stage.kind === 'run' && choices.workflowState.value === 'ready' && !choices.workflows.value.some((entry) => entry.workflow_id === stage.workflow_id)
      ? 'Workflow no longer available. Choose another.' : null),
  })
  // A workflow input a run step asks when started draws as a wire into that step.
  const asked = askedInputs(studio.plan.value.stages, studio.model.value.inputs.map((input) => input.name)).map(({ input, stage }): CanvasEdge => ({
    id: `ask:${input}->${stage}`,
    source: inputId(input),
    target: stageId(stage),
    sourceHandle: handleOut(input),
    targetHandle: FLOW_IN,
    class: 'wf-edge is-start',
    data: { wire: null, output: null, flow: 'plain', fit: 'fits', outer: true },
  }))
  return onCanvas({ nodes: [...outer.nodes, ...flagged], edges: [...tools.edges, ...outer.edges, ...asked] })
})
/** The cards at their places: where the studio keeps them, or laid out anew for imported code. */
function onCanvas(shape: CanvasGraph): CanvasGraph & { direction: Direction } {
  if (!studio.editable.value) return placed(shape, studio.room.value)
  const { direction, bends } = studio.flow.value
  return { ...withFirstTool(arrangeGraph(shape, { direction, bends, places: studio.positions.value }, studio.room.value), direction), direction }
}
/** A new workflow ends in the button that adds its first tool, after the last card. */
function withFirstTool(shape: CanvasGraph, direction: Direction): CanvasGraph {
  if (!canEdit.value || !isNew.value || studio.hasTools.value) return shape
  const last = shape.nodes.find((node) => node.type === 'wf-conditions')
  const data = { kind: 'add' as const, id: FIRST_TOOL }
  const own = cardSize(data, direction, studio.room.value)
  const before = last ? cardSize(last.data, direction, studio.room.value) : own
  const from = last?.position ?? { x: 0, y: Math.max(0, ...shape.nodes.map((node) => node.position.y + cardSize(node.data, direction, studio.room.value).height)) }
  const position = direction === 'right' && last
    ? { x: from.x + before.width + GAPS.right.layer, y: from.y + (before.height - own.height) / 2 }
    : { x: from.x + (before.width - own.width) / 2, y: from.y + (last ? before.height : 0) + GAPS.down.layer }
  const node: CanvasNode = { id: FIRST_TOOL, type: 'wf-add', position, style: { width: `${own.width}px`, minHeight: `${own.height}px` }, data }
  const wire: CanvasEdge | null = last
    ? { id: FIRST_TOOL, source: last.id, target: FIRST_TOOL, sourceHandle: FLOW_OUT, targetHandle: FLOW_IN, class: 'wf-edge is-start', data: { wire: null, output: null, flow: 'plain', fit: 'fits', outer: true } }
    : null
  return { nodes: [...shape.nodes, node], edges: wire ? [...shape.edges, wire] : shape.edges }
}
const focus = ref<string | null>(null)

function inputPort(to: End): InputPortDef | null {
  return studio.model.value.steps.find((step) => step.id === to.node)?.card?.inputs.find((port) => port.name === to.port) ?? null
}

// While dragging: a wire whose kinds differ is refused before it is drawn.
function accepts(from: End, to: End): boolean {
  if (isOutputNode(to.node)) return !studio.isInputNode(from.node)
  const port = inputPort(to)
  if (!port) return true
  const input = studio.model.value.inputs.find((entry) => entry.id === from.node)
  const card = studio.model.value.steps.find((step) => step.id === from.node)?.card
  const supply = input ? inputSupply(input) : card ? outputSupply(card.outputs, card.inputs, from.port) : null
  return !supply || !checkConnection(supply, port).findings.some((finding) => finding.aspect === 'kind')
}

const wireNotice = ref<{ tone: 'warning' | 'error'; text: string } | null>(null)
const REFUSALS = {
  cycle: 'This wire would make a cycle.',
  'same node': 'A step cannot feed itself.',
  'unknown node': 'Node removed',
  'from an output': 'A workflow output has no ports to wire from.',
  'into an input': 'A workflow input takes no wires.',
  'input to output': 'A workflow output publishes a step output, not a workflow input.',
} as const

// A notice about one wire ends with the next change of the tools, so a refusal never stays behind.
watch(() => studio.model.value, () => (wireNotice.value = null), { flush: 'sync' })

function connectPorts(from: End, to: End) {
  const refused = studio.connectPorts(from, to)
  if (refused) {
    wireNotice.value = { tone: 'error', text: REFUSALS[refused] }
    return
  }
  const result = studio.check.value.edges.get(`${from.node}/${from.port}->${to.node}/${to.port}`)
  const finding = result?.findings.find((entry) => entry.fit === result.fit)
  if (result?.fit === 'does_not_fit') wireNotice.value = { tone: 'error', text: `This wire does not fit: ${finding?.reason ?? 'the check refuses it'}.` }
  else if (result?.fit === 'unknown') wireNotice.value = { tone: 'warning', text: `This wire is not checked: ${finding?.reason ?? 'the check cannot tell'}.` }
  else wireNotice.value = null
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

const configuring = ref<string | null>(null)
const inspecting = ref<CanvasEdge | null>(null)
// A card of a graph that is only read opens its details instead of its settings.
const readCard = ref<string | null>(null)
const cardOpen = ref(false)

// ── The forms of the outer level ─────────────────────────────────────────────

const triggerForm = ref<{ kind: TriggerKind; index: number | null } | null>(null)
const conditionForm = ref<{ kind: CheckKind; index: number | null; start: boolean } | null>(null)
const stageForm = ref<{ stage: AutomationStage | null; adding: boolean; own: OwnRun | null } | null>(null)
const limitsOpen = ref(false)
// A form keeps its subject while it closes, so its title does not change during the fade.
const formOpen = ref<'trigger' | 'condition' | 'stage' | null>(null)
// A form closed without Done chose no bucket; one that was applied has settled its choice already.
watch(formOpen, (open) => { if (!open) choices.settle(false) })
watch(triggerForm, (form) => { if (form) formOpen.value = 'trigger' })
watch(conditionForm, (form) => { if (form) formOpen.value = 'condition' })
watch(stageForm, (form) => { if (form) formOpen.value = 'stage' })
const plan = computed(() => studio.plan.value)
// What a start by hand asks for: each `{{trigger.<key>}}` of the steps, the own tools' step included.
const prompts = computed(() => {
  const own = plan.value.own
  const ownRun = { name: own.name, needs: [], when: own.when, kind: 'run' as const, workflow_id: '', version: 0, values_json: own.values_json }
  return startFields({ triggers: plan.value.triggers, stages: [...(studio.hasTools.value ? [ownRun] : []), ...plan.value.stages] })
})
const firstBucket = computed(() => pickDefaultBucket(choices.hostBuckets.value))
// A saved bucket past the first page is looked up by name, so its folder's path names its node.
const planBuckets = computed(() => [...new Set([
  plan.value.own.output_bucket,
  ...plan.value.triggers.map((trigger) => (trigger.kind === 'data_uploaded' ? trigger.bucket : '')),
  ...plan.value.stages.map((stage) => (stage.kind === 'run' ? stage.output_bucket ?? '' : stage.kind === 'copy' ? stage.dest_bucket : '')),
])].filter(Boolean).sort().join('\n'))
watch([planBuckets, () => choices.bucketState.value], ([names, state]) => {
  if (state !== 'ready') return
  for (const name of names.split('\n')) if (name && !choices.bucketNames.value.includes(name)) void choices.find(name).catch(() => undefined)
})

/** A change of the outer level as one undo step; the own tools get a results bucket when they need one. */
function change(edit: (next: Plan) => void, moved?: { from: string; to: string }) {
  // A copy by JSON: values from a form arrive as reactive objects, which structuredClone refuses.
  const next = JSON.parse(JSON.stringify(plan.value)) as Plan
  edit(next)
  if (!next.own.output_bucket && firstBucket.value) next.own.output_bucket = firstBucket.value
  // A step input newly asked when started gets its workflow input at once, so its wire shows.
  const before = new Set(askedKeys(plan.value.stages).map(({ key }) => key))
  const events = eventKeys(next.triggers)
  const named = new Set(studio.model.value.inputs.map((input) => input.name.replace(/\W/g, '_')))
  const added = studio.editable.value ? [...new Set(askedKeys(next.stages).map(({ key }) => key))].filter((key) => !before.has(key) && !events.includes(key) && !named.has(key)) : []
  if (added.length) studio.applyDraft(added.reduce((model, key) => addModelInput(model, key), studio.model.value), next, moved)
  else studio.applyPlan(next, moved)
}

function configure(id: string) {
  const action = actionOf(id, {
    trigger: (index) => plan.value.triggers[index]?.kind,
    condition: (index, start) => (start ? plan.value.starts[index]?.kind : plan.value.conditions.items[index]?.kind),
    stage: (name) => plan.value.stages.find((stage) => stage.name === name)?.kind,
  })
  if (!action) {
    if (canEdit.value) configuring.value = id
    else {
      readCard.value = id
      cardOpen.value = true
    }
    return
  }
  if (action.open === 'trigger') triggerForm.value = { kind: action.kind, index: action.index }
  else if (action.open === 'condition') conditionForm.value = { kind: action.kind, index: action.index, start: action.start }
  else if (action.open === 'stage') stageForm.value = { stage: plan.value.stages.find((stage) => stage.name === action.name) ?? null, adding: false, own: null }
  else if (outerEditable.value) change((next) => (next.conditions.mode = action.mode))
}

function addTrigger(kind: TriggerKind) {
  const twice = kind === 'manual' && plan.value.triggers.some((trigger) => trigger.kind === 'manual')
  wireNotice.value = twice ? { tone: 'warning', text: 'Manual trigger already exists' } : null
  if (!twice) triggerForm.value = { kind, index: null }
}
function addStage(kind: AutomationStage['kind'], workflow?: string) {
  const chosen = workflowChoices.value.find((entry) => entry.id === workflow)
  const stage = newStage(kind, plan.value, studio.hasTools.value, { bucket: firstBucket.value, workflow: chosen ? { id: chosen.id, name: chosen.name, version: chosen.latest } : undefined })
  stageForm.value = { stage, adding: true, own: null }
}

function applyTrigger(trigger: AutomationTrigger, outside: boolean) {
  choices.settle(true)
  const at = triggerForm.value?.index ?? null
  change((next) => {
    if (at === null) next.triggers.push(trigger)
    else next.triggers[at] = trigger
    next.outside = outside
  })
}
function removeTrigger() {
  const at = triggerForm.value?.index
  if (at == null) return
  change((next) => next.triggers.splice(at, 1))
}
const conditionDraft = computed<AnyCondition | null>(() => {
  const form = conditionForm.value
  if (!form || form.index === null) return null
  return (form.start ? plan.value.starts[form.index] : plan.value.conditions.items[form.index]) ?? null
})
const otherConditions = computed<AnyCondition[]>(() => {
  const form = conditionForm.value
  return [...plan.value.conditions.items.filter((_, index) => form?.start || index !== form?.index), ...plan.value.starts.filter((_, index) => !form?.start || index !== form?.index)]
})
function applyCondition(condition: AnyCondition) {
  const form = conditionForm.value
  if (!form) return
  change((next) => {
    if (condition.kind === 'starts' || condition.kind === 'one_at_a_time') {
      if (form.index === null) next.starts.push(condition)
      else next.starts[form.index] = condition
    } else if (form.index === null) next.conditions.items.push(condition)
    else next.conditions.items[form.index] = condition
    if (next.conditions.items.length < 2) next.conditions.mode = 'all'
  })
}
function removeCondition() {
  const form = conditionForm.value
  if (!form || form.index === null) return
  const at = form.index
  change((next) => {
    if (form.start) next.starts.splice(at, 1)
    else next.conditions.items.splice(at, 1)
    if (next.conditions.items.length < 2) next.conditions.mode = 'all'
  })
}
function renameStage(plan: Plan, previous: string, name: string) {
  if (previous === name) return
  const rename = (value: string) => value === previous ? name : value
  const values = (raw: string) => raw.replace(/(\{\{\s*stages\.)([\w-]+)(?=\.(?:output\.[^{}]+|first_output|run_id|dataset_id)\s*\}\})/g,
    (_, start: string, producer: string) => start + rename(producer))
  plan.own.needs = plan.own.needs.map(rename)
  plan.own.values_json = values(plan.own.values_json)
  plan.stages = plan.stages.map((entry) => ({
    ...entry, needs: (entry.needs ?? []).map(rename),
    ...('from_stage' in entry ? { from_stage: rename(entry.from_stage) } : {}),
    ...(entry.kind === 'run' && entry.values_json ? { values_json: values(entry.values_json) } : {}),
  }))
}

function applyStage(stage: AutomationStage, previous: string | null) {
  choices.settle(true)
  change((next) => {
    if (previous === null) next.stages.push(stage)
    else next.stages = next.stages.map((entry) => (entry.name === previous ? stage : entry))
    if (previous) renameStage(next, previous, stage.name)
  }, previous && previous !== stage.name ? { from: stageId(previous), to: stageId(stage.name) } : undefined)
}
function removeStage() {
  const name = stageForm.value?.stage?.name
  if (!name) return
  change((next) => {
    next.stages = next.stages.filter((entry) => entry.name !== name).map((entry) => ({ ...entry, needs: (entry.needs ?? []).filter((need) => need !== name) }) as AutomationStage)
    next.own.needs = next.own.needs.filter((need) => need !== name)
  })
}
function applyOwn(own: OwnRun) {
  choices.settle(true)
  const { name: previous, values_json: before } = plan.value.own
  change((next) => {
    // A fixed file would win over the value that the person has just chosen.
    next.own = { ...own, inputs_json: keptPins(own.inputs_json, before, own.values_json) }
    renameStage(next, previous, own.name)
  })
}
function applyNode(next: ComposedModel, moved?: { from: string; to: string }) {
  if (moved && moved.from !== moved.to && isInputNode(moved.from) && isInputNode(moved.to)) {
    const from = moved.from.slice(INPUT_PREFIX.length)
    const to = moved.to.slice(INPUT_PREFIX.length)
    const nextPlan = JSON.parse(JSON.stringify(plan.value)) as Plan
    nextPlan.own.values_json = renameInput(nextPlan.own.values_json, from, to)
    if (nextPlan.own.inputs_json) nextPlan.own.inputs_json = renameInput(nextPlan.own.inputs_json, from, to)
    if (JSON.stringify(nextPlan) !== JSON.stringify(plan.value)) {
      studio.applyDraft(next, nextPlan, moved)
      return
    }
  }
  studio.apply(next, moved)
}
function applyLimits(limits: AutomationLimits) {
  change((next) => {
    next.starts = limitConditions(limits)
    next.limits = withLimitConditions(limits, [])
  })
}
const combinedLimits = computed(() => ({ ...withLimitConditions(plan.value.limits, plan.value.starts), effective: stored.value?.spec.scope.limits.effective }))
const effective = computed(() => stored.value?.spec.scope.limits.effective ?? null)
const nextScope = computed(() => specFrom(plan.value, {
  ownWorkflow: studio.workflow.value?.workflow_id ?? null,
  ownVersion: plan.value.own.version ?? studio.pinned.value ?? 0,
  hasOwn: studio.hasTools.value,
  pathOf: choices.pathOf.value,
  picked: choices.picked,
  kept: studio.storedScope.value,
}).scope as AutomationScope)
const ownLine = computed(() => {
  if (!studio.hasTools.value) return null
  const version = plan.value.own.version ?? studio.pinned.value
  return version ? `Its own tools, version ${version}` : 'Its own tools, saved first'
})
const newer = computed(() => {
  const pinnedVersion = plan.value.own.version ?? studio.pinned.value
  const latest = Number(studio.workflow.value?.latest_version ?? 0)
  return stored.value && pinnedVersion && latest > pinnedVersion ? { pinned: pinnedVersion, latest } : null
})
const paletteOpen = ref(false)
const extractOpen = ref(false)

function addTool(tool: ToolSummary) {
  const id = studio.addTool(tool)
  focus.value = id
}

function newPortName(base: string, taken: string[]): string {
  let count = 1
  while (taken.includes(count === 1 ? base : `${base}_${count}`)) count++
  return count === 1 ? base : `${base}_${count}`
}

// A new input opens its settings at once, so it is named and typed where it was asked for.
function addInput() {
  const name = newPortName('input', studio.model.value.inputs.map((input) => input.name))
  studio.addInput(name)
  if (studio.model.value.inputs.some((input) => input.name === name)) configuring.value = inputId(name)
}

const openPorts = computed(() => unwiredPorts(studio.model.value))
function expose(step: string, port: string) {
  const exposed = exposePort(studio.model.value, step, port)
  if (exposed) studio.apply(exposed.model)
}

// A step that runs a saved workflow takes inputs too: each one its values leave open can be asked
// when started. The schemas are read once per version and session; an ended session's answer is dropped.
const stageSchemas = shallowRef<ReadonlyMap<string, Schema>>(new Map())
const schemaReads = new Set<string>()
const schemaErrors = ref(new Set<string>())
const runStages = computed(() => plan.value.stages.flatMap((stage) => (stage.kind === 'run' && stage.workflow_id && stage.workflow_id !== NEW_WORKFLOW && stage.version ? [stage] : [])))
const schemaKey = (stage: { workflow_id: string; version: number }) => `${stage.workflow_id}@${stage.version}#${sessionEpoch.value}`
const failedSchemas = computed(() => runStages.value.filter((stage) => schemaErrors.value.has(schemaKey(stage))))
function readSchemas() {
  const epoch = sessionEpoch.value
  for (const stage of outerEditable.value ? runStages.value : []) {
    const key = schemaKey(stage)
    if (stageSchemas.value.has(key) || schemaReads.has(key)) continue
    schemaErrors.value.delete(key)
    schemaReads.add(key)
    void nodeClientReady(null, epoch)
      .then((client) => getWorkflowSchema(stage.workflow_id, String(stage.version), client))
      .catch(() => null)
      .then((found) => {
        schemaReads.delete(key)
        if (epoch !== sessionEpoch.value) return
        if (found) stageSchemas.value = new Map(stageSchemas.value).set(key, found)
        else schemaErrors.value.add(key)
      })
  }
}
watch(() => (outerEditable.value ? runStages.value.map(schemaKey).join('\n') : ''), readSchemas, { immediate: true })
const stageInputs = computed(() => (outerEditable.value ? runStages.value : []).flatMap((stage) => {
  const schema = stageSchemas.value.get(schemaKey(stage))
  return schema ? openInputs(schema, stage.values_json ?? '{}').map((field) => ({ stage: stage.name, name: field.name })) : []
}))
// A required input that a run step neither sets nor asks when started fails each start, so it blocks a save.
const stageGaps = computed<Problem[]>(() => (outerEditable.value ? runStages.value : []).flatMap((stage) => {
  const schema = stageSchemas.value.get(schemaKey(stage))
  const missing = schema ? openInputs(schema, stage.values_json ?? '{}').filter((field) => field.required && field.default === undefined) : []
  return missing.length
    ? [{ severity: 'error' as const, message: `${stage.name}: the required input${missing.length === 1 ? '' : 's'} ${missing.map((field) => field.name).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. Set ${missing.length === 1 ? 'it' : 'them'} in the step, or ask when started.` }]
    : []
}))
// Results on a node other than the one that runs the workflow fail each start, so they block a save too.
const resultGaps = computed<Problem[]>(() => {
  if (!needsAutomation(plan.value)) return []
  const own = plan.value.own
  const runs = [...(studio.hasTools.value ? [{ name: 'Its tools', bucket: own.output_bucket }] : []), ...plan.value.stages.flatMap((stage) => (stage.kind === 'run' ? [{ name: stage.name, bucket: stage.output_bucket ?? '' }] : []))]
  return runs.flatMap(({ name, bucket }) => {
    const node = bucket ? choices.nodeOf(bucket) : null
    return node && choices.host.value && node !== choices.host.value
      ? [{ severity: 'error' as const, message: `${name}: the bucket ${bucket} is on another node. Choose one here.` }]
      : []
  })
})
/** Asks a step's input when started, under a trigger key; a Manual trigger is added when none exists. */
function askStageInput(stage: string, input: string, key?: string) {
  const taken = [...prompts.value.map((prompt) => prompt.key), ...studio.model.value.inputs.map((entry) => entry.name)]
  const base = input.replace(/\W/g, '_')
  const prompt = key ?? newPortName(taken.includes(base) ? `${stage}_${input}`.replace(/\W/g, '_') : base, taken)
  const target = plan.value.stages.find((entry) => entry.name === stage)
  const values = target?.kind === 'run' ? askInput(target.values_json ?? '{}', input, prompt) : null
  if (values === null) return
  change((next) => {
    next.stages = next.stages.map((entry) => (entry.name === stage && entry.kind === 'run' ? { ...entry, values_json: values } : entry))
    if (!next.triggers.some((trigger) => trigger.kind === 'manual')) next.triggers.push({ kind: 'manual' })
  })
}

function addOutput() {
  const name = newPortName('output', studio.model.value.outputs.map((output) => output.name))
  studio.addOutput(name)
  focus.value = studio.model.value.outputs.find((output) => output.name === name)?.id ?? null
}
/** The two ends of a workflow, first in the list of its parts. */
const PORTS = [
  { label: 'Input', icon: FileInput, add: addInput },
  { label: 'Output', icon: FileOutput, add: addOutput },
]

// ── Code ─────────────────────────────────────────────────────────────────────

const codeFiles = computed(() => (studio.editable.value ? [{ path: ENTRYPOINTS.uwe, content: studio.text.value }] : studio.files.value))
const codeActive = computed(() => (studio.editable.value ? ENTRYPOINTS.uwe : studio.activeFile.value || studio.files.value[0]?.path || ''))
const marks = computed(() => studio.diagnostics.value.filter((entry) => entry.line).map((entry) => ({ file: entry.file, line: entry.line!, severity: entry.severity, message: entry.message })))
const jump = ref<{ file?: string; line: number; at: number } | null>(null)

function codeChanged(path: string, content: string) {
  if (studio.editable.value) studio.setText(content)
  else studio.setFile(path, content)
}

function jumpTo(entry: StudioDiagnostic) {
  if (entry.edge) {
    const edge = graph.value.edges.find((candidate) => candidate.id === entry.edge)
    if (edge) inspecting.value = edge
    return
  }
  // Extra arguments are edited in the step's settings; a reader sees their line in the text.
  if (entry.field === 'extra_args' && canEdit.value && entry.node && studio.model.value.steps.some((step) => step.id === entry.node)) {
    configuring.value = entry.node
    return
  }
  if (entry.field === 'extra_args' && !canEdit.value && entry.line) {
    if (!showCode.value) reveal('code')
    jump.value = { file: entry.file, line: entry.line, at: Date.now() }
    return
  }
  if (entry.node) {
    if (!showCanvas.value) reveal('visual')
    focus.value = null
    queueMicrotask(() => (focus.value = entry.node!))
    return
  }
  if (entry.line) {
    if (!showCode.value) reveal('code')
    jump.value = { file: entry.file, line: entry.line, at: Date.now() }
  }
}

// Where the node found the opened step. An edit moves the lines, so none shows until its next check.
const codePlace = computed(() => {
  const current = studio.serverCheck.value || (!studio.editable.value && !studio.toolsDirty.value)
  const step = current ? studio.serverGraph.value?.nodes.find((node) => node.id === (configuring.value ?? readCard.value)) : null
  return step?.file && codeFiles.value.some((file) => file.path === step.file) ? { file: step.file, line: step.line ?? 1 } : null
})
function openCode() {
  if (!codePlace.value) return
  jump.value = { ...codePlace.value, at: Date.now() }
  configuring.value = null
  if (!showCode.value) reveal('code')
}
// Code opened again later starts as usual, not at an old jump.
watch(showCode, (shown) => { if (!shown) jump.value = null })

// ── Saving and leaving ───────────────────────────────────────────────────────

const saveNote = ref<string | null>(null)
const nameOpen = ref(false)
const planChecks = computed(() => (showOuter.value ? [...planProblems(plan.value, studio.hasTools.value), ...stageGaps.value, ...resultGaps.value] : []))
const featureOff = computed(() => automationsFeature.value === 'off')
const blocked = computed(() => (studio.startsItself.value && featureOff.value) || planChecks.value.some((problem) => problem.severity === 'error') || studio.unwiredOutputs.value.length > 0 || (studio.editable.value && Boolean(studio.syntaxError.value)))
// Why Save version is off while there are changes to save; a failed save itself never turns it off.
const saveBlock = computed(() => {
  if (!canWrite.value || removed.value || studio.saving.value || !studio.dirty.value) return null
  if (isNew.value && !groupId.value) return 'Choose a group before saving'
  if (studio.startsItself.value && featureOff.value) return 'This group does not allow workflows that start by themselves, so this cannot be saved.'
  return blocked.value ? 'Fix listed errors before saving' : null
})

// The name is asked last, on the first save of a new workflow.
function save() {
  saveNote.value = null
  if (!studio.workflow.value && !stored.value) {
    nameOpen.value = true
    return
  }
  void store()
}
function named(nameText: string, descriptionText: string) {
  studio.name.value = nameText
  studio.description.value = descriptionText
  void store()
}

const SAVED: Record<NonNullable<SaveResult>['saved'], string> = {
  workflow: 'Version saved',
  tools: 'Tool version saved',
  both: 'Saved.',
  starts: 'Saved.',
}

async function store() {
  const result = await studio.save()
  if (!result) return
  const found = studio.automation.value
  const waiting = found ? waitingFor(found) : null
  saveNote.value = `${SAVED[result.saved]}${result.saved === 'tools' && studio.pinned.value ? ` The workflow keeps starting version ${studio.pinned.value} by itself until you move it.` : ''}${
    found?.lifecycle === 'draft' ? ' Requires group admin approval to start' : waiting === 'change' ? ` Update pending.${pauseText(found!) ? '' : ' Approved version still runs.'}` : ''}`
  const node = found?.host_node ? { node: found.host_node } : {}
  if (result.workflowId && workflowId() !== result.workflowId) void openSaved({ name: 'workflow-edit', params: { workflowId: result.workflowId }, query: node })
  else if (!result.workflowId && result.automationId && automationId() !== result.automationId) void openSaved({ name: 'automation-edit', params: { automationId: result.automationId }, query: node })
  else if (found?.host_node && query('node') !== found.host_node) void router.replace({ query: { ...route.query, ...node } })
}

// ── Approval, pause, resume and delete ───────────────────────────────────────

const reviewOpen = ref(false)
const copyOpen = ref(false)
function startCopy(source: CopySource) {
  // An automation is read on the node that holds it; its copy is saved there too, beside the
  // workflows its steps run.
  const query = source.automation ? { copyAutomation: source.id, ...(source.node ? { node: source.node } : {}) } : { copy: source.id }
  void router.replace({ name: 'workflow-new', query })
}

// The node's dry run of the saved steps, beside its check of the tools; nothing runs.
const outerCheck = ref<{ ok: boolean; lines: string[] } | null>(null)
async function check() {
  await Promise.all([studio.validate(), checkStarts()])
  // A check that found something leads to the list that says it.
  if (diagnostics.value.some((entry) => entry.severity === 'error')) showProblems()
}
async function checkStarts() {
  const found = stored.value
  outerCheck.value = null
  if (!found) return
  try {
    const answer = await checkAutomation(found.automation_id, null, await nodeClientReady(found.host_node || null))
    if (stored.value?.automation_id === found.automation_id) outerCheck.value = { ok: answer.ok, lines: answer.diagnostics }
  } catch (cause) {
    const refused = automationRefusal(cause)
    outerCheck.value = { ok: false, lines: [refused ? refusalText(refused, 'workflow') : 'Saved steps unchecked. Retry shortly.'] }
  }
}
const deleteOpen = ref(false)
const lifecycle = useWorkflowLifecycle(stored, access, features, studio.dirty)
const { acting, error: actError, mayAsk, mayStop, mayGoOn, mayRemove } = lifecycle
const reviewWord = computed(() => (access.value.admin && access.value.write ? 'Review' : 'Show changes'))

async function act(kind: LifecycleStep) {
  saveNote.value = null
  const done = await lifecycle.step(kind)
  if (!done) return
  studio.keepAutomation(done.automation)
  saveNote.value = done.note
}

async function remove() {
  if (!(await lifecycle.remove())) return
  deleteOpen.value = false
  studio.discardDraft()
  leaving = true
  void router.push({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' })
}

function reviewed(outcome: ReviewOutcome, answer: Automation | null) {
  if (answer) studio.keepAutomation(answer)
  const subject = answer?.name ?? stored.value?.name ?? 'The workflow'
  if (outcome === 'approve') saveNote.value = `Approved ${subject}.`
  else if (outcome === 'reject') saveNote.value = `Rejected ${subject}.`
  else if (outcome === 'meantime') saveNote.value = 'Request already decided'
  if (outcome !== 'stale' && studio.planDirty.value) saveNote.value += ' Your edits are not saved. Saving them now meets the newer revision.'
}

const PILL: Record<string, 'success' | 'warn' | 'secondary' | 'destructive'> = { done: 'success', attention: 'warn', idle: 'secondary', failed: 'destructive' }
const stateLine = computed(() => {
  const found = stored.value
  if (!found) return null
  const approved = found.approved_by ? `approved by ${names.value.person(found.approved_by) ?? 'a group admin'}, ${found.approved_at ? formatDateTime(found.approved_at) : 'date not stated'}` : 'not approved yet'
  return `Revision ${found.revision}, ${approved}`
})

function onKey(event: KeyboardEvent) {
  if (!canEdit.value || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
  const target = event.target as HTMLElement | null
  // The code editor has its own undo.
  if (target?.closest('.cm-editor, input, textarea')) return
  event.preventDefault()
  if (event.shiftKey) studio.redo()
  else studio.undo()
}

const confirmOpen = ref(false)
let pendingLeave: RouteLocationRaw | null = null
let pendingNewest = false
let leaving = false
onBeforeRouteLeave((to) => {
  if (leaving || !studio.dirty.value || !canWrite.value) return true
  pendingNewest = false
  pendingLeave = to.fullPath
  confirmOpen.value = true
  return false
})
/** Opens the page of a workflow after its first save; what changed since waits there as its draft. */
async function openSaved(to: RouteLocationRaw) {
  leaving = true
  try {
    await router.replace(to)
  } finally {
    leaving = false
  }
}
function switchNewest() {
  if (!studio.toolsDirty.value) {
    void studio.useNewest()
    return
  }
  pendingLeave = null
  pendingNewest = true
  confirmOpen.value = true
}
function keepEditing() {
  confirmOpen.value = false
  pendingLeave = null
  pendingNewest = false
}
function discard() {
  confirmOpen.value = false
  if (pendingNewest) {
    pendingNewest = false
    void studio.useNewest()
    return
  }
  studio.discardDraft()
  leaving = true
  if (pendingLeave) void router.push(pendingLeave)
}
function warnUnload(event: BeforeUnloadEvent) {
  if (!studio.dirty.value || !canWrite.value) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => {
  clock = setInterval(() => (now.value = new Date()), 60_000)
  if (typeof window === 'undefined') return
  window.addEventListener('beforeunload', warnUnload)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  clearInterval(clock)
  if (typeof window === 'undefined') return
  window.removeEventListener('beforeunload', warnUnload)
  window.removeEventListener('keydown', onKey)
})

const title = computed(() => studio.name.value || (isNew.value ? 'New workflow' : 'Workflow'))
const crumbs = computed(() => [{ label: 'Workflows', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' } }, { label: title.value }])
const diagnostics = computed<StudioDiagnostic[]>(() => [
  ...(outerCheck.value?.lines ?? []).map((line, index): StudioDiagnostic => ({ key: `steps:${index}`, severity: outerCheck.value!.ok ? 'warning' : 'error', message: `Saved steps: ${line}`, source: 'node' })),
  ...planChecks.value.map((problem, index): StudioDiagnostic => ({ key: `plan:${index}`, severity: problem.severity, message: problem.message, source: 'check' })),
  ...studio.diagnostics.value,
])
const problemsOpen = ref(false)
const checkWord = computed(() => {
  const errors = diagnostics.value.filter((entry) => entry.severity === 'error').length
  if (errors) return { text: `${errors} ${errors === 1 ? 'problem' : 'problems'}`, icon: CircleX, look: 'text-status-failed' }
  return studio.serverCheck.value && !studio.validateError.value ? { text: 'Passed', icon: CircleCheck, look: 'text-status-ok' } : { text: 'Not checked', icon: ClipboardCheck, look: '' }
})
function showProblems() {
  problemsOpen.value = true
  void nextTick(() => document.getElementById('studio-problems')?.scrollIntoView({ block: 'center' }))
}
// ── Build with the assistant ─────────────────────────────────────────────────

const portalFeatures = usePortalFeatures()
const assistantOffered = computed(() => portalFeatures.shown('assistant') && (canEdit.value || outerEditable.value))
// Once a workflow holds something, its chat opens from the "..." menu.
const assistantEntry = ref<{ open: (sentence: string) => Promise<void> } | null>(null)
const chatOffered = computed(() => assistantAvailable.value && assistantOffered.value && showCanvas.value && !fresh.value)
const chatSubject = computed(() => {
  const id = studio.workflow.value?.workflow_id ?? stored.value?.automation_id
  return id ? `Workflow ${id}` : `New workflow ${studio.chatToken.value}`
})
const mayCopy = computed(() => isNew.value && canWrite.value && canEdit.value && !studio.model.value.steps.length && !plan.value.stages.length)
const fresh = computed(() => isNew.value && !studio.model.value.steps.length && !plan.value.stages.length && !studio.startsItself.value)
providePageContext(() => ({ kind: STUDIO_PAGE, title: title.value, details: { group: groupName.value, workflow: studio.workflow.value?.workflow_id ?? 'not saved yet' } }))
provideStudioBridge(studioBridge({
  studio,
  groupId: () => groupId.value,
  groupName: () => groupName.value,
  sessionEpoch: () => sessionEpoch.value,
  buckets: () => ({ state: choices.bucketState.value, names: choices.bucketNames.value }),
  workflows: () => ({ state: choices.workflowState.value, list: workflowChoices.value }),
  writable: () => canWrite.value && !removed.value,
  outer: () => outerEditable.value,
  tools: () => canEdit.value,
  applets: () => features.value.applets,
  problems: () => diagnostics.value.filter((entry) => entry.severity === 'error').map((entry) => entry.message),
  warnings: () => diagnostics.value.filter((entry) => entry.severity === 'warning').map((entry) => entry.message),
  approval: () => {
    if (!stored.value) return studio.workflow.value ? 'saved without starts of its own' : 'not saved yet'
    if (waitingFor(stored.value)) return 'waiting for approval'
    return stored.value.lifecycle === 'draft' ? 'not approved' : 'approved'
  },
}))

// A saved workflow that starts by itself runs by the rule of every page; tools alone open their launch page.
const runTarget = computed(() => {
  if (stored.value && !removed.value && !studio.dirty.value) {
    const lead = runLead(stored.value, access.value, features.value, '')
    return lead && lead.kind !== 'why' ? lead.to : null
  }
  return studio.workflow.value && !studio.dirty.value && studio.hasTools.value ? { name: 'workflow-launch', params: { workflowId: studio.workflow.value.workflow_id } } : null
})
</script>

<template>
  <div class="flex min-h-full flex-col">
    <PageHeader :icon="GitBranch" :title="title" :crumbs="crumbs" :docs="{ topic: 'compute-run', section: 'Set up the run' }">
      <template #actions>
        <AssistantEntry v-if="assistantOffered && showCanvas" ref="assistantEntry" :subject="chatSubject" :fresh="fresh" />
        <div class="flex flex-nowrap items-center gap-2">
          <!-- On a phone the rarer actions move into the "..." menu, so the rows fit. -->
          <!-- One blue button at a time: Run while everything is saved, else Save version. -->
          <Button v-if="runTarget" :variant="studio.dirty.value ? 'outline' : 'default'" size="sm" class="hidden sm:inline-flex" as-child>
            <RouterLink :to="runTarget"><Play class="size-3.5" /> Run</RouterLink>
          </Button>
          <!-- The icon of the button is the state of the check, so no other button moves; the list below says the rest. -->
          <Button variant="outline" size="sm" class="hidden sm:inline-flex" :disabled="studio.validating.value" :title="checkWord.text" data-check @click="check">
            <Spinner v-if="studio.validating.value" class="size-3.5" /><component :is="checkWord.icon" v-else class="size-3.5" :class="checkWord.look" /> Check<span class="sr-only">, {{ checkWord.text }}</span>
          </Button>
          <Button v-if="canWrite && !removed" size="sm" :disabled="studio.saving.value || !studio.dirty.value || (isNew && !groupId) || blocked" @click="save">
            <Spinner v-if="studio.saving.value" class="size-3.5" /><Save v-else class="size-3.5 max-sm:hidden" /> <span>Save<span class="max-sm:sr-only"> version</span></span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <IconButton label="More" variant="outline" size="icon-sm" :class="chatOffered || mayCopy || (isNew && canWrite) || (stored && (waitingFor(stored) || mayAsk || mayStop || mayGoOn || mayRemove)) ? '' : 'sm:hidden'"><Ellipsis class="size-4" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-56 p-1.5">
              <DropdownMenuItem v-if="canEdit && studio.canUndo.value" class="cursor-pointer sm:hidden" @click="studio.undo">Undo</DropdownMenuItem>
              <DropdownMenuItem v-if="canEdit && studio.canRedo.value" class="cursor-pointer sm:hidden" @click="studio.redo">Redo</DropdownMenuItem>
              <DropdownMenuItem v-if="runTarget" class="cursor-pointer sm:hidden" as-child><RouterLink :to="runTarget">Run</RouterLink></DropdownMenuItem>
              <DropdownMenuItem v-if="!studio.validating.value" class="cursor-pointer sm:hidden" @click="check">Check<component :is="checkWord.icon" class="ml-auto size-3.5" :class="checkWord.look" /></DropdownMenuItem>
              <template v-if="canWrite && canEdit && showCanvas">
                <DropdownMenuItem class="cursor-pointer sm:hidden" @click="addInput">Add input</DropdownMenuItem>
                <DropdownMenuItem class="cursor-pointer sm:hidden" @click="addOutput">Add output</DropdownMenuItem>
              </template>
              <DropdownMenuItem v-if="chatOffered" class="cursor-pointer" @click="assistantEntry?.open('')">Build with the assistant</DropdownMenuItem>
              <DropdownMenuItem v-if="mayCopy" class="cursor-pointer" @click="copyOpen = true"><Copy class="size-3.5 text-muted-foreground" /> From copy</DropdownMenuItem>
              <DropdownMenuSub v-if="isNew && canWrite">
                <DropdownMenuSubTrigger class="cursor-pointer">Language: {{ LANGUAGES.find((entry) => entry.value === studio.language.value)?.label }}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent class="p-1.5">
                  <DropdownMenuItem v-for="entry in LANGUAGES" :key="entry.value" class="cursor-pointer gap-2" :aria-current="entry.value === studio.language.value ? 'true' : undefined" @click="chooseLanguage(entry.value)">
                    <Check class="size-3.5" :class="entry.value === studio.language.value ? 'text-primary' : 'invisible'" aria-hidden="true" /> {{ entry.label }}
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem v-if="stored && waitingFor(stored)" class="cursor-pointer" @click="reviewOpen = true">{{ reviewWord }}</DropdownMenuItem>
              <DropdownMenuItem v-if="mayAsk" class="cursor-pointer" @click="act('request-approval')">Ask for approval</DropdownMenuItem>
              <DropdownMenuItem v-if="mayStop" class="cursor-pointer" @click="act('pause')">Pause</DropdownMenuItem>
              <DropdownMenuItem v-if="mayGoOn" class="cursor-pointer" @click="act('resume')">Resume</DropdownMenuItem>
              <DropdownMenuItem v-if="mayRemove" class="cursor-pointer text-destructive" @click="deleteOpen = true">Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
    </PageHeader>

    <div class="w-full flex-1 space-y-3 page-x py-6">
      <SectionSkeleton v-if="studio.loadState.value === 'loading'" />
      <ErrorPanel v-else-if="studio.loadState.value === 'error'" :message="studio.loadError.value || 'Workflow unavailable'" @retry="studio.reload" />
      <template v-else>
        <Notice v-if="isNew && !canWrite" tone="info" title="Read only">You can read workflows, but no group lets you create one.</Notice>

        <div v-if="stored" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-state-line>
          <Badge state :variant="PILL[workflowState(stored).tone] ?? 'secondary'" data-state>{{ workflowState(stored).label }}</Badge>
          <span>{{ stateLine }}</span>
          <span v-if="pauseText(stored)">{{ pauseText(stored) }}</span>
        </div>
        <Notice v-if="actError" tone="error">{{ actError }}</Notice>
        <Notice v-if="removed" tone="error">Workflow deleted. Previous runs remain.</Notice>
        <Notice v-else-if="featureOff" tone="warning" data-feature-off>
          {{ featureText('automations', offReason) }} Workflows still run with Run; triggers, conditions and steps after the tools are not available here.
        </Notice>
        <Notice v-else-if="studio.startsUnread.value" tone="info" data-starts-unread>This workflow starts by itself in its group. You cannot read its triggers, conditions and steps; you see its tools.</Notice>
        <Notice v-else-if="stored && !canWrite" tone="info">You may only read workflows of {{ groupName || 'this group' }}.</Notice>
        <Notice v-else-if="stored && waitingFor(stored)" tone="warning" data-waiting>
          {{ waitingFor(stored) === 'change' ? `Pending changes shown.${pauseText(stored) ? '' : ' Approved version still runs.'}` : 'Requires group admin approval to start' }}
          <Button variant="outline" size="sm" class="ml-2 h-7" @click="reviewOpen = true">{{ reviewWord }}</Button>
        </Notice>
        <Notice v-else-if="stored?.lifecycle === 'draft'" tone="info">
          Requires group admin approval to start
          <Button v-if="mayAsk" variant="outline" size="sm" class="ml-2 h-7" :disabled="acting" @click="act('request-approval')">Ask for approval</Button>
          <template v-else-if="canWrite && studio.dirty.value"> Save it, then ask for approval.</template>
        </Notice>
        <Notice v-else-if="!stored && studio.startsItself.value && showOuter" tone="info">Not saved yet. A workflow that starts by itself waits for a group admin to approve it, then runs under its own account.</Notice>
        <Notice v-if="newer" tone="info">
          It runs version {{ newer.pinned }} of its tools when it starts by itself. Version {{ newer.latest }} is newer.
          <Button v-if="outerEditable" variant="outline" size="sm" class="ml-2 h-7" @click="switchNewest">Use version {{ newer.latest }}</Button>
        </Notice>
        <Notice v-if="studio.copiedFrom.value" tone="info">A copy of {{ studio.copiedFrom.value }} is open. It is not saved yet and starts nothing until a group admin approves it. The approval and the runs of {{ studio.copiedFrom.value }} stay with it.</Notice>

        <Notice v-if="studio.restoredDraft.value" tone="info">Unsaved session edits restored</Notice>
        <Notice v-if="studio.saveError.value" :tone="studio.unconfirmed.value ? 'warning' : 'error'" :title="studio.unconfirmed.value ? 'Not confirmed' : 'Not saved'" data-save-error>
          {{ studio.saveError.value }}
          <Button v-if="studio.unconfirmed.value || studio.refusal.value?.kind === 'stale'" variant="outline" size="sm" class="ml-2 h-7" @click="studio.discardDraft(); studio.reload()">
            {{ studio.unconfirmed.value ? 'Look again' : 'Load saved version' }}
          </Button>
        </Notice>
        <Notice v-else-if="saveNote && !studio.dirty.value" tone="success">{{ saveNote }}</Notice>
        <Notice v-if="saveBlock" tone="warning" data-save-blocked>{{ saveBlock }}</Notice>
        <Notice v-if="wireNotice" :tone="wireNotice.tone" data-wire-notice>{{ wireNotice.text }}</Notice>
        <Notice v-if="!studio.editable.value && studio.workflow.value" tone="info">Import a new version to edit</Notice>

        <div class="flex min-h-0 gap-4">
          <aside v-if="partsShown" class="surface w-[264px] shrink-0 divide-y divide-border-subtle" aria-label="Tools">
            <ul v-if="canEdit" class="px-1 py-2">
              <li v-for="part in PORTS" :key="part.label">
                <button type="button" class="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted" :aria-label="`Add ${part.label.toLowerCase()}`" @click="part.add">
                  <component :is="part.icon" class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
                  <span class="flex-1 text-[13px] font-medium text-foreground">{{ part.label }}</span>
                  <Plus class="mr-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            </ul>
            <StudioParts
              v-if="outerEditable"
              :workflows="workflowChoices"
              :workflow-state="choices.workflowState.value"
              :applets="features.applets === true"
              @trigger="addTrigger"
              @condition="(kind: CheckKind) => (conditionForm = { kind, index: null, start: kind === 'starts' || kind === 'one_at_a_time' })"
              @stage="addStage"
            />
            <div v-if="canEdit" class="p-2">
              <ToolPalette :group-id="groupId" :editable="canEdit" @add="addTool" @extract="extractOpen = true" />
            </div>
          </aside>

          <!-- The canvas ends where the list of parts ends, whichever is taller. -->
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <OptionToggle :model-value="mode" :options="MODES" aria-label="View" @update:model-value="setMode" />
              <template v-if="canWrite && showCanvas">
              <Button v-if="(canEdit || outerEditable) && !partsShown" variant="outline" size="sm" @click="paletteOpen = true"><Plus class="size-3.5" /> Add part</Button>
              <template v-if="canEdit">
                <Button v-if="!partsShown" variant="outline" size="sm" class="max-sm:hidden" @click="addInput"><FileInput class="size-3.5" /> Add input</Button>
                <span v-if="failedSchemas.length" class="text-xs text-destructive">Could not read inputs for {{ failedSchemas.map((stage) => stage.name).join(', ') }}.
                  <Button variant="ghost" size="sm" @click="readSchemas">Retry</Button>
                </span>
                <DropdownMenu v-if="openPorts.length || stageInputs.length">
                  <DropdownMenuTrigger as-child>
                    <Button variant="outline" size="sm">Expose step inputs</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" class="max-h-80 w-72 overflow-y-auto p-1.5">
                    <DropdownMenuItem v-for="entry in openPorts" :key="`${entry.step}/${entry.port.name}`" class="cursor-pointer" @click="expose(entry.step, entry.port.name)">
                      <span class="font-mono">{{ entry.step }}/{{ entry.port.name }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem v-for="entry in stageInputs" :key="`${entry.stage} / ${entry.name}`" class="cursor-pointer" data-stage-input @click="askStageInput(entry.stage, entry.name)">
                      <span class="font-mono">{{ entry.stage }} / {{ entry.name }}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button v-if="!partsShown" variant="outline" size="sm" class="max-sm:hidden" @click="addOutput"><FileOutput class="size-3.5" /> Add output</Button>
              </template>
              <Button v-if="!studio.editable.value" variant="outline" size="sm" @click="extractOpen = true">Extract steps</Button>
              <Button v-if="outerEditable && studio.startsItself.value && studio.hasTools.value" variant="outline" size="sm" @click="stageForm = { stage: null, adding: false, own: plan.own }">Where results go</Button>
              <Select v-if="isNew && groupId !== activeGroupId" v-model="groupId" :options="groupOptions" label="Group" aria-label="Group" class="h-8 w-auto max-w-56 border-border bg-transparent text-xs shadow-none" />
              </template>
              <span v-if="canEdit" class="ml-auto hidden items-center gap-2 sm:flex">
                <IconButton label="Undo" variant="outline" size="icon-sm" :disabled="!studio.canUndo.value" @click="studio.undo"><Undo2 class="size-4" /></IconButton>
                <IconButton label="Redo" variant="outline" size="icon-sm" :disabled="!studio.canRedo.value" @click="studio.redo"><Redo2 class="size-4" /></IconButton>
              </span>
            </div>
            <div class="grid flex-1 gap-3" :class="[mode === 'split' ? 'grid-cols-2' : 'grid-cols-1', partsShown ? 'min-h-[560px]' : mode === 'split' ? 'h-[calc(100dvh-18rem)] min-h-[720px]' : 'h-[calc(100dvh-18rem)] min-h-[560px]']">
              <WorkflowDagCanvas
                v-if="showCanvas"
                :nodes="graph.nodes"
                :edges="graph.edges"
                :direction="graph.direction"
                :editable="canEdit"
                :accepts="accepts"
                :focus="focus"
                @connect="connectPorts"
                @configure="configure"
                @inspect="(edge: CanvasEdge) => { if (!edge.data?.outer) inspecting = edge }"
                @move="(id: string, position: { x: number; y: number }) => { if (id !== FIRST_TOOL) studio.moveNode(id, position) }"
                @layout="studio.layout"
                @room="studio.setRoom"
                @add="paletteOpen = true"
              />
              <!-- A saved workflow of triggers and steps alone holds no tool code to show. -->
              <p v-if="showCode && stored && !studio.hasTools.value" class="surface self-start px-4 py-3 text-sm text-muted-foreground" data-no-code>Triggers and steps in Visual only</p>
              <div v-else-if="showCode" class="min-h-0 min-w-0">
                <WorkflowCodeEditor
                  :files="codeFiles"
                  :active="codeActive"
                  :read-only="!canWrite || (!studio.editable.value && !isNew)"
                  :multi-file="!studio.editable.value"
                  :marks="marks"
                  :jump="jump"
                  @update:content="codeChanged"
                  @update:active="(path: string) => (studio.activeFile.value = path)"
                  @add-file="studio.addFile"
                />
              </div>
            </div>
            <DiagnosticsStrip
              v-model:open="problemsOpen"
              :diagnostics="diagnostics"
              :validating="studio.validating.value"
              :validate-error="studio.validateError.value"
              :checked="Boolean(studio.serverCheck.value)"
              @jump="jumpTo"
            />
            <StartsPanel
              v-if="showOuter && studio.startsItself.value"
              :plan="plan"
              :scope="nextScope"
              :effective="effective"
              :editable="outerEditable"
              :workflow-name="(id: string) => choices.workflowName(id)"
              :own-line="ownLine"
              :own-workflow="studio.workflow.value?.workflow_id ?? null"
              @change="limitsOpen = true"
            />
          </div>
        </div>
      </template>
    </div>

    <StepConfigDialog
      :open="Boolean(configuring)"
      :model="studio.model.value"
      :node-id="configuring"
      :edam="studio.edam.value"
      :formats="studio.formatList.value"
      :stage-inputs="stageInputs"
      :has-code="Boolean(codePlace)"
      @code="openCode"
      @update:open="(open: boolean) => { if (!open) configuring = null }"
      @apply="applyNode"
      @ask="askStageInput"
      @remove="studio.removeNode"
    />
    <GraphNodeDialog v-model:open="cardOpen" :has-code="Boolean(codePlace)" @code="openCode" :card="graph.nodes.find((node) => node.id === readCard)?.data ?? null" />
    <EdgeInspectorDialog
      :open="Boolean(inspecting)"
      :model="studio.model.value"
      :check="studio.check.value"
      :edge="inspecting"
      :editable="canEdit"
      :edam="studio.edam.value"
      @update:open="(open: boolean) => { if (!open) inspecting = null }"
      @apply="studio.apply"
    />
    <ToolPaletteDialog v-if="canEdit || outerEditable" v-model:open="paletteOpen" :group-id="groupId" :editable="canEdit" @add="addTool" @extract="extractOpen = true">
      <!-- Below 1024 px the column beside the canvas is gone, so its parts are added from here. -->
      <StudioParts
        v-if="outerEditable"
        :workflows="workflowChoices"
        :workflow-state="choices.workflowState.value"
        :applets="features.applets === true"
        @trigger="(kind) => { paletteOpen = false; addTrigger(kind) }"
        @condition="(kind: CheckKind) => { paletteOpen = false; conditionForm = { kind, index: null, start: kind === 'starts' || kind === 'one_at_a_time' } }"
        @stage="(kind, id) => { paletteOpen = false; addStage(kind, id) }"
      />
    </ToolPaletteDialog>
    <ToolExtractDialog
      v-model:open="extractOpen"
      :group-id="groupId || studio.workflow.value?.group_id || ''"
      :can-save="canWrite"
      :can-add="canEdit"
      :files="studio.editable.value ? undefined : studio.files.value"
      :language="studio.language.value"
      @add="addTool"
    />
    <DiscardDraftConfirm :open="confirmOpen" @keep="keepEditing" @discard="discard" />
    <TriggerDialog
      :open="formOpen === 'trigger'"
      :kind="triggerForm?.kind ?? 'manual'"
      :trigger="triggerForm && triggerForm.index !== null ? plan.triggers[triggerForm.index] ?? null : null"
      :editable="outerEditable"
      :group-id="groupId"
      :node-of="choices.nodeOf"
      @bucket="choices.remember"
      :workflows="workflowChoices"
      :outside="plan.outside"
      :removable="plan.triggers.length > 1"
      :now="now"
      :prompts="prompts"
      @update:open="(open: boolean) => { if (!open) formOpen = null }"
      @apply="applyTrigger"
      @remove="removeTrigger"
    />
    <ConditionDialog
      :open="formOpen === 'condition'"
      :kind="conditionForm?.kind ?? 'time_of_day'"
      :condition="conditionDraft"
      :editable="outerEditable"
      :others="otherConditions"
      :effective="effective"
      :now="now"
      @update:open="(open: boolean) => { if (!open) formOpen = null }"
      @apply="applyCondition"
      @remove="removeCondition"
    />
    <StageDialog
      :open="formOpen === 'stage'"
      :stage="stageForm?.stage ?? null"
      :adding="stageForm?.adding ?? false"
      :own="stageForm?.own ?? null"
      :plan="plan"
      :has-own="studio.hasTools.value"
      :editable="outerEditable"
      :group-id="groupId"
      :node-of="choices.nodeOf"
      :host="choices.host.value"
      @bucket="choices.remember"
      :workflows="workflowChoices"
      :own-inputs="studio.model.value.inputs"
      @update:open="(open: boolean) => { if (!open) formOpen = null }"
      @apply="applyStage"
      @apply-own="applyOwn"
      @remove="removeStage"
    />
    <LimitsDialog v-model:open="limitsOpen" :limits="combinedLimits" :effective="effective" :editable="outerEditable" @apply="applyLimits" />
    <NameDialog v-model:open="nameOpen" :name="studio.name.value || (studio.copiedFrom.value ? `Copy of ${studio.copiedFrom.value}` : '')" :description="studio.description.value" @save="named" />
    <CopyDialog v-model:open="copyOpen" :workflows="copyChoices" :state="copyState" :missing="choices.missingNodes.value" @choose="startCopy" />
    <ReviewDialog
      v-if="stored"
      v-model:open="reviewOpen"
      :automation="stored"
      :access="access"
      :features="features"
      :group-name="groupName"
      :names="names"
      @decided="reviewed"
    />
    <ConfirmDialog
      :open="deleteOpen"
      :title="`Delete ${stored?.name ?? 'this workflow'}`"
      description="It stops starting by itself and its triggers, conditions and steps are gone. Runs it started stay. Its tools stay a workflow you can run. It cannot be undone."
      confirm-label="Delete"
      :busy="acting"
      :error="actError"
      @update:open="(open: boolean) => (deleteOpen = open)"
      @confirm="remove"
    />
  </div>
</template>
