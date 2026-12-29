// The workflow studio state: the model and its `.uwe.yaml` text in step, imported code, the outer
// level (triggers, conditions, steps around the tools, limits), undo, the live check, the node's
// debounced `validate`, the session draft and saving. Async answers are bound to the session, the
// workflow and a request generation; an older one never lands.
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage } from '@/lib/api'
import {
  automationRefusal,
  createAutomation,
  getAutomation,
  listAutomations,
  saveWorkflowBundle,
  updateAutomation,
  type Automation,
  type AutomationRefusal,
} from '@/lib/api/automations'
import { CONDITIONS_ID, flowIds, flowWires, stageId, triggerId } from '@/lib/automations/flow'
import { stepSummary, triggerSummary } from '@/lib/automations/words'
import { conditionsCard, layGraph, lineCard, portCard, smallCard, type Direction, type GraphLayout, type Point as Position, type Size, type SizeOf } from '@/lib/workflows/graphLayout'
import { blankPlan, copyPlan, needsAutomation, planFrom, specFrom, type PathOf, type Plan } from '@/lib/automations/plan'
import { refusalText } from '@/lib/automations/refusals'
import {
  createWorkflow,
  createWorkflowVersion,
  getTool,
  getWorkflow,
  getVersionFiles,
  getWorkflowGraph,
  getWorkflowVersion,
  listEdamFormats,
  validateWorkflow,
  type EdamFormat,
  type SourceFile,
  type ToolSummary,
  type WorkflowCheck,
  type WorkflowGraph,
  type WorkflowLanguage,
  type WorkflowSummary,
} from '@/lib/api/workflows'
import {
  addInput as addModelInput,
  addOutput as addModelOutput,
  addStep,
  attachCards,
  blankModel,
  checkModel,
  connect,
  isInputNode,
  isOutputNode,
  readWorkflowText,
  removeNode as removeModelNode,
  workflowText,
  type ComposedModel,
  type ConnectRefusal,
  type End,
  type ToolCard,
} from '@/lib/workflows/composedModel'
import { emptyHierarchy, hierarchyFrom, type EdamHierarchy } from '@/lib/workflows/portCompat'

export const VALIDATE_DELAY_MS = 800
const DRAFT_DELAY_MS = 400
// Snapshots kept for undo; older ones fall away so a long session stays within memory.
const HISTORY_LIMIT = 200

/** The file a new workflow of each language starts with. */
export const ENTRYPOINTS: Record<WorkflowLanguage, string> = {
  uwe: 'workflow.uwe.yaml',
  nextflow: 'main.nf',
  snakemake: 'Snakefile',
  cwl: 'workflow.cwl',
  wdl: 'main.wdl',
  galaxy: 'workflow.ga',
  argo: 'workflow.yaml',
  wir: 'workflow.wir.json',
}

export interface StudioDiagnostic {
  key: string
  severity: 'error' | 'warning' | 'info'
  message: string
  node?: string
  edge?: string
  /** The field of the step the node's check names, such as `extra_args`. */
  field?: string
  file?: string
  line?: number
  /** Where it came from: the YAML reader, the live check or the node. */
  source: 'text' | 'check' | 'node'
}

interface Snapshot {
  model: ComposedModel
  positions: Record<string, Position>
  plan: Plan
  arranged: boolean
  direction: Direction
}

interface Draft {
  language: WorkflowLanguage
  name: string
  description?: string
  groupId: string
  text: string
  files: SourceFile[]
  savedText: string
  positions: Record<string, Position>
  plan?: Plan
  savedPlan?: string
  /** False while the graph stands as laid out by itself; absent in older drafts, which keep their places. */
  arranged?: boolean
  /** The reading direction the places belong to; absent in older drafts, which run to the right. */
  direction?: Direction
  /** The chat of "Build with the assistant" that belongs to this draft. */
  assistant?: string
}

/** How a save ended: saved, refused with plain words, or sent without an answer (never sent again). */
export type SaveResult =
  | { saved: 'tools' | 'workflow' | 'both' | 'starts'; workflowId: string | null; automationId: string | null }
  | null

/** A tool summary of the catalog as the canvas draws it. */
export function cardOf(tool: ToolSummary): ToolCard {
  return {
    id: tool.tool_id,
    version: tool.version,
    title: tool.title,
    language: tool.language ?? undefined,
    image: tool.image,
    workflow: tool.workflow,
    inputs: tool.inputs ?? [],
    outputs: tool.outputs ?? [],
    parameters: tool.parameters,
    // As uwe's runs_command: a nonblank executable and a container source or none (CWL tools are out).
    runsCommand: Boolean(tool.command?.base?.[0]?.trim()) && (!tool.language || tool.language === 'container'),
  }
}

/** Every card of the canvas: the outer level and the tools, with the wires between them. */
export function graphIds(model: ComposedModel, plan: Plan): string[] {
  return [...flowIds(plan), ...modelNodeIds(model)]
}

export function graphWires(model: ComposedModel, plan: Plan): Array<{ from: string; to: string }> {
  const wires = modelWires(model)
  return [...wires, ...flowWires(plan, { ids: modelNodeIds(model), wires })]
}

/** How large each card of the studio draws (cardSize of nodeData.ts), so the layout leaves room. */
export function studioSizes(model: ComposedModel, plan: Plan, room: number): SizeOf {
  const sizes = new Map<string, Size>()
  plan.triggers.forEach((trigger, index) => sizes.set(triggerId(index), trigger.kind === 'manual' ? smallCard('', room) : lineCard(triggerSummary(trigger, new Date()))))
  sizes.set(CONDITIONS_ID, conditionsCard(plan.conditions.items.length + plan.starts.length, plan.conditions.items.length > 1 || plan.conditions.mode === 'any'))
  for (const stage of plan.stages) sizes.set(stageId(stage.name), lineCard(stepSummary(stage)))
  for (const card of [...model.inputs, ...model.outputs]) sizes.set(card.id, smallCard(card.name, room))
  const steps = new Map(model.steps.map((step) => [step.id, step]))
  return (id, direction) => {
    const step = steps.get(id)
    if (!step) return sizes.get(id) ?? smallCard('', room)
    const used = (names: string[]) => [...new Set(names)]
    const inputs = step.card ? step.card.inputs.map((port) => port.name) : used(model.edges.filter((edge) => edge.to.node === id).map((edge) => edge.to.port))
    const outputs = step.card ? step.card.outputs.map((port) => port.name) : used(model.edges.filter((edge) => edge.from.node === id).map((edge) => edge.from.port))
    const marked = !step.card || step.settings.network === true || (step.settings.scatter !== undefined && step.settings.scatter !== 'none')
    return portCard(step.id, inputs, outputs, direction, room, marked ? 24 : 0)
  }
}

export function modelNodeIds(model: ComposedModel): string[] {
  return [...model.inputs.map((input) => input.id), ...model.steps.map((step) => step.id), ...model.outputs.map((output) => output.id)]
}

export function modelWires(model: ComposedModel): Array<{ from: string; to: string }> {
  return [
    ...model.edges.map((edge) => ({ from: edge.from.node, to: edge.to.node })),
    ...model.outputs.filter((output) => output.from).map((output) => ({ from: output.from!.node, to: output.id })),
  ]
}

const RANK = { error: 0, warning: 1, info: 2 } as const

/**
 * Each problem once: a step, its wire and the node's check say the same sentence about one step;
 * the first entry stays, with the worst severity and both places to jump to.
 */
export function uniqueProblems(found: readonly StudioDiagnostic[]): StudioDiagnostic[] {
  const kept = new Map<string, StudioDiagnostic>()
  for (const entry of found) {
    let message = entry.message
    for (const prefix of [entry.edge, entry.node]) if (prefix && message.startsWith(`${prefix}: `)) message = message.slice(prefix.length + 2)
    const step = entry.node ?? entry.edge?.split('->')[1]?.split('/')[0] ?? ''
    const key = `${step}\n${message}`
    const before = kept.get(key)
    if (!before) kept.set(key, { ...entry, message })
    else kept.set(key, { ...before, severity: RANK[entry.severity] < RANK[before.severity] ? entry.severity : before.severity, node: before.node ?? entry.node, edge: before.edge ?? entry.edge })
  }
  return [...kept.values()]
}

function readDraft(key: string): Draft | null {
  try {
    const stored = window.sessionStorage.getItem(key)
    const draft = stored ? (JSON.parse(stored) as Draft) : null
    return draft && typeof draft.text === 'string' && Array.isArray(draft.files) ? draft : null
  } catch {
    return null
  }
}

function writeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft))
    else window.sessionStorage.removeItem(key)
  } catch {
    // A private window keeps no draft; the open studio still holds it.
  }
}

export interface StudioOptions {
  /** The workflow to edit; null starts a new one. */
  workflowId: () => string | null
  /** The group a new workflow is saved in. */
  groupId: Ref<string>
  /** A workflow that starts by itself and runs no tools of its own, opened by its own id. */
  automationId?: () => string | null
  /** The node that hosts it, when the address says so. */
  node?: () => string | null
  /** A workflow to start from a copy of. */
  copyOf?: () => string | null
  /** An automation without a workflow of tools to start from a copy of, read on `node`. */
  copyAutomation?: () => string | null
  /** Whether triggers, conditions and later steps stand on the canvas and take room there. */
  outer?: Readonly<Ref<boolean>>
  /** Where scope paths of a bucket point; the page knows the buckets and their nodes. */
  pathOf?: () => PathOf
  /** Whether a form chose the node of a bucket. */
  picked?: (bucket: string) => boolean
}

/** The node that hosts a workflow's automation: the first realm node whose list of the group has it. */
async function findHost(groupId: string, workflowId: string, automationId: string, nodes: readonly string[], epoch: number): Promise<string | null> {
  const found = await Promise.all(nodes.map(async (node) => {
    try {
      const page = await listAutomations({ group_id: groupId, workflow_id: workflowId }, await nodeClientReady(node, epoch))
      return page.items.some((item) => item.automation_id === automationId) ? node : null
    } catch {
      return null
    }
  }))
  return found.find((node) => node !== null) ?? null
}

export function useWorkflowStudio(options: StudioOptions) {
  const { sessionEpoch, userInfo, realmInfo } = useAruna()
  const language = ref<WorkflowLanguage>('uwe')
  const name = ref('')
  const description = ref('')
  const plan = shallowRef<Plan>(blankPlan())
  const savedPlan = ref(JSON.stringify(plan.value))
  const automation = shallowRef<Automation | null>(null)
  /** What the stored scope holds: of the waiting change where there is one, as the plan on screen. */
  const storedScope = computed(() => {
    const loaded = automation.value?.pending?.spec ?? automation.value?.spec
    return loaded ? { ...loaded.scope, triggers: loaded.triggers } : undefined
  })
  const host = ref<string | null>(null)
  /** The version of the own tools the automation runs; null when it runs none yet. */
  const pinned = ref<number | null>(null)
  const refusal = shallowRef<AutomationRefusal | null>(null)
  const unconfirmed = ref(false)
  const copiedFrom = ref<string | null>(null)
  /** The workflow starts by itself, but this person cannot read how; its outer level is unknown. */
  const startsUnread = ref(false)
  const workflow = shallowRef<WorkflowSummary | null>(null)
  const baseVersion = ref<string | null>(null)
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const loadError = ref<string | null>(null)
  const model = shallowRef<ComposedModel>(blankModel())
  const positions = ref<Record<string, Position>>({})
  const text = ref(workflowText(model.value))
  const files = ref<SourceFile[]>([])
  const activeFile = ref('')
  // The file imported code starts from, as stored; empty takes the first file.
  const entrypoint = ref('')
  const entryOf = () => entrypoint.value || files.value[0]?.path
  const savedText = ref(text.value)
  const savedFiles = ref('[]')
  const syntaxError = ref<{ line: number; message: string } | null>(null)
  const problems = ref<string[]>([])
  const cards = shallowRef(new Map<string, ToolCard>())
  const serverCheck = shallowRef<WorkflowCheck | null>(null)
  const serverGraph = shallowRef<WorkflowGraph | null>(null)
  const validating = ref(false)
  const validateError = ref<string | null>(null)
  const saving = ref(false)
  const saveError = ref<string | null>(null)
  const restoredDraft = ref(false)
  /** Names the assistant's chat of a draft not saved yet; it is kept with the draft. */
  const chatToken = ref(Math.random().toString(36).slice(2, 10))
  const past = shallowRef<Snapshot[]>([])
  const future = shallowRef<Snapshot[]>([])

  let loadGeneration = 0
  let validateGeneration = 0
  let cardGeneration = 0
  let validateTimer: ReturnType<typeof setTimeout> | undefined
  let draftTimer: ReturnType<typeof setTimeout> | undefined
  let validateAbort: AbortController | null = null

  const editable = computed(() => language.value === 'uwe')
  const ownId = () => options.workflowId() ?? automation.value?.workflow_id ?? null
  const keyOf = (id: string) => `aruna.workflow.draft:${userInfo.value?.user.user_id ?? ''}:${id}`
  const draftKey = computed(() => {
    const id = options.workflowId() ?? (options.automationId?.() ? `a:${options.automationId()}` : options.copyOf?.() ? `copy:${options.copyOf()}` : options.copyAutomation?.() ? `copy:a:${options.copyAutomation()}` : 'new')
    return keyOf(id)
  })
  const toolsDirty = computed(() => (editable.value ? text.value !== savedText.value : JSON.stringify(files.value) !== savedFiles.value))
  const planDirty = computed(() => JSON.stringify(plan.value) !== savedPlan.value)
  const dirty = computed(() => toolsDirty.value || planDirty.value || Boolean(copiedFrom.value && !ownId() && !automation.value))
  /** Whether the workflow runs tools of its own: steps on the canvas, imported code, or a saved workflow. */
  const hasTools = computed(() => (editable.value ? model.value.steps.length > 0 : files.value.length > 0 || Boolean(ownId())))
  // The node refuses an output without a source, and without steps the tools are not saved at all,
  // so an unwired output blocks a save instead of being dropped.
  const unwiredOutputs = computed(() => (editable.value ? model.value.outputs.filter((output) => !output.from) : []))
  /** The node's second object is needed once anything besides one plain Manual trigger is set. */
  const startsItself = computed(() => Boolean(automation.value) || needsAutomation(plan.value))
  // The node's EDAM formats are the one list the check knows; until it answers, formats stay unchecked.
  const edam = shallowRef<EdamHierarchy>(emptyHierarchy)
  /** The node's list of formats to choose from; null while it is read or when it could not be. */
  const formatList = shallowRef<EdamFormat[] | null>(null)
  async function loadFormats(epoch: number) {
    formatList.value = null
    try {
      const client = await nodeClientReady(null, epoch)
      const rows: EdamFormat[] = []
      let cursor: string | undefined
      do {
        const page = await listEdamFormats({ cursor, limit: 500 }, client)
        rows.push(...page.items)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      if (epoch !== sessionEpoch.value) return
      edam.value = hierarchyFrom(rows.map((row) => [row.id, row.label, row.parents] as const))
      formatList.value = rows
    } catch {
      // Without the list, a format the check does not know is shown as unchecked.
    }
  }
  watch(sessionEpoch, (epoch) => void loadFormats(epoch), { immediate: true })
  const check = computed(() => checkModel(model.value, edam.value))

  // ── Model and text in step ────────────────────────────────────────────────

  function snapshot(): Snapshot {
    return { model: model.value, positions: positions.value, plan: plan.value, arranged, direction: flow.value.direction }
  }

  // The width the canvas shows at a readable zoom. While nobody moved a card the whole graph is laid
  // out for it again when the canvas or the graph changes; after that every card keeps its place.
  const room = ref(0)
  let arranged = false
  const drawn = (next: ComposedModel, outer: Plan) => (options.outer?.value === false
    ? { ids: modelNodeIds(next), wires: modelWires(next) }
    : { ids: graphIds(next, outer), wires: graphWires(next, outer) })
  const flow = shallowRef<Pick<GraphLayout, 'direction' | 'bends'>>({ direction: 'right', bends: {} })
  function lay(next: ComposedModel, outer: Plan) {
    const { ids, wires } = drawn(next, outer)
    const { places, ...rest } = layGraph(ids, wires, studioSizes(next, outer, room.value), room.value)
    positions.value = places
    flow.value = rest
  }
  function setRoom(width: number) {
    if (room.value === width) return
    room.value = width
    if (!arranged) lay(model.value, plan.value)
  }
  watch(() => options.outer?.value, () => placeNew(model.value))

  function placeNew(next: ComposedModel, outer: Plan = plan.value) {
    if (!arranged) {
      lay(next, outer)
      return
    }
    const { ids, wires } = drawn(next, outer)
    const missing = ids.filter((id) => !positions.value[id])
    if (!missing.length) return
    const { direction } = flow.value
    const sizeOf = studioSizes(next, outer, room.value)
    const laid = layGraph(ids, wires, sizeOf, room.value, direction)
    // Nodes the user placed keep their place; only new ones take the layout's, below any card there.
    const placed = { ...positions.value }
    for (const id of missing) {
      const size = sizeOf(id, direction)
      let spot = laid.places[id]!
      const under = (at: Position) => Object.keys(placed).find((other) => {
        const { x, y } = placed[other]!
        const taken = sizeOf(other, direction)
        return at.x < x + taken.width && x < at.x + size.width && at.y < y + taken.height && y < at.y + size.height
      })
      for (let other = under(spot); other; other = under(spot)) spot = { x: spot.x, y: placed[other]!.y + sizeOf(other, direction).height + 40 }
      placed[id] = spot
    }
    positions.value = placed
  }

  /** A renamed card keeps the place it had under its old ID. */
  function keepPlace(moved?: { from: string; to: string }) {
    const place = moved ? positions.value[moved.from] : undefined
    if (moved && place) positions.value = { ...Object.fromEntries(Object.entries(positions.value).filter(([id]) => id !== moved.from)), [moved.to]: place }
  }

  /** Puts a new model in place as one undo step, and writes its text; a node renamed as `moved` keeps its place. */
  function apply(next: ComposedModel, moved?: { from: string; to: string }) {
    past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
    future.value = []
    model.value = next
    keepPlace(moved)
    placeNew(next)
    text.value = workflowText(next)
    syntaxError.value = null
    problems.value = []
    void loadCards()
  }

  /** Puts a new outer level in place as one undo step. */
  function applyPlan(next: Plan, moved?: { from: string; to: string }) {
    past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
    future.value = []
    plan.value = next
    keepPlace(moved)
    placeNew(model.value, next)
  }

  /** Puts new tools and a new outer level in place together, as one undo step. */
  function applyDraft(nextModel: ComposedModel, nextPlan: Plan, moved?: { from: string; to: string }) {
    const before = snapshot()
    plan.value = nextPlan
    apply(nextModel, moved)
    past.value = [...past.value.slice(0, -1), before]
  }

  function restore(target: Snapshot) {
    model.value = target.model
    plan.value = target.plan
    arranged = target.arranged
    if (arranged) {
      positions.value = target.positions
      flow.value = { direction: target.direction, bends: {} }
    } else lay(target.model, target.plan)
    text.value = workflowText(target.model)
    syntaxError.value = null
  }

  function undo() {
    const previous = past.value[past.value.length - 1]
    if (!previous) return
    future.value = [snapshot(), ...future.value]
    past.value = past.value.slice(0, -1)
    restore(previous)
  }

  function redo() {
    const next = future.value[0]
    if (!next) return
    past.value = [...past.value, snapshot()]
    future.value = future.value.slice(1)
    restore(next)
  }

  /** The YAML text was edited: the graph follows it, and broken text keeps the last good graph. */
  function setText(value: string) {
    text.value = value
    const read = readWorkflowText(value)
    if (read.syntax) {
      syntaxError.value = read.syntax
      return
    }
    syntaxError.value = null
    problems.value = read.problems
    const next = attachCards(read.model, [...cards.value.values()])
    if (workflowText(next) !== workflowText(model.value)) {
      past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
      future.value = []
    }
    model.value = next
    placeNew(next)
    void loadCards()
  }

  function setFile(path: string, content: string) {
    files.value = files.value.map((file) => (file.path === path ? { ...file, content } : file))
  }

  function addFile(path: string) {
    const clean = path.trim()
    if (!clean || files.value.some((file) => file.path === clean)) return false
    files.value = [...files.value, { path: clean, content: '' }]
    activeFile.value = clean
    return true
  }

  /** Starts the code of another language; the visual model applies to `.uwe.yaml` only. */
  function setLanguage(next: WorkflowLanguage) {
    language.value = next
    if (next !== 'uwe' && !files.value.length) {
      files.value = [{ path: ENTRYPOINTS[next], content: '' }]
      activeFile.value = ENTRYPOINTS[next]
      entrypoint.value = ENTRYPOINTS[next]
    }
    serverGraph.value = null
  }

  // ── Edits from the canvas ─────────────────────────────────────────────────

  function addTool(tool: ToolSummary | ToolCard): string {
    const card = 'tool_id' in tool ? cardOf(tool) : tool
    cards.value = new Map(cards.value).set(`${card.id}@${card.version}`, card)
    const { model: next, id } = addStep(model.value, card)
    apply(next)
    return id
  }

  function connectPorts(from: End, to: End): ConnectRefusal | null {
    const answer = connect(model.value, from, to)
    if ('refused' in answer) return answer.refused
    apply(answer.model)
    return null
  }

  function removeNode(id: string) {
    apply(removeModelNode(model.value, id))
  }

  function addInput(inputName: string) {
    apply(addModelInput(model.value, inputName))
  }

  function addOutput(outputName: string) {
    apply(addModelOutput(model.value, outputName))
  }

  function moveNode(id: string, position: Position) {
    arranged = true
    flow.value = { direction: flow.value.direction, bends: {} }
    positions.value = { ...positions.value, [id]: position }
  }

  function layout() {
    past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
    arranged = false
    lay(model.value, plan.value)
  }

  // ── Tool cards of the steps ───────────────────────────────────────────────

  /** A tool brings its ports, so its card has another height: the layout is made again for it. */
  function withCards(known: ToolCard[]) {
    model.value = attachCards(model.value, known)
    placeNew(model.value)
  }

  async function loadCards() {
    const id = ++cardGeneration
    const epoch = sessionEpoch.value
    const missing = model.value.steps.filter((step) => !step.card && step.tool && step.version && !cards.value.has(`${step.tool}@${step.version}`))
    // A reloaded model takes the cards this session already knows.
    if (!missing.length) {
      if (model.value.steps.some((step) => !step.card)) withCards([...cards.value.values()])
      return
    }
    try {
      const client = await nodeClientReady(null, epoch)
      const found = await Promise.all(missing.map((step) => getTool(step.tool, step.version, client).then(cardOf).catch(() => null)))
      if (id !== cardGeneration || epoch !== sessionEpoch.value) return
      const known = new Map(cards.value)
      for (const card of found) if (card) known.set(`${card.id}@${card.version}`, card)
      cards.value = known
      withCards([...known.values()])
    } catch {
      // A step whose tool cannot be read stays an unknown tool; the check says so.
    }
  }

  // ── The node's check ──────────────────────────────────────────────────────

  function scheduleValidate() {
    clearTimeout(validateTimer)
    validateAbort?.abort()
    validateGeneration++
    validateTimer = setTimeout(() => void validate(), VALIDATE_DELAY_MS)
  }

  async function validate() {
    clearTimeout(validateTimer)
    validateAbort?.abort()
    const id = ++validateGeneration
    const epoch = sessionEpoch.value
    // Broken text and an empty workflow have nothing for the node to check yet.
    if (editable.value && (syntaxError.value || !model.value.steps.length)) {
      serverCheck.value = null
      validating.value = false
      return
    }
    if (!editable.value && !files.value.some((file) => file.content.trim())) {
      validating.value = false
      return
    }
    const active = new AbortController()
    validateAbort = active
    validating.value = true
    validateError.value = null
    try {
      const client = await nodeClientReady(null, epoch, active.signal)
      const body = editable.value
        ? { language: 'uwe' as const, uwe_yaml: text.value, group_id: options.groupId.value || undefined }
        : { language: language.value, files: files.value, entrypoint: entryOf(), group_id: options.groupId.value || undefined }
      const answer = await validateWorkflow(body, client, active.signal)
      if (id !== validateGeneration || epoch !== sessionEpoch.value) return
      serverCheck.value = answer.check
      serverGraph.value = answer.graph ?? null
    } catch (cause) {
      if (id !== validateGeneration || active.signal.aborted) return
      // The last answer stays, marked as not current by the failure.
      validateError.value = apiErrorMessage(cause)
    } finally {
      if (id === validateGeneration) validating.value = false
    }
  }

  watch([text, files, language], () => {
    serverCheck.value = null
    scheduleValidate()
  }, { deep: true })

  // ── The draft of this browser session ─────────────────────────────────────

  const draftNow = (): Draft | null => (dirty.value
    ? {
      language: language.value, name: name.value, description: description.value, groupId: options.groupId.value, text: text.value, files: files.value,
      savedText: savedText.value, positions: positions.value, plan: plan.value, savedPlan: savedPlan.value, arranged, direction: flow.value.direction, assistant: chatToken.value,
    }
    : null)
  watch([text, files, name, description, positions, plan], () => {
    clearTimeout(draftTimer)
    if (loadState.value !== 'ready') return
    draftTimer = setTimeout(() => writeDraft(draftKey.value, draftNow()), DRAFT_DELAY_MS)
  }, { deep: true })

  // ── Loading ───────────────────────────────────────────────────────────────

  // A reload of the same workflow keeps where the user placed its nodes.
  function reset(fresh: ComposedModel, freshText: string, kept: Record<string, Position> = {}, outer: Plan = blankPlan()) {
    model.value = fresh
    plan.value = outer
    savedPlan.value = JSON.stringify(outer)
    const ids = new Set(graphIds(fresh, outer))
    if (!Object.keys(kept).length) arranged = false
    positions.value = Object.fromEntries(Object.entries(kept).filter(([id]) => ids.has(id)))
    text.value = freshText
    savedText.value = freshText
    files.value = []
    savedFiles.value = '[]'
    activeFile.value = ''
    entrypoint.value = ''
    past.value = []
    future.value = []
    syntaxError.value = null
    problems.value = []
    serverCheck.value = null
    serverGraph.value = null
    placeNew(fresh)
  }

  function takeDraft() {
    const draft = readDraft(draftKey.value)
    // A draft made against another saved version is not laid over this one. Without tools only the
    // plan is saved, so the text says nothing then.
    const plain = Boolean(automation.value && !ownId())
    if (!draft || (!plain && draft.savedText !== savedText.value) || (draft.savedPlan ?? savedPlan.value) !== savedPlan.value) return
    language.value = draft.language
    name.value = draft.name
    description.value = draft.description ?? description.value
    if (draft.plan) plan.value = draft.plan
    if (draft.assistant) chatToken.value = draft.assistant
    if (!options.groupId.value) options.groupId.value = draft.groupId
    files.value = draft.files
    activeFile.value = draft.files[0]?.path ?? ''
    if (draft.language === 'uwe') setText(draft.text)
    positions.value = { ...positions.value, ...draft.positions }
    arranged = draft.arranged !== false
    if (arranged) flow.value = { direction: draft.direction ?? 'right', bends: {} }
    else lay(model.value, plan.value)
    past.value = []
    restoredDraft.value = true
  }

  // The automation of a workflow: its host from the address, or the realm node whose list holds it.
  // Null when no node lists it for this person, such as a reader of a public workflow of another group.
  async function readAutomation(automationId: string, groupId: string | null, workflowId: string | null, epoch: number): Promise<Automation | null> {
    let node = options.node?.() ?? null
    if (!node && groupId && workflowId) {
      const nodes = (realmInfo.value?.nodes ?? []).map((entry) => entry.node_id)
      node = await findHost(groupId, workflowId, automationId, nodes, epoch)
      if (!node) return null
    }
    const found = await getAutomation(automationId, await nodeClientReady(node, epoch))
    host.value = found.host_node || node
    return found
  }

  // The tools of one version: the model of `.uwe.yaml`, or imported code with the node's graph of it.
  async function readTools(workflowId: string, version: string, epoch: number, kept: Record<string, Position>, outer: Plan) {
    const client = await nodeClientReady(options.node?.() ?? null, epoch)
    const read = await getWorkflowVersion(workflowId, version, client)
    if (read.uwe_yaml) {
      const parsed = readWorkflowText(read.uwe_yaml)
      return { version: read.version, apply: () => {
        reset(parsed.model, read.uwe_yaml!, kept, outer)
        problems.value = parsed.problems
        syntaxError.value = parsed.syntax ?? null
        language.value = 'uwe'
      } }
    }
    // Imported code shows its stored files, as the workflow page's Code section does.
    const [graph, stored] = await Promise.all([
      getWorkflowGraph(workflowId, read.version, client),
      getVersionFiles(workflowId, read.version, client).catch((cause) => apiErrorMessage(cause)),
    ])
    return { version: read.version, apply: () => {
      reset(blankModel('workflow'), workflowText(blankModel('workflow')), kept, outer)
      serverGraph.value = graph
      if (typeof stored === 'string') {
        problems.value = [`The stored files could not be read. ${stored}`]
        return
      }
      files.value = stored.files.map(({ path, content, encoding }) => ({ path, content, encoding }))
      savedFiles.value = JSON.stringify(files.value)
      activeFile.value = stored.entrypoint
      entrypoint.value = stored.entrypoint
    } }
  }

  async function load() {
    const id = ++loadGeneration
    const epoch = sessionEpoch.value
    const workflowId = options.workflowId()
    const automationId = options.automationId?.() ?? null
    const copyOf = options.copyOf?.() ?? null
    const copyAutomation = options.copyAutomation?.() ?? null
    const kept = positions.value
    const current = () => id === loadGeneration && epoch === sessionEpoch.value
    loadState.value = 'loading'
    loadError.value = null
    restoredDraft.value = false
    refusal.value = null
    unconfirmed.value = false
    workflow.value = null
    automation.value = null
    host.value = null
    pinned.value = null
    baseVersion.value = null
    copiedFrom.value = null
    startsUnread.value = false
    language.value = 'uwe'
    const fresh = blankModel('workflow')
    name.value = ''
    description.value = ''
    reset(fresh, workflowText(fresh))
    try {
      if (!workflowId && !automationId) {
        if (copyOf || copyAutomation) await loadCopy({ workflow: copyOf, automation: copyAutomation }, epoch, current)
        if (!current()) return
        takeDraft()
        loadState.value = 'ready'
        // The tools of a copy are known tools of the catalog, as when its source opens.
        if (copyOf || copyAutomation) void loadCards()
        return
      }
      const client = await nodeClientReady(options.node?.() ?? null, epoch)
      let summary = workflowId ? await getWorkflow(workflowId, client) : null
      if (!current()) return
      const linked = automationId ?? summary?.automation_id ?? null
      const found = linked ? await readAutomation(linked, summary?.group_id ?? null, workflowId, epoch) : null
      if (!current()) return
      startsUnread.value = Boolean(linked) && !found
      if (!summary && found?.workflow_id) summary = await getWorkflow(found.workflow_id, client)
      if (!current()) return
      const own = summary?.workflow_id ?? null
      const read = found ? planFrom(found.pending?.spec ?? found.spec, own) : null
      const outer = read?.plan ?? blankPlan()
      workflow.value = summary
      automation.value = found
      pinned.value = read?.pinned ?? null
      name.value = found?.name ?? summary?.name ?? ''
      description.value = found?.description ?? summary?.description ?? ''
      language.value = summary?.language ?? 'uwe'
      if (!options.groupId.value) options.groupId.value = found?.group_id ?? summary?.group_id ?? ''
      const version = pinned.value !== null ? String(pinned.value) : summary?.latest_version ?? null
      if (summary && version) {
        const tools = await readTools(summary.workflow_id, version, epoch, kept, outer)
        if (!current()) return
        tools.apply()
        baseVersion.value = tools.version
      } else {
        reset(fresh, workflowText(fresh), kept, outer)
      }
      takeDraft()
      loadState.value = 'ready'
      void loadCards()
    } catch (cause) {
      if (id !== loadGeneration) return
      const refused = automationRefusal(cause)
      loadError.value = refused ? refusalText(refused, 'workflow') : apiErrorMessage(cause)
      loadState.value = 'error'
    }
  }

  // A copy keeps the tools, triggers, conditions, steps and limits; nobody approved it, so it starts nothing.
  async function loadCopy(source: { workflow: string | null; automation: string | null }, epoch: number, current: () => boolean) {
    const client = await nodeClientReady(options.node?.() ?? null, epoch)
    let summary = source.workflow ? await getWorkflow(source.workflow, client) : null
    if (!current()) return
    let found: Automation | null = null
    if (source.automation) found = await getAutomation(source.automation, client)
    else if (summary?.automation_id) found = await readAutomation(summary.automation_id, summary.group_id, summary.workflow_id, epoch).catch(() => null)
    if (!current()) return
    // An automation's own tools, where it has some that this person may read.
    if (!summary && found?.workflow_id) summary = await getWorkflow(found.workflow_id, client).catch(() => null)
    if (!current()) return
    const sourceId = summary?.workflow_id ?? null
    const read = found ? planFrom(found.pending?.spec ?? found.spec, sourceId) : null
    const outer = read ? copyPlan(read.plan) : blankPlan()
    host.value = null
    const version = read?.pinned != null ? String(read.pinned) : summary?.latest_version ?? null
    if (sourceId && version) {
      const versionRead = await getWorkflowVersion(sourceId, version, client)
      if (!current()) return
      if (versionRead.uwe_yaml) {
        const parsed = readWorkflowText(versionRead.uwe_yaml)
        reset(parsed.model, workflowText(blankModel('workflow')), {}, blankPlan())
        text.value = workflowText(parsed.model)
        problems.value = parsed.problems
        language.value = 'uwe'
      } else {
        // Imported code is copied with every stored file and its entrypoint, in its own language.
        const stored = await getVersionFiles(sourceId, versionRead.version, client)
        if (!current()) return
        language.value = summary?.language ?? 'uwe'
        files.value = stored.files.map(({ path, content, encoding }) => ({ path, content, encoding }))
        activeFile.value = stored.entrypoint
        entrypoint.value = stored.entrypoint
      }
    }
    plan.value = outer
    placeNew(model.value, outer)
    copiedFrom.value = found?.name ?? summary?.name ?? ''
  }

  watch([options.workflowId, () => options.automationId?.(), () => options.copyOf?.(), () => options.copyAutomation?.(), sessionEpoch], () => void load(), { immediate: true })
  // After a reload the account is known only later; its draft is taken then, before anything writes over it.
  watch(draftKey, () => {
    if (loadState.value === 'ready' && !dirty.value) takeDraft()
  })

  // ── Saving ────────────────────────────────────────────────────────────────

  function failed(cause: unknown, epoch: number) {
    if (epoch !== sessionEpoch.value) return
    const refused = automationRefusal(cause)
    // No answer of the node: the save may have happened, so it is never sent again by itself.
    if (!refused) {
      unconfirmed.value = true
      saveError.value = 'The node did not answer, so this save is not confirmed. Look again before you save once more.'
      return
    }
    refusal.value = refused
    saveError.value = refused.kind === 'stale'
      ? 'Someone changed this workflow since you opened it. Nothing was saved. Load the saved version to see their change.'
      : refusalText(refused, 'workflow')
  }

  /** The source of the tools as a save sends it. */
  function source() {
    return editable.value
      ? { uwe_yaml: text.value }
      : { upload: { files: files.value, entrypoint: entryOf() ?? ENTRYPOINTS[language.value] } }
  }

  function settleSaved(sentText: string, sentFiles: string, version: string | null, firstId: string | null) {
    savedText.value = sentText
    savedFiles.value = sentFiles
    if (version) baseVersion.value = version
    copiedFrom.value = null
    writeDraft(draftKey.value, null)
    // After a first save the page opens the stored workflow; later changes wait there as its draft.
    if (firstId) writeDraft(keyOf(firstId), draftNow())
  }

  /**
   * Saves once; an unknown outcome is never sent again by itself. Without anything but one plain
   * Manual trigger the tools are saved as a version, as before. Otherwise the tools and the outer
   * level are saved in one call (both or neither), or the outer level alone when there are no tools.
   */
  async function save(message?: string): Promise<SaveResult> {
    if (saving.value) return null
    if (unwiredOutputs.value.length) {
      saveError.value = `Wire or remove ${unwiredOutputs.value.map((output) => output.name).join(', ')} before you save.`
      return null
    }
    // The graph is older than broken text, so a save must not write the text anew from it.
    if (editable.value && syntaxError.value) {
      saveError.value = 'Fix listed errors before saving'
      return null
    }
    const epoch = sessionEpoch.value
    const workflowId = ownId()
    saving.value = true
    saveError.value = null
    refusal.value = null
    unconfirmed.value = false
    // The name of a new composed workflow is its `name` in the YAML too.
    const wanted = name.value.trim()
    if (editable.value && hasTools.value && !workflowId && wanted && model.value.name !== wanted) {
      model.value = { ...model.value, name: wanted }
      text.value = workflowText(model.value)
    }
    const sentText = text.value
    const sentFiles = JSON.stringify(files.value)
    const sentPlan = plan.value
    try {
      const stored = automation.value
      const tools = hasTools.value
      // A change to the tools alone keeps what a workflow that starts by itself runs until it is moved.
      const toolsOnly = Boolean(stored && workflowId && toolsDirty.value && !planDirty.value)
      if (!startsItself.value || toolsOnly) {
        const client = await nodeClientReady(options.node?.() ?? null, epoch)
        const created = workflowId
          ? await createWorkflowVersion(workflowId, { ...source(), ...(message ? { message } : {}) }, client)
          : await createWorkflow({ group_id: options.groupId.value, name: wanted || 'workflow', ...(description.value.trim() ? { description: description.value.trim() } : {}), language: language.value, ...source() }, client)
        if (epoch !== sessionEpoch.value) return null
        if (workflow.value) workflow.value = { ...workflow.value, latest_version: created.version }
        settleSaved(sentText, sentFiles, created.version, workflowId ? null : created.workflow_id)
        return { saved: toolsOnly ? 'tools' : 'workflow', workflowId: created.workflow_id, automationId: stored?.automation_id ?? null }
      }
      const client = await nodeClientReady(host.value ?? options.node?.() ?? null, epoch)
      const sendTools = tools && (toolsDirty.value || !workflowId)
      const spec = specFrom(sentPlan, {
        ownWorkflow: workflowId,
        ownVersion: sendTools ? (pinned.value ?? 0) : sentPlan.own.version ?? pinned.value ?? Number(baseVersion.value ?? 0),
        hasOwn: tools,
        pathOf: options.pathOf?.() ?? (() => null),
        picked: options.picked,
        kept: storedScope.value,
      })
      const identity = { name: wanted, description: description.value.trim() }
      if (!tools) {
        const answer = stored
          ? await updateAutomation(stored.automation_id, { expected_revision: stored.revision, ...identity, spec }, client)
          : await createAutomation({ group_id: options.groupId.value, ...identity, spec }, client)
        if (epoch !== sessionEpoch.value) return null
        takeAnswer(answer, null, sentPlan)
        settleSaved(sentText, sentFiles, null, stored ? null : `a:${answer.automation_id}`)
        return { saved: 'starts', workflowId: null, automationId: answer.automation_id }
      }
      const answer = await saveWorkflowBundle({
        group_id: options.groupId.value,
        workflow: {
          // One stored workflow has one name: a rename reaches the workflow of tools too.
          ...(workflowId ? { workflow_id: workflowId, ...(wanted ? { name: wanted } : {}), description: identity.description || null } : { name: wanted, description: identity.description || null, language: language.value }),
          ...(message ? { message } : {}),
          ...(sendTools ? { source: source() } : {}),
        },
        automation: { ...(stored ? { automation_id: stored.automation_id, expected_revision: stored.revision } : {}), ...identity, spec, pin_version: true },
      }, client)
      if (epoch !== sessionEpoch.value) return null
      workflow.value = { ...answer.workflow }
      takeAnswer(answer.automation, answer.workflow.workflow_id, sentPlan)
      settleSaved(sentText, sentFiles, answer.version?.version ?? null, workflowId ? null : answer.workflow.workflow_id)
      return { saved: 'both', workflowId: answer.workflow.workflow_id, automationId: answer.automation.automation_id }
    } catch (cause) {
      failed(cause, epoch)
      return null
    } finally {
      saving.value = false
    }
  }

  /** Keeps the node's answer: its revision is the next expected one, its spec the saved plan. */
  function takeAnswer(answer: Automation, workflowId: string | null, sent = plan.value) {
    automation.value = answer
    host.value = answer.host_node || host.value
    const read = planFrom(answer.pending?.spec ?? answer.spec, workflowId ?? answer.workflow_id)
    pinned.value = read.pinned
    const kept = positions.value
    // A plan changed since it was sent stays, and runs the version of the tools the answer names.
    plan.value = plan.value === sent ? read.plan : { ...plan.value, own: { ...plan.value.own, version: read.plan.own.version } }
    savedPlan.value = JSON.stringify(read.plan)
    positions.value = kept
    placeNew(model.value, plan.value)
  }

  /** Shows the newest version of the tools and lets the outer level run it; saving that waits for approval. */
  async function useNewest() {
    const workflowId = ownId()
    const latest = workflow.value?.latest_version
    if (!workflowId || !latest) return
    const epoch = sessionEpoch.value
    const id = ++loadGeneration
    const beforeText = text.value
    const beforeFiles = JSON.stringify(files.value)
    try {
      const tools = await readTools(workflowId, latest, epoch, positions.value, plan.value)
      if (id !== loadGeneration || epoch !== sessionEpoch.value || text.value !== beforeText || JSON.stringify(files.value) !== beforeFiles) return
      // Inputs renamed in the discarded tools get their saved values back, unless those name a step
      // that has another name by now.
      const saved = (JSON.parse(savedPlan.value) as Plan).own
      const steps = new Set(plan.value.stages.map((stage) => stage.name))
      const known = [...saved.values_json.matchAll(/\{\{\s*stages\.([\w-]+)\./g)].every(([, name]) => steps.has(name!))
      const outer = toolsDirty.value && known
        ? { ...plan.value, own: { ...plan.value.own, values_json: saved.values_json, inputs_json: saved.inputs_json } }
        : plan.value
      tools.apply()
      baseVersion.value = tools.version
      savedPlan.value = JSON.stringify(outer)
      plan.value = { ...outer, own: { ...outer.own, version: Number(latest) } }
      void loadCards()
    } catch (cause) {
      if (id === loadGeneration) saveError.value = apiErrorMessage(cause)
    }
  }

  /** A pause, resume, request or decision answered elsewhere on the page: keep its record. */
  function keepAutomation(answer: Automation) {
    if (answer.automation_id !== automation.value?.automation_id) return
    const editing = planDirty.value
    automation.value = answer
    // Unsaved edits stay; the next save then meets the newer revision.
    if (!editing) takeAnswer(answer, ownId())
  }

  /** Forgets the unsaved changes of this session. */
  function discardDraft() {
    writeDraft(draftKey.value, null)
    restoredDraft.value = false
  }

  onScopeDispose(() => {
    loadGeneration++
    validateGeneration++
    cardGeneration++
    validateAbort?.abort()
    clearTimeout(validateTimer)
    clearTimeout(draftTimer)
  })

  // ── Diagnostics ───────────────────────────────────────────────────────────

  const diagnostics = computed<StudioDiagnostic[]>(() => {
    const found: StudioDiagnostic[] = []
    if (editable.value && syntaxError.value) {
      found.push({ key: 'syntax', severity: 'error', message: syntaxError.value.message, line: syntaxError.value.line, file: ENTRYPOINTS.uwe, source: 'text' })
    }
    problems.value.forEach((message, index) => found.push({ key: `problem:${index}`, severity: 'error', message, source: 'text' }))
    if (editable.value) {
      for (const node of check.value.graph.nodes.values()) {
        node.findings.forEach((finding, index) => {
          if (finding.fit === 'fits') return
          found.push({ key: `node:${node.id}:${index}`, severity: finding.fit === 'does_not_fit' ? 'error' : 'warning', message: `${node.id}: ${finding.reason}`, node: node.id, source: 'check' })
        })
      }
      for (const output of unwiredOutputs.value) {
        const message = model.value.steps.length
          ? `Output ${output.name} is not wired to a step. Wire it or remove it before you save.`
          : `Output ${output.name} has no step to publish. Add a step and wire it, or remove the output.`
        found.push({ key: `output:${output.id}`, severity: 'error', message, node: output.id, source: 'check' })
      }
      for (const [edge, result] of check.value.edges) {
        result.findings.forEach((finding, index) => {
          if (finding.fit === 'fits') return
          found.push({ key: `edge:${edge}:${index}`, severity: finding.fit === 'does_not_fit' ? 'error' : 'warning', message: finding.reason, edge, source: 'check' })
        })
      }
    }
    serverCheck.value?.diagnostics.forEach((diagnostic, index) => {
      found.push({
        key: `server:${index}`,
        severity: diagnostic.severity,
        message: diagnostic.message,
        node: diagnostic.node ?? undefined,
        edge: diagnostic.edge ?? undefined,
        field: diagnostic.code ?? undefined,
        file: diagnostic.file ?? undefined,
        line: diagnostic.line ?? undefined,
        source: 'node',
      })
    })
    return uniqueProblems(found)
  })

  return {
    language,
    name,
    description,
    plan,
    automation,
    storedScope,
    host,
    pinned,
    refusal,
    unconfirmed,
    copiedFrom,
    startsUnread,
    hasTools,
    unwiredOutputs,
    startsItself,
    toolsDirty,
    planDirty,
    applyPlan,
    applyDraft,
    keepAutomation,
    useNewest,
    workflow,
    baseVersion,
    loadState,
    loadError,
    editable,
    model,
    positions,
    flow,
    room,
    setRoom,
    text,
    files,
    activeFile,
    syntaxError,
    problems,
    cards,
    check,
    edam,
    formatList,
    serverCheck,
    serverGraph,
    validating,
    validateError,
    diagnostics,
    dirty,
    saving,
    saveError,
    restoredDraft,
    chatToken,
    canUndo: computed(() => past.value.length > 0),
    canRedo: computed(() => future.value.length > 0),
    undo,
    redo,
    apply,
    setText,
    setFile,
    addFile,
    setLanguage,
    addTool,
    connectPorts,
    removeNode,
    addInput,
    addOutput,
    moveNode,
    layout,
    validate,
    save,
    discardDraft,
    reload: load,
    isInputNode,
    isOutputNode,
  }
}

export type WorkflowStudio = ReturnType<typeof useWorkflowStudio>
