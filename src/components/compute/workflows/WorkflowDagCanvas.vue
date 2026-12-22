<script setup lang="ts">
// The workflow graph: inputs, steps and outputs, and in the Studio their ports with the triggers,
// conditions and steps around them. Dragging from an output port to an input port wires them; a
// wire that maps over a list is dashed, an unknown fit is amber and a wire that does not fit is red.
// It grows with its cards; the zoom and the legend sit in a bar below them.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BaseEdge, getBezierPath, Handle, MarkerType, Position, useVueFlow, VueFlow, type Connection, type EdgeMouseEvent, type EdgeProps, type NodeDragEvent, type NodeMouseEvent } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { MiniMap } from '@vue-flow/minimap'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import ConditionsNode from '@/components/compute/automations/ConditionsNode.vue'
import StageNode from '@/components/compute/automations/StageNode.vue'
import TriggerNode from '@/components/compute/automations/TriggerNode.vue'
import WorkflowInputNode from './WorkflowInputNode.vue'
import WorkflowOutputNode from './WorkflowOutputNode.vue'
import WorkflowRunStepNode from './WorkflowRunStepNode.vue'
import WorkflowStepNode from './WorkflowStepNode.vue'
import WorkflowSubworkflowNode from './WorkflowSubworkflowNode.vue'
import { FLOW_IN, portOf, type CanvasEdge, type CanvasNode, type RunStepNodeData } from './nodeData'
import type { End } from '@/lib/workflows/composedModel'
import { wirePath, type Direction } from '@/lib/workflows/graphLayout'
import { LayoutGrid, Maximize, Plus, ZoomIn, ZoomOut } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    nodes: CanvasNode[]
    edges: CanvasEdge[]
    /** The way the graph reads; wires leave and enter the cards along it. */
    direction?: Direction
    editable: boolean
    /** `run` is a graph to read: no Auto layout and no dots to draw wires from. */
    mode?: 'studio' | 'run'
    /** A quick check while dragging: false refuses a wire before it is drawn. */
    accepts?: (from: End, to: End) => boolean
    focus?: string | null
  }>(),
  { direction: 'right', mode: 'studio', accepts: undefined, focus: null },
)
const emit = defineEmits<{
  (e: 'connect', from: End, to: End): void
  (e: 'configure', id: string): void
  (e: 'inspect', edge: CanvasEdge): void
  (e: 'move', id: string, position: { x: number; y: number }): void
  (e: 'layout'): void
  /** A step or task card of a run was clicked. */
  (e: 'open', data: RunStepNodeData): void
  /** A folded scatter asks for its tasks. */
  (e: 'expand', step: string): void
  /** The width in graph units the canvas shows at the readable zoom, for a layout that fits it. */
  (e: 'room', width: number): void
  /** The open end of a new workflow was clicked. */
  (e: 'add'): void
}>()

const WIRES = [
  { mark: 'is-start', line: 'legend-start', label: 'Start' },
  { mark: 'is-after', line: 'legend-after', label: 'Runs after' },
  { mark: 'is-scatter', line: 'legend-scatter', label: 'Scatter' },
  { mark: 'is-unknown', line: 'legend-unknown', label: 'Unchecked' },
  { mark: 'is-bad', line: 'legend-bad', label: 'Does not fit' },
]
const kinds = computed(() => WIRES.filter((kind) => props.edges.some((edge) => String(edge.class ?? '').split(' ').includes(kind.mark))))
// The start wire alone needs no legend: its cards say what it is.
const legend = computed(() => (kinds.value.length === 1 && kinds.value[0]!.label === 'Start' ? [] : kinds.value))
const MINIMAP_LIMIT = 20
const FIT = { padding: 0.2, maxZoom: 1, duration: 0 }
const { fitView, getNodes, onNodesInitialized, setViewport, viewport, zoomIn, zoomOut } = useVueFlow()
const percent = computed(() => `${Math.round((viewport.value.zoom || 1) * 100)}%`)
const pane = ref<HTMLElement | null>(null)
const narrow = ref(false)
// The smallest zoom at which a name on a card is still 12 px high; a phone shows them at full size.
const NARROW = 480
const frameOf = (width: number) => (width < NARROW ? { readable: 1, margin: 12 } : { readable: 0.86, margin: 32 })
// The canvas is as tall as its cards need, within these bounds; a longer graph is panned.
const GROWN = { least: 260, most: 1400, bar: 50 }
const grown = ref<string | null>(null)
// Where each card stands: the place the caller gave and its measured size, or a card's usual size.
const boxes = computed(() => {
  const sizes = new Map(getNodes.value.map((node) => [node.id, node.dimensions]))
  return props.nodes.map((node) => {
    const size = sizes.get(node.id)
    return { x: node.position.x, y: node.position.y, width: size?.width || 200, height: size?.height || 60 }
  })
})
const ARROW = { type: MarkerType.ArrowClosed, color: 'context-stroke', width: 12, height: 12 }
const drawnEdges = computed(() => props.edges.map((edge) => ({ ...edge, type: 'wire', markerEnd: ARROW })))
const drawnNodes = computed(() => {
  const [targetPosition, sourcePosition] = props.direction === 'right' ? [Position.Left, Position.Right] : [Position.Top, Position.Bottom]
  return props.nodes.map((node) => ({ ...node, targetPosition, sourcePosition }))
})
/** A wire past the cards between its ends; once one of them was moved it takes the short way. */
function pathOf(edge: EdgeProps): string {
  const [start, end] = [{ x: edge.sourceX, y: edge.sourceY }, { x: edge.targetX, y: edge.targetY }]
  const ahead = props.direction === 'right' ? end.x - start.x : end.y - start.y
  if (ahead < 8) return getBezierPath(edge)[0]
  const still = [edge.sourceNode, edge.targetNode].every((node) => {
    const at = props.nodes.find((entry) => entry.id === node.id)?.position
    return at?.x === node.position.x && at.y === node.position.y
  })
  return wirePath([start, ...(still ? edge.data.bends ?? [] : []), end], props.direction)
}
const middleOf = (edge: EdgeProps) => edge.data.bends?.[1] ?? { x: (edge.sourceX + edge.targetX) / 2, y: (edge.sourceY + edge.targetY) / 2 }
// The whole graph shows where it stays readable; else it starts at its first cards.
async function fit() {
  if (!props.nodes.length || !pane.value) return fitView(FIT)
  const left = Math.min(...boxes.value.map((box) => box.x))
  const top = Math.min(...boxes.value.map((box) => box.y))
  const wide = Math.max(...boxes.value.map((box) => box.x + box.width)) - left
  const tall = Math.max(...boxes.value.map((box) => box.y + box.height)) - top
  const { readable, margin } = frameOf(pane.value.clientWidth)
  const across = Math.max(readable, Math.min(1, (pane.value.clientWidth - 2 * margin) / wide))
  const next = `${Math.round(Math.min(GROWN.most, Math.max(GROWN.least, tall * across + 2 * margin + GROWN.bar)))}px`
  if (grown.value !== next) {
    grown.value = next
    await nextTick()
    if (!pane.value) return
  }
  const { clientWidth: width, clientHeight: height } = pane.value
  const zoom = Math.max(readable, Math.min(across, (height - 2 * margin) / tall))
  const x = Math.max(margin, (width - wide * zoom) / 2) - left * zoom
  const y = Math.max(margin, (height - tall * zoom) / 2) - top * zoom
  await setViewport({ x, y, zoom })
}
onNodesInitialized(() => void fit())
// New cards are measured after they are drawn. The fit waits until each has its size, as a guessed
// size would move the picture; after ten frames it takes what is known.
function afterDraw(frames = 10) {
  requestAnimationFrame(() => {
    if (frames > 0 && getNodes.value.some((node) => !node.dimensions?.height)) afterDraw(frames - 1)
    else requestAnimationFrame(() => void fit())
  })
}
watch(
  () => [props.nodes.map((node) => node.id).join(' '), props.nodes.map(({ position }) => `${position.x},${position.y}`).join(' ')],
  ([ids], [before]) => { if (ids !== before || !(touched || dragged)) void nextTick(() => afterDraw()) },
)
// The pane narrows when the page around it settles, such as a list of parts that appears.
let resized: ResizeObserver | null = null
let paneWidth = 0
let paneHeight = 0
// Once a person moved the picture, only another width fits it again.
let touched = false
const touch = () => { touched = true }
// A card a person moved stays where it is on the screen.
let dragged = false
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !pane.value) return
  resized = new ResizeObserver(([entry]) => {
    const next = Math.round(entry?.contentRect.width ?? 0)
    const tall = Math.round(entry?.contentRect.height ?? 0)
    const wider = next !== paneWidth
    narrow.value = next > 0 && next < NARROW
    if (wider && next) emit('room', Math.floor((next - 2 * frameOf(next).margin) / frameOf(next).readable))
    if (next && (wider || (tall !== paneHeight && !touched))) void nextTick(() => afterDraw())
    if (wider) touched = false
    paneWidth = next
    paneHeight = tall
  })
  resized.observe(pane.value)
})
onBeforeUnmount(() => resized?.disconnect())
// Jumping to a node from a diagnostic centres it.
watch(() => props.focus, (id) => {
  if (id) void nextTick(() => fitView({ ...FIT, nodes: [id], maxZoom: 1.2 }))
})

const endsOf = (connection: Connection): [End, End] => [
  { node: connection.source, port: portOf(connection.sourceHandle) },
  { node: connection.target, port: portOf(connection.targetHandle) },
]

// A wire the caller drew is always kept; Vue Flow asks this for every edge it is given.
const drawn = (connection: Connection) => props.edges.some((edge) => edge.source === connection.source && edge.target === connection.target
  && edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle)

function valid(connection: Connection): boolean {
  if (drawn(connection)) return true
  if (!props.editable || connection.source === connection.target) return false
  if (!connection.sourceHandle?.startsWith('out:') || !connection.targetHandle?.startsWith('in:')) return false
  const [from, to] = endsOf(connection)
  return props.accepts ? props.accepts(from, to) : true
}

function connected(connection: Connection) {
  if (!valid(connection)) return
  const [from, to] = endsOf(connection)
  emit('connect', from, to)
}

function moved(event: NodeDragEvent) {
  dragged = true
  for (const node of event.nodes) emit('move', node.id, { x: Math.round(node.position.x), y: Math.round(node.position.y) })
}

/** A click on a card opens it, like its Configure button; the cards of a run bring their own. */
function clicked({ node }: NodeMouseEvent) {
  if (node.type !== 'wf-run-step' && node.type !== 'wf-add' && node.type !== 'wf-conditions') emit('configure', node.id)
}

function relayout() {
  dragged = false
  emit('layout')
  void nextTick(() => fit())
}
</script>

<template>
  <div class="workflow-canvas surface flex flex-col overflow-hidden" :class="[mode === 'run' ? 'is-read' : 'h-full', narrow ? 'is-narrow' : '']" :style="{ minHeight: grown ?? `${GROWN.least}px` }">
    <div ref="pane" class="relative min-h-0 flex-1">
      <div class="absolute inset-0 bg-graph">
        <VueFlow
          :nodes="drawnNodes"
          :edges="drawnEdges"
          :nodes-connectable="editable"
          :nodes-draggable="true"
          :edges-updatable="false"
          :delete-key-code="null"
          :zoom-on-double-click="false"
          :min-zoom="0.1"
          :max-zoom="1.5"
          :is-valid-connection="valid"
          @connect="connected"
          @move-start="({ event }) => event && touch()"
          @node-drag-stop="moved"
          @node-click="clicked"
          @edge-click="(event: EdgeMouseEvent) => emit('inspect', event.edge as unknown as CanvasEdge)"
        >
          <Background :gap="18" :size="1.8" />
          <MiniMap v-if="nodes.length > MINIMAP_LIMIT" pannable zoomable />
          <template #edge-wire="edge">
            <BaseEdge :id="edge.id" :path="pathOf(edge)" :marker-end="edge.markerEnd" :label="edge.label" :label-x="middleOf(edge).x" :label-y="middleOf(edge).y" :label-bg-padding="[6, 3]" :label-bg-border-radius="4" />
          </template>
          <template #node-wf-add>
            <div class="relative" data-next-step>
              <Handle :id="FLOW_IN" type="target" :position="direction === 'right' ? Position.Left : Position.Top" :connectable="false" />
              <Button class="nodrag w-full" @click.stop="emit('add')"><Plus class="size-4" /> Add tool</Button>
            </div>
          </template>
          <template #node-wf-input="{ data }">
            <WorkflowInputNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-step="{ data }">
            <WorkflowStepNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-subworkflow="{ data }">
            <WorkflowSubworkflowNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-output="{ data }">
            <WorkflowOutputNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-run-step="{ data }">
            <WorkflowRunStepNode :data="data" :direction="direction" @open="(step: RunStepNodeData) => emit('open', step)" @expand="(step: string) => emit('expand', step)" />
          </template>
          <template #node-wf-trigger="{ data }">
            <TriggerNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-conditions="{ data }">
            <ConditionsNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-stage="{ data }">
            <StageNode :data="data" :direction="direction" @configure="(id: string) => emit('configure', id)" />
          </template>
        </VueFlow>
      </div>
    </div>
    <div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border-subtle bg-card px-3 py-2">
      <div class="page-actions flex items-center gap-1.5">
        <Button v-if="mode === 'studio'" variant="outline" size="sm" @click="relayout"><LayoutGrid class="size-3.5" /> Auto layout</Button>
        <Button v-else variant="outline" size="sm" @click="fitView(FIT)"><Maximize class="size-3.5" /> Fit view</Button>
        <IconButton label="Zoom out" variant="outline" size="icon-sm" @click="touch(); zoomOut()"><ZoomOut class="size-4" /></IconButton>
        <IconButton label="Zoom in" variant="outline" size="icon-sm" @click="touch(); zoomIn()"><ZoomIn class="size-4" /></IconButton>
        <IconButton v-if="mode === 'studio'" label="Fit view" variant="outline" size="icon-sm" @click="fitView(FIT)"><Maximize class="size-4" /></IconButton>
        <span class="whitespace-nowrap text-xs tabular-nums text-muted-foreground" data-zoom>{{ percent }}</span>
      </div>
      <!-- Only the kinds of wire this graph holds; plain wires alone need no legend. -->
      <ul v-if="legend.length" class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground max-sm:hidden" aria-label="Kinds of wire">
        <li v-for="kind in legend" :key="kind.label" class="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" :class="kind.line" /></svg>{{ kind.label }}</li>
      </ul>
    </div>
  </div>
</template>

<style>
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/minimap/dist/style.css';

.workflow-canvas .vue-flow__background circle {
  fill: var(--graph-dot);
}
.workflow-canvas .vue-flow__node {
  padding: 0;
  border: none;
  background: transparent;
  display: grid;
}
/* On a phone the name needs the room; a tap on the card opens it, and the button stays for screen readers. */
.workflow-canvas.is-narrow .card-configure {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  opacity: 0;
}
.workflow-canvas .vue-flow__edge-path,
.workflow-canvas .legend-start,
.workflow-canvas .legend-after,
.workflow-canvas .legend-scatter {
  stroke: var(--graph-line);
  stroke-width: 1.75;
}
.workflow-canvas .vue-flow__edge.is-scatter .vue-flow__edge-path,
.workflow-canvas .legend-scatter {
  stroke-dasharray: 6 4;
}
.workflow-canvas .vue-flow__edge.is-after .vue-flow__edge-path,
.workflow-canvas .legend-after {
  stroke-dasharray: 2 4;
}
.workflow-canvas .vue-flow__edge.is-unknown .vue-flow__edge-path,
.workflow-canvas .legend-unknown {
  stroke: var(--mark-warn);
  stroke-width: 1.75;
}
.workflow-canvas .vue-flow__edge.is-bad .vue-flow__edge-path,
.workflow-canvas .legend-bad {
  stroke: var(--mark-failed);
  stroke-width: 1.75;
  stroke-dasharray: 5 4;
}
.workflow-canvas .vue-flow__edge.selected .vue-flow__edge-path {
  stroke: var(--mark-royal);
  stroke-width: 2;
}
/* A port is an open ring, so it reads the same on a light and a dark card. */
.workflow-canvas .vue-flow__handle {
  width: 11px;
  height: 11px;
  background: hsl(var(--card));
  border: 2px solid var(--mark-royal);
}
.workflow-canvas .vue-flow__handle.connectingfrom,
.workflow-canvas .vue-flow__handle.valid {
  background: var(--mark-royal);
}
/* Starts and later steps join whole cards, and so does every wire of a graph to read: no dots there. */
.workflow-canvas .vue-flow__handle[data-handleid='flow-in'],
.workflow-canvas .vue-flow__handle[data-handleid='flow-out'],
.workflow-canvas.is-read .vue-flow__handle {
  width: 1px;
  height: 1px;
  min-width: 0;
  min-height: 0;
  border: 0;
  opacity: 0;
  pointer-events: none;
}
.workflow-canvas .vue-flow__edge-textbg {
  fill: hsl(var(--card));
}
.workflow-canvas .vue-flow__edge-text {
  fill: hsl(var(--muted-foreground));
  font-size: 12px;
}
.workflow-canvas .vue-flow__node {
  cursor: pointer;
}
.workflow-canvas .vue-flow__minimap {
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 0.375rem;
}
.workflow-canvas .vue-flow__minimap-node {
  fill: hsl(var(--muted-foreground) / 0.5);
}
.workflow-canvas .vue-flow__minimap-mask {
  fill: hsl(var(--muted) / 0.7);
}
</style>
