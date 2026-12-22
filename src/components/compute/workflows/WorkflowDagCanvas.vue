<script setup lang="ts">
// The workflow graph: inputs, steps and outputs with typed ports, and in the Studio the triggers,
// conditions and steps around them. Dragging from an output port to an input port wires them; a
// wire that maps over a list is dashed, an unknown fit is amber and a wire that does not fit is red.
// The zoom and the legend sit in a bar of their own, so they never cover a card.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BaseEdge, Handle, Position, useVueFlow, VueFlow, type Connection, type EdgeMouseEvent, type NodeDragEvent } from '@vue-flow/core'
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
import { LayoutGrid, Maximize, Plus, ZoomIn, ZoomOut } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    nodes: CanvasNode[]
    edges: CanvasEdge[]
    editable: boolean
    /** `run` hides editor-only wire fit legends and switches Auto layout to Fit view. */
    mode?: 'studio' | 'run'
    /** A quick check while dragging: false refuses a wire before it is drawn. */
    accepts?: (from: End, to: End) => boolean
    height?: string
    focus?: string | null
    /** The smallest zoom a fit goes to before it shows the start instead. */
    readable?: number
    /** As tall as its cards need, within bounds, instead of `height`. */
    grow?: boolean
  }>(),
  { mode: 'studio', accepts: undefined, height: '100%', focus: null, readable: 0.75 },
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
// The canvas fits the cards, but never below a zoom where their text stays readable; then it starts
// at the left end, where the triggers are.
const pane = ref<HTMLElement | null>(null)
const margin = 32
// A graph that grows is as tall as its cards need, within these bounds, so no empty field surrounds them.
const GROWN = { least: 260, most: { run: 560, studio: 720 }, bar: 50 }
const grown = ref<string | null>(null)
// Where each card stands: the place the caller gave and its measured size, or a card's usual size.
const boxes = computed(() => {
  const sizes = new Map(getNodes.value.map((node) => [node.id, node.dimensions]))
  return props.nodes.map((node) => {
    const size = sizes.get(node.id)
    return { id: node.id, x: node.position.x, y: node.position.y, width: size?.width || 260, height: size?.height || 150 }
  })
})
// The heights at which no card stands. A wire back to a card further left runs along one of them.
const lanes = computed(() => {
  const found: number[] = []
  let low = -Infinity
  for (const box of [...boxes.value].sort((left, right) => left.y - right.y)) {
    if (Number.isFinite(low) && box.y > low + 8) found.push((low + box.y) / 2)
    low = Math.max(low, box.y + box.height)
  }
  return found
})
const drawnEdges = computed(() => {
  const at = new Map(boxes.value.map((box) => [box.id, box]))
  return props.edges.map((edge) => {
    const from = at.get(edge.source)
    const to = at.get(edge.target)
    if (!from || !to || to.x > from.x + from.width) return edge
    const lane = lanes.value.filter((height) => height > from.y && height < to.y + to.height).at(-1)
    return lane === undefined ? edge : { ...edge, type: 'fold', data: { ...edge.data, lane } }
  })
})
const BEND = 16
/** A wire with round corners: out of the card, along the lane between two rows and into the next row. */
function foldPath(sx: number, sy: number, tx: number, ty: number, lane: number): string {
  const radius = 8
  const right = sx + BEND
  const left = tx - BEND
  return `M${sx} ${sy}H${right - radius}Q${right} ${sy} ${right} ${sy + radius}V${lane - radius}Q${right} ${lane} ${right - radius} ${lane}H${left + radius}Q${left} ${lane} ${left} ${lane + radius}V${ty - radius}Q${left} ${ty} ${left + radius} ${ty}H${tx}`
}
async function fit() {
  if (!props.nodes.length || !pane.value) return fitView(FIT)
  const left = Math.min(...boxes.value.map((box) => box.x))
  const top = Math.min(...boxes.value.map((box) => box.y))
  const right = Math.max(...boxes.value.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.value.map((box) => box.y + box.height))
  if (props.mode === 'run' || props.grow) {
    const wide = Math.max(props.readable, Math.min(1, (pane.value.clientWidth - 2 * margin) / (right - left)))
    const next = `${Math.round(Math.min(GROWN.most[props.mode], Math.max(GROWN.least, (bottom - top) * wide + 2 * margin + GROWN.bar)))}px`
    if (grown.value !== next) {
      grown.value = next
      await nextTick()
      if (!pane.value) return
    }
  }
  const { clientWidth: width, clientHeight: height } = pane.value
  const fitted = Math.min(1, (width - 2 * margin) / (right - left), (height - 2 * margin) / (bottom - top))
  // Where the cards only run on downward on a phone, their width decides the zoom.
  const zoom = fitted >= props.readable ? fitted : width < 480 ? Math.max(props.readable, Math.min(1, (width - 2 * margin) / (right - left))) : props.readable
  const x = fitted >= props.readable ? (width - (right - left) * zoom) / 2 - left * zoom : margin - left * zoom
  const y = Math.max(margin, (height - (bottom - top) * zoom) / 2) - top * zoom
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
watch(() => props.nodes.map((node) => node.id).join(' '), () => void nextTick(() => afterDraw()))
// The pane narrows when the page around it settles, such as a list of parts that appears.
let resized: ResizeObserver | null = null
let paneWidth = 0
let paneHeight = 0
// Once a person moved the picture, only another width fits it again.
let touched = false
const touch = () => { touched = true }
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !pane.value) return
  resized = new ResizeObserver(([entry]) => {
    const next = Math.round(entry?.contentRect.width ?? 0)
    const tall = Math.round(entry?.contentRect.height ?? 0)
    const wider = next !== paneWidth
    if (wider && next) emit('room', Math.floor((next - 2 * margin) / props.readable))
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
  for (const node of event.nodes) emit('move', node.id, { x: Math.round(node.position.x), y: Math.round(node.position.y) })
}

function relayout() {
  emit('layout')
  void nextTick(() => fit())
}
</script>

<template>
  <div class="workflow-canvas surface flex flex-col overflow-hidden" :style="{ height: grown ?? height }">
    <div ref="pane" class="relative min-h-0 flex-1">
      <div class="absolute inset-0 bg-background">
        <VueFlow
          :nodes="nodes"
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
          @edge-click="(event: EdgeMouseEvent) => emit('inspect', event.edge as unknown as CanvasEdge)"
        >
          <Background :gap="18" />
          <MiniMap v-if="nodes.length > MINIMAP_LIMIT" pannable zoomable />
          <template #edge-fold="edge">
            <BaseEdge :id="edge.id" :path="foldPath(edge.sourceX, edge.sourceY, edge.targetX, edge.targetY, edge.data.lane)" />
          </template>
          <template #node-wf-add>
            <div class="relative" data-next-step>
              <Handle :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
              <Button class="nodrag" @click.stop="emit('add')"><Plus class="size-4" /> Add tool</Button>
            </div>
          </template>
          <template #node-wf-input="{ data }">
            <WorkflowInputNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-step="{ data }">
            <WorkflowStepNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-subworkflow="{ data }">
            <WorkflowSubworkflowNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-output="{ data }">
            <WorkflowOutputNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-run-step="{ data }">
            <WorkflowRunStepNode :data="data" @open="(step: RunStepNodeData) => emit('open', step)" @expand="(step: string) => emit('expand', step)" />
          </template>
          <template #node-wf-trigger="{ data }">
            <TriggerNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-conditions="{ data }">
            <ConditionsNode :data="data" @configure="(id: string) => emit('configure', id)" />
          </template>
          <template #node-wf-stage="{ data }">
            <StageNode :data="data" @configure="(id: string) => emit('configure', id)" />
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
  fill: hsl(var(--muted-foreground) / 0.45);
}
.workflow-canvas .vue-flow__node {
  padding: 0;
  border: none;
  background: transparent;
  width: auto;
}
.workflow-canvas .vue-flow__edge-path,
.workflow-canvas .legend-plain {
  stroke: hsl(var(--muted-foreground) / 0.6);
  stroke-width: 1.75;
}
.workflow-canvas .vue-flow__edge.is-scatter .vue-flow__edge-path,
.workflow-canvas .legend-scatter {
  stroke: hsl(var(--muted-foreground) / 0.6);
  stroke-width: 1.75;
  stroke-dasharray: 6 4;
}
.workflow-canvas .vue-flow__edge.is-unknown .vue-flow__edge-path,
.workflow-canvas .legend-unknown {
  stroke: rgb(245 158 11);
  stroke-width: 1.75;
}
.workflow-canvas .vue-flow__edge.is-bad .vue-flow__edge-path,
.workflow-canvas .legend-bad {
  stroke: hsl(var(--destructive));
  stroke-width: 2;
}
.workflow-canvas .vue-flow__edge.is-scatter.is-unknown .vue-flow__edge-path,
.workflow-canvas .vue-flow__edge.is-scatter.is-bad .vue-flow__edge-path {
  stroke-dasharray: 6 4;
}
.workflow-canvas .vue-flow__edge.selected .vue-flow__edge-path {
  stroke-width: 2.5;
}
.workflow-canvas .vue-flow__handle {
  width: 9px;
  height: 9px;
  background: hsl(var(--primary));
  border: 2px solid hsl(var(--card));
}
.workflow-canvas .vue-flow__handle[data-handleid='flow-in'],
.workflow-canvas .vue-flow__handle[data-handleid='flow-out'] {
  background: hsl(var(--card));
  border-color: hsl(var(--primary) / 0.55);
}
.workflow-canvas .vue-flow__handle.connectingfrom,
.workflow-canvas .vue-flow__handle.valid {
  background: rgb(16 185 129);
}
.workflow-canvas .vue-flow__edge.is-start .vue-flow__edge-path,
.workflow-canvas .legend-start {
  stroke: hsl(var(--primary) / 0.55);
  stroke-width: 1.75;
}
.workflow-canvas .vue-flow__edge.is-after .vue-flow__edge-path,
.workflow-canvas .legend-after {
  stroke: hsl(var(--primary) / 0.55);
  stroke-width: 1.75;
  stroke-dasharray: 2 4;
}
.workflow-canvas .vue-flow__edge-textbg {
  fill: hsl(var(--card));
}
.workflow-canvas .vue-flow__edge-text {
  fill: hsl(var(--muted-foreground));
  font-size: 11px;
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
