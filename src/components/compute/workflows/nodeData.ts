// The nodes and edges the workflow canvas draws: from the studio's model with its live check,
// or from the node's graph preview of imported code. Handles are named `in:<port>` and
// `out:<port>`, so a drawn wire names the ports it joins.
import type { WorkflowGraph, WorkflowRunState, WorkflowStepSummary } from '@/lib/api/workflows'
import {
  isInputNode,
  type ComposedModel,
  type ModelCheck,
} from '@/lib/workflows/composedModel'
import { formatLabel, parseKind, type Cardinality, type Fit, type Flow, type PortKind } from '@/lib/workflows/portCompat'
import type { AutomationStage, CheckKind, StageWhen, TriggerKind } from '@/lib/api/automations'
import { CONDITIONS_ID, flowWires, stageId, triggerId, type ToolGraph } from '@/lib/automations/flow'
import { holdsNow, OWN, type Plan } from '@/lib/automations/plan'
import { conditionsCard, layGraph, lineCard, portCard, smallCard, wireKey, type Direction, type GraphLayout, type Point, type Size } from '@/lib/workflows/graphLayout'
import { CONDITION_NAMES, conditionSummary, limitConditionText, STEP_NAMES, stepSummary, TRIGGER_NAMES, triggerSummary, type Names } from '@/lib/automations/words'

export interface PortView {
  name: string
  kind: PortKind
  /** `file`, `directory` or the value type. */
  kindLabel: string
  cardinality: Cardinality
  formats: string[]
  formatLabels: string[]
  required: boolean
}

export interface StepNodeData {
  kind: 'step' | 'subworkflow'
  id: string
  title: string
  tool: string
  version: string
  language?: string
  inputs: PortView[]
  outputs: PortView[]
  scatter: boolean
  /** Runs without network, so its results come from the cache when the inputs repeat; null when not known. */
  cached: boolean | null
  fit: Fit
  unknownTool: boolean
  editable: boolean
  /** Names its ports, so wires can be drawn between them; a graph to read joins whole cards. */
  ports: boolean
  /** Starts and later steps wire into this card. */
  flow?: boolean
}

export interface InputNodeData {
  kind: 'input'
  id: string
  name: string
  port: PortView
  editable: boolean
  flow?: boolean
  /** The names of inputs that share this card, as no step on the graph reads them. */
  others?: string[]
}

export interface OutputNodeData {
  kind: 'output'
  id: string
  name: string
  connected: boolean
  editable: boolean
  flow?: boolean
}

/** The live state of a step or task on the run graph; `cached` succeeded from the cache. */
export type RunNodeState = 'queued' | 'running' | 'succeeded' | 'cached' | 'failed' | 'cancelled' | 'unknown'

export interface RunStepNodeData {
  kind: 'run-step'
  id: string
  step: string
  title: string
  tool: string
  state: RunNodeState
  scatter: boolean
  /** A wide scatter drawn as one card; its tasks open in the Tasks view. */
  folded: boolean
  /** Tasks of the step; null while a scatter's width is unknown. */
  total: number | null
  counts: Partial<Record<WorkflowRunState | 'cached', number>>
  /** The one task this card stands for, when it is one. */
  taskId: string | null
  index: number | null
  nodeId: string | null
}

/** The open end of a new workflow: a button that adds its first tool. */
export interface AddNodeData {
  kind: 'add'
  id: string
}

export type CanvasNodeData = AddNodeData | StepNodeData | InputNodeData | OutputNodeData | RunStepNodeData | OuterNodeData

export interface CanvasNode {
  id: string
  /** Own names, so Vue Flow's built-in `input` and `output` nodes never take over. */
  type: 'wf-input' | 'wf-step' | 'wf-subworkflow' | 'wf-output' | 'wf-run-step' | 'wf-trigger' | 'wf-conditions' | 'wf-stage' | 'wf-add'
  position: Point
  style?: { width: string; minHeight: string }
  data: CanvasNodeData
}

export interface CanvasEdge {
  id: string
  source: string
  target: string
  sourceHandle: string
  targetHandle: string
  class: string
  label?: string
  /**
   * The model wire, or the workflow output this wire feeds; `outer` marks a start or a later step.
   * `bends` lead the wire past the cards between its ends.
   */
  data: { wire: string | null; output: string | null; flow: Flow; fit: Fit; outer?: boolean; bends?: Point[] }
}

export interface CanvasGraph {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

const ORIGIN: Point = { x: 0, y: 0 }
export const handleIn = (port: string) => `in:${port}`
/** The handles a start and a later step wire into; no port of a tool has them. */
export const FLOW_IN = 'flow-in'
export const FLOW_OUT = 'flow-out'
export const handleOut = (port: string) => `out:${port}`
export const portOf = (handle: string | null | undefined) => (handle ?? '').replace(/^(in|out):/, '')

export function kindLabel(kind: PortKind): string {
  return typeof kind === 'string' ? kind : kind.value
}

function portView(port: { name: string; kind: PortKind; cardinality?: Cardinality; formats?: string[]; required?: boolean }): PortView {
  const formats = port.formats ?? []
  return {
    name: port.name,
    kind: port.kind,
    kindLabel: kindLabel(port.kind),
    cardinality: port.cardinality ?? 'one',
    formats,
    formatLabels: formats.map((format) => formatLabel(format)),
    required: port.required !== false,
  }
}

/** The classes of a wire: dashed when it maps over a list, amber when unknown, red when it does not fit. */
export function edgeClass(flow: Flow, fit: Fit): string {
  return ['wf-edge', flow === 'scatter' ? 'is-scatter' : flow === 'gather' ? 'is-gather' : '', fit === 'unknown' ? 'is-unknown' : fit === 'does_not_fit' ? 'is-bad' : '']
    .filter(Boolean)
    .join(' ')
}

export function studioGraph(
  model: ComposedModel,
  check: ModelCheck,
  editable: boolean,
): CanvasGraph {
  const nodes: CanvasNode[] = [
    ...model.inputs.map((input): CanvasNode => ({
      id: input.id,
      type: 'wf-input',
      position: ORIGIN,
      data: {
        kind: 'input',
        id: input.id,
        name: input.name,
        port: portView({ name: input.name, kind: parseKind(input.type), cardinality: input.pair ? 'pair' : input.list ? 'list' : 'one', formats: input.formats }),
        editable,
      },
    })),
    ...model.steps.map((step): CanvasNode => {
      const result = check.graph.nodes.get(step.id)
      const kind = step.card?.workflow ? 'subworkflow' : 'step'
      return {
        id: step.id,
        type: kind === 'subworkflow' ? 'wf-subworkflow' : 'wf-step',
        position: ORIGIN,
        data: {
          kind,
          id: step.id,
          title: step.id,
          tool: step.card?.title ?? step.tool,
          version: step.version,
          language: step.card?.language,
          inputs: (step.card?.inputs ?? []).map(portView),
          // An unknown tool still shows the ports its wires name.
          outputs: step.card ? step.card.outputs.map((port) => portView({ ...port, formats: 'format' in port && port.format && 'terms' in port.format ? port.format.terms : [] }))
            : [...new Set(model.edges.filter((edge) => edge.from.node === step.id).map((edge) => edge.from.port))].map((name) => portView({ name, kind: 'file' })),
          scatter: Boolean(result?.scatter) || (step.settings.scatter !== undefined && step.settings.scatter !== 'none'),
          cached: step.settings.network !== true,
          fit: result?.fit ?? 'fits',
          unknownTool: !step.card,
          editable,
          ports: true,
        },
      }
    }),
    ...model.outputs.map((output): CanvasNode => ({
      id: output.id,
      type: 'wf-output',
      position: ORIGIN,
      data: { kind: 'output', id: output.id, name: output.name, connected: Boolean(output.from), editable },
    })),
  ]
  // Wires into an unknown tool name ports the card does not list; they are drawn on the fly.
  for (const node of nodes) {
    if (node.data.kind !== 'step' && node.data.kind !== 'subworkflow') continue
    const data = node.data
    if (!data.unknownTool) continue
    data.inputs = [...new Set(model.edges.filter((edge) => edge.to.node === data.id).map((edge) => edge.to.port))].map((name) => portView({ name, kind: 'file' }))
  }
  const edges: CanvasEdge[] = model.edges.map((edge) => {
    const result = check.edges.get(edge.id)
    const flow = result?.flow ?? 'plain'
    const fit = result?.fit ?? (isInputNode(edge.from.node) ? 'fits' : 'unknown')
    return {
      id: edge.id,
      source: edge.from.node,
      target: edge.to.node,
      sourceHandle: handleOut(edge.from.port),
      targetHandle: handleIn(edge.to.port),
      class: edgeClass(flow, fit),
      data: { wire: edge.id, output: null, flow, fit },
    }
  })
  for (const output of model.outputs) {
    if (!output.from) continue
    edges.push({
      id: `${output.from.node}/${output.from.port}->${output.id}`,
      source: output.from.node,
      target: output.id,
      sourceHandle: handleOut(output.from.port),
      targetHandle: handleIn(output.name),
      class: edgeClass('plain', 'fits'),
      data: { wire: null, output: output.name, flow: 'plain', fit: 'fits' },
    })
  }
  return { nodes, edges }
}

/** The node's graph of saved or imported code, to read: whole cards joined by one wire each. */
export function previewGraph(graph: WorkflowGraph): CanvasGraph {
  const nodes = graph.nodes.map((node): CanvasNode => {
    if (node.kind === 'input') {
      const port = node.outputs?.[0] ?? { name: node.label, kind: 'file' as const }
      return { id: node.id, type: 'wf-input', position: ORIGIN, data: { kind: 'input', id: node.id, name: node.label, port: portView({ ...port, name: node.id }), editable: false } }
    }
    if (node.kind === 'output') {
      return { id: node.id, type: 'wf-output', position: ORIGIN, data: { kind: 'output', id: node.id, name: node.label, connected: true, editable: false } }
    }
    const kind = node.kind === 'subworkflow' ? 'subworkflow' : 'step'
    const ports = (names: string[]) => [...new Set(names)].map((name) => portView({ name, kind: 'file' }))
    return {
      id: node.id,
      type: kind === 'subworkflow' ? 'wf-subworkflow' : 'wf-step',
      position: ORIGIN,
      data: {
        kind,
        id: node.id,
        title: node.label,
        tool: node.tool ?? node.label,
        version: node.version ?? '',
        language: node.language ?? undefined,
        inputs: node.inputs?.map(portView) ?? ports(graph.edges.filter((edge) => edge.to.node === node.id).map((edge) => edge.to.port)),
        outputs: node.outputs?.map((port) => portView({ ...port, formats: port.format && 'terms' in port.format ? port.format.terms : [] }))
          ?? ports(graph.edges.filter((edge) => edge.from.node === node.id).map((edge) => edge.from.port)),
        scatter: node.scatter === true,
        cached: node.cache ? node.cache === 'deterministic' : null,
        fit: 'fits',
        unknownTool: false,
        editable: false,
        ports: false,
      },
    }
  })
  const kinds = new Map(graph.nodes.map((node) => [node.id, node]))
  const edges = new Map<string, CanvasEdge>()
  const worst: Fit[] = ['fits', 'unknown', 'does_not_fit']
  for (const edge of graph.edges) {
    const id = wireKey(edge.from.node, edge.to.node)
    const before = edges.get(id)?.data
    const flow: Flow = edge.scatter || before?.flow === 'scatter' ? 'scatter' : 'plain'
    const fit = worst[Math.max(worst.indexOf(edge.fit ?? 'fits'), worst.indexOf(before?.fit ?? 'fits'))]!
    const target = kinds.get(edge.to.node)
    edges.set(id, {
      id,
      source: edge.from.node,
      target: edge.to.node,
      sourceHandle: kinds.get(edge.from.node)?.kind === 'input' ? handleOut(edge.from.node) : RUN_OUT,
      targetHandle: target?.kind === 'output' ? handleIn(target.label) : RUN_IN,
      class: edgeClass(flow, fit),
      data: { wire: null, output: null, flow, fit },
    })
  }
  return { nodes, edges: [...edges.values()] }
}

/** A scatter with more tasks than this is drawn as one card, so the canvas stays light. */
export const FOLD_LIMIT = 5

export const RUN_IN = handleIn('run')
export const RUN_OUT = handleOut('run')

export function runNodeState(state: WorkflowRunState | undefined, cached = false): RunNodeState {
  switch (state) {
    case 'succeeded':
      return cached ? 'cached' : 'succeeded'
    case 'running':
    case 'cancelling':
    case 'planning':
      return 'running'
    case 'queued':
    case 'failed':
    case 'cancelled':
      return state
    default:
      return 'unknown'
  }
}

/**
 * The graph of a run: one card per step, a card per task for a small scatter whose tasks are
 * known, and one folded card for a scatter wider than FOLD_LIMIT.
 */
export function runGraph(graph: WorkflowGraph, steps: readonly WorkflowStepSummary[]): CanvasGraph {
  const summaries = new Map(steps.map((summary) => [summary.step, summary]))
  // One node for every step is named above the graph; the cards then keep to the state.
  const oneNode = new Set(steps.map((summary) => summary.node_id ?? null)).size === 1
  // The canvas ids each graph node becomes: a step of a small scatter becomes its tasks.
  const ids = new Map<string, string[]>()
  const nodes: CanvasNode[] = []
  // Inputs that feed no step the graph shows stand in one card, so they never spread the picture.
  const loose = graph.nodes.filter((node) => node.kind === 'input' && !graph.edges.some((edge) => edge.from.node === node.id))
  for (const node of graph.nodes) {
    if (loose.length > 1 && loose.includes(node)) continue
    if (node.kind === 'input' || node.kind === 'output') {
      const drawn = previewGraph({ nodes: [node], edges: [], complete: true }).nodes[0]
      nodes.push(drawn)
      ids.set(node.id, [node.id])
      continue
    }
    const summary = summaries.get(node.id)
    const total = summary?.total ?? summary?.tasks?.length ?? null
    const scatter = node.scatter === true || (total !== null && total > 1)
    const folded = scatter && (total === null || total > FOLD_LIMIT || !summary?.tasks?.length)
    const base = {
      kind: 'run-step' as const,
      step: node.id,
      title: node.label,
      tool: node.tool ?? node.label,
      scatter,
      total,
      counts: summary?.counts ?? {},
      nodeId: oneNode ? null : summary?.node_id ?? null,
    }
    const tasks = summary?.tasks ?? []
    if (!folded && tasks.length > 1) {
      const taskIds = tasks.map((task, position) => `${node.id}#${task.index ?? position}`)
      ids.set(node.id, taskIds)
      tasks.forEach((task, position) => nodes.push({
        id: taskIds[position],
        type: 'wf-run-step',
        position: ORIGIN,
        data: { ...base, id: taskIds[position], state: runNodeState(task.state, task.cached), folded: false, taskId: task.task_id, index: task.index ?? position },
      }))
      continue
    }
    const cachedAll = summary?.state === 'succeeded' && total !== null && total > 0 && summary.counts.cached === total
    ids.set(node.id, [node.id])
    nodes.push({
      id: node.id,
      type: 'wf-run-step',
      position: ORIGIN,
      data: {
        ...base,
        id: node.id,
        state: runNodeState(summary?.state, cachedAll || (tasks.length === 1 && tasks[0].cached === true)),
        folded,
        taskId: !folded && tasks.length === 1 ? tasks[0].task_id : null,
        index: null,
      },
    })
  }
  if (loose.length > 1) {
    const drawn = previewGraph({ nodes: [loose[0]], edges: [], complete: true }).nodes[0]
    nodes.push({ ...drawn, id: 'other-inputs', data: { ...drawn.data, id: 'other-inputs', name: 'Other inputs', others: loose.map((node) => node.label) } as InputNodeData })
  }
  const kinds = new Map(graph.nodes.map((node) => [node.id, node.kind]))
  const edges: CanvasEdge[] = []
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    const fromStep = kinds.get(edge.from.node) !== 'input'
    const toStep = kinds.get(edge.to.node) !== 'output'
    const target = graph.nodes.find((node) => node.id === edge.to.node)
    for (const source of ids.get(edge.from.node) ?? []) {
      for (const sink of ids.get(edge.to.node) ?? []) {
        // Several ports between the same cards draw one wire.
        const id = wireKey(source, sink)
        if (seen.has(id)) continue
        seen.add(id)
        const flow: Flow = edge.scatter ? 'scatter' : 'plain'
        edges.push({
          id,
          source,
          target: sink,
          sourceHandle: fromStep ? RUN_OUT : handleOut(edge.from.node),
          targetHandle: toStep ? RUN_IN : handleIn(target?.label ?? edge.to.port),
          class: edgeClass(flow, 'fits'),
          data: { wire: null, output: null, flow, fit: 'fits' },
        })
      }
    }
  }
  return { nodes, edges }
}

// ── Sizes and places ─────────────────────────────────────────────────────────

/** The tool of a run step, where its name says more than the step's. */
export const runTool = ({ tool, title, step }: RunStepNodeData) => (tool.toLowerCase() === title.toLowerCase() ? (step === title ? '' : step) : tool)

/** What a person must know about a step before opening it. */
export function stepMarks(data: StepNodeData): Array<{ label: string; look: 'secondary' | 'warn' | 'destructive'; title?: string }> {
  return [
    ...(data.scatter ? [{ label: 'Scatter', look: 'secondary' as const, title: 'Runs once per item of a list' }] : []),
    ...(data.cached === false && data.ports ? [{ label: 'Not deterministic', look: 'warn' as const, title: 'Runs with network access; its results are never reused' }] : []),
    ...(data.unknownTool ? [{ label: 'Unknown tool', look: 'destructive' as const }] : []),
  ]
}

/** The size each card draws at, so the layout leaves room for it. */
export function cardSize(data: CanvasNodeData, direction: Direction, room: number): Size {
  switch (data.kind) {
    case 'add':
      return { width: 120, height: 36 }
    case 'conditions':
      return conditionsCard(data.rows.length, data.showMode)
    case 'stage':
      return lineCard(data.line, data.warning ?? '')
    case 'run-step':
      return smallCard(data.title, room, (runTool(data) ? 18 : 0) + (data.folded ? 66 : 0))
    case 'trigger':
      return data.line === data.title ? smallCard(data.title, room) : lineCard(data.line)
    case 'step':
    case 'subworkflow': {
      const extra = stepMarks(data).length ? 24 : 0
      return data.ports
        ? portCard(data.title, data.inputs.map((port) => port.name), data.outputs.map((port) => port.name), direction, room, extra)
        : smallCard(data.title, room, extra)
    }
    default:
      return smallCard(data.name, room)
  }
}

/** Puts each card at its place in its width and leads the wires past the cards between their ends. */
export function arrangeGraph(graph: CanvasGraph, layout: GraphLayout, room: number): CanvasGraph {
  return {
    nodes: graph.nodes.map((node) => {
      const { width, height } = cardSize(node.data, layout.direction, room)
      return { ...node, position: layout.places[node.id] ?? ORIGIN, style: { width: `${width}px`, minHeight: `${height}px` } }
    }),
    edges: graph.edges.map((edge) => {
      const bends = layout.bends[wireKey(edge.source, edge.target)]
      return bends ? { ...edge, data: { ...edge.data, bends } } : edge
    }),
  }
}

/** Lays out graphs of one page; a graph with the same cards and wires keeps its places. */
export function graphPlacer(): (graph: CanvasGraph, room: number) => CanvasGraph & { direction: Direction } {
  let last: { key: string; layout: GraphLayout } | null = null
  return (graph, room) => {
    const wires = graph.edges.map((edge) => ({ from: edge.source, to: edge.target }))
    const key = JSON.stringify([room, graph.nodes.map((node) => node.id), wires])
    const cards = new Map(graph.nodes.map((node) => [node.id, node.data]))
    if (last?.key !== key) last = { key, layout: layGraph([...cards.keys()], wires, (id, direction) => cardSize(cards.get(id)!, direction, room), room) }
    return { ...arrangeGraph(graph, last.layout, room), direction: last.layout.direction }
  }
}

// ── The outer level: triggers, conditions and the steps around the tools ──────

export interface TriggerNodeData {
  kind: 'trigger'
  id: string
  index: number
  triggerKind: TriggerKind
  title: string
  line: string
  editable: boolean
}

export interface ConditionRow {
  /** `condition:<index>` or `start:<index>`, what Configure opens. */
  key: string
  conditionKind: CheckKind
  title: string
  line: string
  test: { held: boolean; why: string } | null
}

export interface ConditionsNodeData {
  kind: 'conditions'
  id: string
  mode: 'all' | 'any'
  /** The mode shows once two or more conditions can decide one start. */
  showMode: boolean
  rows: ConditionRow[]
  editable: boolean
}

export interface StageNodeData {
  kind: 'stage'
  id: string
  name: string
  stageKind: AutomationStage['kind']
  title: string
  line: string
  warning: string | null
  editable: boolean
}

export type OuterNodeData = TriggerNodeData | ConditionsNodeData | StageNodeData

export interface FlowOptions {
  editable: boolean
  now: Date
  names?: Names
  /** Why a step warns, such as a workflow that no longer exists. */
  warn?: (stage: AutomationStage) => string | null
}

const WHEN_LABELS: Partial<Record<StageWhen, string>> = { failed: 'After a failure', always: 'Always' }

/** The outer cards and the wires that join them to each other and to the tool cards. */
export function flowGraph(plan: Plan, tools: ToolGraph, options: FlowOptions): CanvasGraph {
  const nodes: CanvasNode[] = plan.triggers.map((trigger, index) => ({
    id: triggerId(index),
    type: 'wf-trigger',
    position: ORIGIN,
    data: { kind: 'trigger', id: triggerId(index), index, triggerKind: trigger.kind, title: TRIGGER_NAMES[trigger.kind] ?? 'Trigger', line: triggerSummary(trigger, options.now, options.names), editable: options.editable },
  }))
  const rows: ConditionRow[] = [
    ...plan.conditions.items.map((item, index): ConditionRow => ({ key: `condition:${index}`, conditionKind: item.kind, title: CONDITION_NAMES[item.kind], line: conditionSummary(item, options.now), test: holdsNow(item, options.now) })),
    ...plan.starts.map((item, index): ConditionRow => ({ key: `start:${index}`, conditionKind: item.kind, title: CONDITION_NAMES[item.kind], line: limitConditionText(item), test: null })),
  ]
  nodes.push({
    id: CONDITIONS_ID,
    type: 'wf-conditions',
    position: ORIGIN,
    data: { kind: 'conditions', id: CONDITIONS_ID, mode: plan.conditions.mode, showMode: plan.conditions.items.length > 1 || plan.conditions.mode === 'any', rows, editable: options.editable },
  })
  for (const stage of plan.stages) {
    const shown = (stage.kind === 'copy' || stage.kind === 'dataset') && stage.from_stage === OWN ? { ...stage, from_stage: 'its tools' } : stage
    nodes.push({
      id: stageId(stage.name),
      type: 'wf-stage',
      position: ORIGIN,
      data: { kind: 'stage', id: stageId(stage.name), name: stage.name, stageKind: stage.kind, title: STEP_NAMES[stage.kind] ?? 'Step', line: stepSummary(shown, options.names), warning: options.warn?.(stage) ?? null, editable: options.editable },
    })
  }
  const whenOf = (to: string) => (to.startsWith('stage:') ? plan.stages.find((stage) => stageId(stage.name) === to)?.when : plan.own.when) ?? 'passed'
  const edges = flowWires(plan, tools).map((wire): CanvasEdge => {
    const label = wire.kind === 'after' ? WHEN_LABELS[whenOf(wire.to)] : undefined
    return {
      id: `flow:${wire.from}->${wire.to}`,
      source: wire.from,
      target: wire.to,
      sourceHandle: FLOW_OUT,
      targetHandle: FLOW_IN,
      class: `wf-edge ${wire.kind === 'start' ? 'is-start' : 'is-after'}`,
      ...(label ? { label } : {}),
      data: { wire: null, output: null, flow: 'plain', fit: 'fits', outer: true },
    }
  })
  return { nodes, edges }
}
