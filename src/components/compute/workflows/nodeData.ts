// The nodes and edges the workflow canvas draws: from the studio's model with its live check,
// or from the node's graph preview of imported code. Handles are named `in:<port>` and
// `out:<port>`, so a drawn wire names the ports it joins.
import type { WorkflowGraph } from '@/lib/api/workflows'
import {
  isInputNode,
  type ComposedModel,
  type ModelCheck,
} from '@/lib/workflows/composedModel'
import { formatLabel, parseKind, type Cardinality, type Fit, type Flow, type PortKind } from '@/lib/workflows/portCompat'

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
}

export interface InputNodeData {
  kind: 'input'
  id: string
  name: string
  port: PortView
  editable: boolean
}

export interface OutputNodeData {
  kind: 'output'
  id: string
  name: string
  connected: boolean
  editable: boolean
}

export type CanvasNodeData = StepNodeData | InputNodeData | OutputNodeData

export interface CanvasNode {
  id: string
  /** Own names, so Vue Flow's built-in `input` and `output` nodes never take over. */
  type: 'wf-input' | 'wf-step' | 'wf-subworkflow' | 'wf-output'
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
  /** The model wire, or the workflow output this wire feeds. */
  data: { wire: string | null; output: string | null; flow: Flow; fit: Fit }
}

export const handleIn = (port: string) => `in:${port}`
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
