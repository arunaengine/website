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
  /** Runs without network, so its results come from the cache when the inputs repeat. */
  cached: boolean
  fit: Fit
  unknownTool: boolean
  editable: boolean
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
  position: { x: number; y: number }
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
  /** The model wire, or the workflow output this wire feeds; `outer` marks a start or a later step. */
  data: { wire: string | null; output: string | null; flow: Flow; fit: Fit; outer?: boolean }
}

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
  positions: Record<string, { x: number; y: number }>,
  editable: boolean,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const at = (id: string) => positions[id] ?? { x: 0, y: 0 }
  const nodes: CanvasNode[] = [
    ...model.inputs.map((input): CanvasNode => ({
      id: input.id,
      type: 'wf-input',
      position: at(input.id),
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
        position: at(step.id),
        data: {
          kind,
          id: step.id,
          title: step.card?.title ?? step.tool,
          tool: step.tool,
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
        },
      }
    }),
    ...model.outputs.map((output): CanvasNode => ({
      id: output.id,
      type: 'wf-output',
      position: at(output.id),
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

/** The height of a card without ports: a trigger, an input or an output. */
export const SMALL_CARD = 72

/** The height each card of a drawn graph takes, by its ports. */
export function cardRoom(nodes: readonly CanvasNode[]): Record<string, number> {
  return Object.fromEntries(nodes.map((node) => [node.id, node.data.kind === 'step' || node.data.kind === 'subworkflow' ? 140 + 22 * (node.data.inputs.length + node.data.outputs.length) : SMALL_CARD]))
}

/** The graph preview of imported code; nothing in it is editable here. */
export function previewGraph(graph: WorkflowGraph, positions: Record<string, { x: number; y: number }>): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const at = (id: string) => positions[id] ?? { x: 0, y: 0 }
  const nodes = graph.nodes.map((node): CanvasNode => {
    if (node.kind === 'input') {
      const port = node.outputs?.[0] ?? { name: node.label, kind: 'file' as const }
      return { id: node.id, type: 'wf-input', position: at(node.id), data: { kind: 'input', id: node.id, name: node.label, port: portView({ ...port, name: node.id }), editable: false } }
    }
    if (node.kind === 'output') {
      return { id: node.id, type: 'wf-output', position: at(node.id), data: { kind: 'output', id: node.id, name: node.label, connected: true, editable: false } }
    }
    const kind = node.kind === 'subworkflow' ? 'subworkflow' : 'step'
    const ports = (names: string[]) => [...new Set(names)].map((name) => portView({ name, kind: 'file' }))
    return {
      id: node.id,
      type: kind === 'subworkflow' ? 'wf-subworkflow' : 'wf-step',
      position: at(node.id),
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
        cached: node.cache === 'deterministic',
        fit: 'fits',
        unknownTool: false,
        editable: false,
      },
    }
  })
  const edges = graph.edges.map((edge): CanvasEdge => {
    const flow: Flow = edge.scatter ? 'scatter' : 'plain'
    const fit = edge.fit ?? 'fits'
    const target = graph.nodes.find((node) => node.id === edge.to.node)
    const source = graph.nodes.find((node) => node.id === edge.from.node)
    return {
      id: `${edge.from.node}/${edge.from.port}->${edge.to.node}/${edge.to.port}`,
      source: edge.from.node,
      target: edge.to.node,
      sourceHandle: handleOut(source?.kind === 'input' ? edge.from.node : edge.from.port),
      targetHandle: handleIn(target?.kind === 'output' ? target.label : edge.to.port),
      class: edgeClass(flow, fit),
      data: { wire: null, output: null, flow, fit },
    }
  })
  return { nodes, edges }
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
 * known, and one folded card for a scatter wider than FOLD_LIMIT. `place` lays out the ids.
 */
export function runGraph(
  graph: WorkflowGraph,
  steps: readonly WorkflowStepSummary[],
  place: (ids: string[], wires: Array<{ from: string; to: string }>) => Record<string, { x: number; y: number }>,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const summaries = new Map(steps.map((summary) => [summary.step, summary]))
  // One node for every step is named above the graph; the cards then keep to the state.
  const oneNode = new Set(steps.map((summary) => summary.node_id ?? null)).size === 1
  // The canvas ids each graph node becomes: a step of a small scatter becomes its tasks.
  const ids = new Map<string, string[]>()
  const nodes: CanvasNode[] = []
  const origin = { x: 0, y: 0 }
  // Inputs that feed no step the graph shows stand in one card, so they never spread the picture.
  const loose = graph.nodes.filter((node) => node.kind === 'input' && !graph.edges.some((edge) => edge.from.node === node.id))
  for (const node of graph.nodes) {
    if (loose.length > 1 && loose.includes(node)) continue
    if (node.kind === 'input' || node.kind === 'output') {
      const drawn = previewGraph({ nodes: [node], edges: [], complete: true }, {}).nodes[0]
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
        position: origin,
        data: { ...base, id: taskIds[position], state: runNodeState(task.state, task.cached), folded: false, taskId: task.task_id, index: task.index ?? position },
      }))
      continue
    }
    const cachedAll = summary?.state === 'succeeded' && total !== null && total > 0 && summary.counts.cached === total
    ids.set(node.id, [node.id])
    nodes.push({
      id: node.id,
      type: 'wf-run-step',
      position: origin,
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
    const drawn = previewGraph({ nodes: [loose[0]], edges: [], complete: true }, {}).nodes[0]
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
        const id = `${source}->${sink}`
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
  const positions = place(nodes.map((node) => node.id), edges.map((edge) => ({ from: edge.source, to: edge.target })))
  for (const node of nodes) node.position = positions[node.id] ?? origin
  return { nodes, edges }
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

/** Rough card heights, so the layout leaves room for a tall conditions card. */
export function flowHeights(plan: Plan): Record<string, number> {
  return { ...Object.fromEntries(plan.triggers.map((_, index) => [triggerId(index), SMALL_CARD])), [CONDITIONS_ID]: 96 + 64 * (plan.conditions.items.length + plan.starts.length) + (plan.conditions.items.length > 1 ? 40 : 0) }
}

export interface FlowOptions {
  editable: boolean
  now: Date
  names?: Names
  /** Why a step warns, such as a workflow that no longer exists. */
  warn?: (stage: AutomationStage) => string | null
}

const WHEN_LABELS: Partial<Record<StageWhen, string>> = { failed: 'After a failure', always: 'Always' }

/** The outer cards and the wires that join them to each other and to the tool cards. */
export function flowGraph(plan: Plan, tools: ToolGraph, positions: Record<string, { x: number; y: number }>, options: FlowOptions): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const at = (id: string) => positions[id] ?? { x: 0, y: 0 }
  const nodes: CanvasNode[] = plan.triggers.map((trigger, index) => ({
    id: triggerId(index),
    type: 'wf-trigger',
    position: at(triggerId(index)),
    data: { kind: 'trigger', id: triggerId(index), index, triggerKind: trigger.kind, title: TRIGGER_NAMES[trigger.kind] ?? 'Trigger', line: triggerSummary(trigger, options.now, options.names), editable: options.editable },
  }))
  const rows: ConditionRow[] = [
    ...plan.conditions.items.map((item, index): ConditionRow => ({ key: `condition:${index}`, conditionKind: item.kind, title: CONDITION_NAMES[item.kind], line: conditionSummary(item, options.now), test: holdsNow(item, options.now) })),
    ...plan.starts.map((item, index): ConditionRow => ({ key: `start:${index}`, conditionKind: item.kind, title: CONDITION_NAMES[item.kind], line: limitConditionText(item), test: null })),
  ]
  nodes.push({
    id: CONDITIONS_ID,
    type: 'wf-conditions',
    position: at(CONDITIONS_ID),
    data: { kind: 'conditions', id: CONDITIONS_ID, mode: plan.conditions.mode, showMode: plan.conditions.items.length > 1 || plan.conditions.mode === 'any', rows, editable: options.editable },
  })
  for (const stage of plan.stages) {
    const shown = (stage.kind === 'copy' || stage.kind === 'dataset') && stage.from_stage === OWN ? { ...stage, from_stage: 'its tools' } : stage
    nodes.push({
      id: stageId(stage.name),
      type: 'wf-stage',
      position: at(stageId(stage.name)),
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
