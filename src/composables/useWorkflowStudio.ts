// The workflow studio state: the model and its `.uwe.yaml` text in step, imported code, undo,
// the live check, the node's debounced `validate`, the session draft and saving. Async answers
// are bound to the session, the workflow and a request generation; an older one never lands.
import dagre from 'dagre'
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { apiErrorMessage } from '@/lib/api'
import {
  createWorkflow,
  createWorkflowVersion,
  getTool,
  getWorkflow,
  getWorkflowGraph,
  getWorkflowVersion,
  validateWorkflow,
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

export const VALIDATE_DELAY_MS = 800
const DRAFT_DELAY_MS = 400
// Snapshots kept for undo; older ones fall away so a long session stays within memory.
const HISTORY_LIMIT = 200
export const NODE_WIDTH = 260
export const NODE_HEIGHT = 120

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

export interface Position {
  x: number
  y: number
}

export interface StudioDiagnostic {
  key: string
  severity: 'error' | 'warning' | 'info'
  message: string
  node?: string
  edge?: string
  file?: string
  line?: number
  /** Where it came from: the YAML reader, the live check or the node. */
  source: 'text' | 'check' | 'node'
}

interface Snapshot {
  model: ComposedModel
  positions: Record<string, Position>
}

interface Draft {
  language: WorkflowLanguage
  name: string
  groupId: string
  text: string
  files: SourceFile[]
  savedText: string
  positions: Record<string, Position>
}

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
  }
}

/** Places nodes left to right in columns by their depth, as dagre lays them out. */
export function autoLayout(ids: readonly string[], edges: ReadonlyArray<{ from: string; to: string }>): Record<string, Position> {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'LR', nodesep: 40, ranksep: 90, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const id of ids) graph.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  for (const edge of edges) if (ids.includes(edge.from) && ids.includes(edge.to)) graph.setEdge(edge.from, edge.to)
  dagre.layout(graph)
  return Object.fromEntries(ids.map((id) => {
    const placed = graph.node(id)
    return [id, { x: Math.round((placed?.x ?? 0) - NODE_WIDTH / 2), y: Math.round((placed?.y ?? 0) - NODE_HEIGHT / 2) }]
  }))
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
}

export function useWorkflowStudio(options: StudioOptions) {
  const { sessionEpoch, userInfo } = useAruna()
  const language = ref<WorkflowLanguage>('uwe')
  const name = ref('workflow')
  const workflow = shallowRef<WorkflowSummary | null>(null)
  const baseVersion = ref<string | null>(null)
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const loadError = ref<string | null>(null)
  const model = shallowRef<ComposedModel>(blankModel())
  const positions = ref<Record<string, Position>>({})
  const text = ref(workflowText(model.value))
  const files = ref<SourceFile[]>([])
  const activeFile = ref('')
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
  const past = shallowRef<Snapshot[]>([])
  const future = shallowRef<Snapshot[]>([])

  let loadGeneration = 0
  let validateGeneration = 0
  let cardGeneration = 0
  let validateTimer: ReturnType<typeof setTimeout> | undefined
  let draftTimer: ReturnType<typeof setTimeout> | undefined
  let validateAbort: AbortController | null = null

  const editable = computed(() => language.value === 'uwe')
  const draftKey = computed(() => `aruna.workflow.draft:${userInfo.value?.user.user_id ?? ''}:${options.workflowId() ?? 'new'}`)
  const dirty = computed(() => (editable.value ? text.value !== savedText.value : JSON.stringify(files.value) !== savedFiles.value))
  const check = computed(() => checkModel(model.value))

  // ── Model and text in step ────────────────────────────────────────────────

  function snapshot(): Snapshot {
    return { model: model.value, positions: positions.value }
  }

  function placeNew(next: ComposedModel) {
    const ids = modelNodeIds(next)
    const missing = ids.filter((id) => !positions.value[id])
    if (!missing.length) return
    const laid = autoLayout(ids, modelWires(next))
    // Nodes the user placed keep their place; only new ones take the layout's.
    positions.value = { ...positions.value, ...Object.fromEntries(missing.map((id) => [id, laid[id]])) }
  }

  /** Puts a new model in place as one undo step, and writes its text. */
  function apply(next: ComposedModel) {
    past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
    future.value = []
    model.value = next
    placeNew(next)
    text.value = workflowText(next)
    syntaxError.value = null
    problems.value = []
    void loadCards()
  }

  function restore(target: Snapshot) {
    model.value = target.model
    positions.value = target.positions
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
    positions.value = { ...positions.value, [id]: position }
  }

  function layout() {
    past.value = [...past.value, snapshot()].slice(-HISTORY_LIMIT)
    positions.value = autoLayout(modelNodeIds(model.value), modelWires(model.value))
  }

  // ── Tool cards of the steps ───────────────────────────────────────────────

  async function loadCards() {
    const id = ++cardGeneration
    const epoch = sessionEpoch.value
    const missing = model.value.steps.filter((step) => !step.card && step.tool && step.version && !cards.value.has(`${step.tool}@${step.version}`))
    if (!missing.length) return
    try {
      const client = await nodeClientReady(null, epoch)
      const found = await Promise.all(missing.map((step) => getTool(step.tool, step.version, client).then(cardOf).catch(() => null)))
      if (id !== cardGeneration || epoch !== sessionEpoch.value) return
      const known = new Map(cards.value)
      for (const card of found) if (card) known.set(`${card.id}@${card.version}`, card)
      cards.value = known
      model.value = attachCards(model.value, [...known.values()])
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
        : { language: language.value, files: files.value, entrypoint: files.value[0]?.path, group_id: options.groupId.value || undefined }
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

  watch([text, files, name, positions], () => {
    clearTimeout(draftTimer)
    if (loadState.value !== 'ready') return
    draftTimer = setTimeout(() => {
      writeDraft(draftKey.value, dirty.value
        ? { language: language.value, name: name.value, groupId: options.groupId.value, text: text.value, files: files.value, savedText: savedText.value, positions: positions.value }
        : null)
    }, DRAFT_DELAY_MS)
  }, { deep: true })

  // ── Loading ───────────────────────────────────────────────────────────────

  // A reload of the same workflow keeps where the user placed its nodes.
  function reset(fresh: ComposedModel, freshText: string, kept: Record<string, Position> = {}) {
    model.value = fresh
    const ids = new Set(modelNodeIds(fresh))
    positions.value = Object.fromEntries(Object.entries(kept).filter(([id]) => ids.has(id)))
    text.value = freshText
    savedText.value = freshText
    files.value = []
    savedFiles.value = '[]'
    activeFile.value = ''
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
    // A draft made against another saved version is not laid over this one.
    if (!draft || draft.savedText !== savedText.value) return
    language.value = draft.language
    name.value = draft.name
    if (!options.groupId.value) options.groupId.value = draft.groupId
    files.value = draft.files
    activeFile.value = draft.files[0]?.path ?? ''
    if (draft.language === 'uwe') setText(draft.text)
    positions.value = { ...positions.value, ...draft.positions }
    past.value = []
    restoredDraft.value = true
  }

  async function load() {
    const id = ++loadGeneration
    const epoch = sessionEpoch.value
    const workflowId = options.workflowId()
    const kept = positions.value
    loadState.value = 'loading'
    loadError.value = null
    restoredDraft.value = false
    workflow.value = null
    baseVersion.value = null
    language.value = 'uwe'
    const fresh = blankModel('workflow')
    name.value = 'workflow'
    reset(fresh, workflowText(fresh))
    if (!workflowId) {
      takeDraft()
      loadState.value = 'ready'
      return
    }
    try {
      const client = await nodeClientReady(null, epoch)
      const summary = await getWorkflow(workflowId, client)
      if (id !== loadGeneration || epoch !== sessionEpoch.value) return
      workflow.value = summary
      name.value = summary.name
      language.value = summary.language
      if (!options.groupId.value) options.groupId.value = summary.group_id
      if (summary.latest_version) {
        const version = await getWorkflowVersion(workflowId, summary.latest_version, client)
        if (id !== loadGeneration || epoch !== sessionEpoch.value) return
        baseVersion.value = version.version
        if (version.uwe_yaml) {
          const read = readWorkflowText(version.uwe_yaml)
          reset(read.model, version.uwe_yaml, kept)
          problems.value = read.problems
          syntaxError.value = read.syntax ?? null
          language.value = 'uwe'
        } else {
          // Imported code lives in its source; its graph is shown, not edited here.
          const graph = await getWorkflowGraph(workflowId, version.version, client)
          if (id !== loadGeneration || epoch !== sessionEpoch.value) return
          serverGraph.value = graph
        }
      }
      takeDraft()
      loadState.value = 'ready'
      void loadCards()
    } catch (cause) {
      if (id !== loadGeneration) return
      loadError.value = apiErrorMessage(cause)
      loadState.value = 'error'
    }
  }

  watch([options.workflowId, sessionEpoch], () => void load(), { immediate: true })

  // ── Saving ────────────────────────────────────────────────────────────────

  /** Saves a version once; an unknown outcome is never sent again by itself. Answers the new workflow id. */
  async function save(message?: string): Promise<string | null> {
    if (saving.value) return null
    const epoch = sessionEpoch.value
    const workflowId = options.workflowId()
    saving.value = true
    saveError.value = null
    // The name of a new composed workflow is its `name` in the YAML too.
    const wanted = name.value.trim()
    if (editable.value && !workflowId && wanted && model.value.name !== wanted) {
      model.value = { ...model.value, name: wanted }
      text.value = workflowText(model.value)
    }
    const sentText = text.value
    const sentFiles = JSON.stringify(files.value)
    const source = editable.value
      ? { uwe_yaml: sentText }
      : { upload: { files: files.value, entrypoint: files.value[0]?.path ?? ENTRYPOINTS[language.value] } }
    try {
      const client = await nodeClientReady(null, epoch)
      const created = workflowId
        ? await createWorkflowVersion(workflowId, { ...source, ...(message ? { message } : {}) }, client)
        : await createWorkflow({ group_id: options.groupId.value, name: name.value.trim() || 'workflow', language: language.value, ...source }, client)
      if (epoch !== sessionEpoch.value) return null
      savedText.value = sentText
      savedFiles.value = sentFiles
      baseVersion.value = created.version
      writeDraft(draftKey.value, null)
      return created.workflow_id
    } catch (cause) {
      if (epoch === sessionEpoch.value) saveError.value = apiErrorMessage(cause)
      return null
    } finally {
      saving.value = false
    }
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
        file: diagnostic.file ?? undefined,
        line: diagnostic.line ?? undefined,
        source: 'node',
      })
    })
    return found
  })

  return {
    language,
    name,
    workflow,
    baseVersion,
    loadState,
    loadError,
    editable,
    model,
    positions,
    text,
    files,
    activeFile,
    syntaxError,
    problems,
    cards,
    check,
    serverCheck,
    serverGraph,
    validating,
    validateError,
    diagnostics,
    dirty,
    saving,
    saveError,
    restoredDraft,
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
