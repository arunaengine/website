<script setup lang="ts">
// The workflow graph: inputs, steps and outputs with typed ports. Dragging from an output port to
// an input port wires them; a wire that maps over a list is dashed, an unknown fit is amber and a
// wire that does not fit is red. Clicking a wire opens its inspector.
import { nextTick, watch } from 'vue'
import { useVueFlow, VueFlow, type Connection, type EdgeMouseEvent, type NodeDragEvent } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import Button from '@/components/ui/Button.vue'
import WorkflowInputNode from './WorkflowInputNode.vue'
import WorkflowOutputNode from './WorkflowOutputNode.vue'
import WorkflowRunStepNode from './WorkflowRunStepNode.vue'
import WorkflowStepNode from './WorkflowStepNode.vue'
import WorkflowSubworkflowNode from './WorkflowSubworkflowNode.vue'
import { portOf, type CanvasEdge, type CanvasNode, type RunStepNodeData } from './nodeData'
import type { End } from '@/lib/workflows/composedModel'
import { LayoutGrid } from '@lucide/vue'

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
  }>(),
  { mode: 'studio', accepts: undefined, height: '100%', focus: null },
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
}>()

const MINIMAP_LIMIT = 20
const FIT = { padding: 0.2, maxZoom: 1, duration: 0 }
const { fitView, onNodesInitialized } = useVueFlow()
onNodesInitialized(() => void fitView(FIT))
watch(() => props.nodes.length, () => void nextTick(() => fitView(FIT)))
// Jumping to a node from a diagnostic centres it.
watch(() => props.focus, (id) => {
  if (id) void nextTick(() => fitView({ ...FIT, nodes: [id], maxZoom: 1.2 }))
})

const endsOf = (connection: Connection): [End, End] => [
  { node: connection.source, port: portOf(connection.sourceHandle) },
  { node: connection.target, port: portOf(connection.targetHandle) },
]

function valid(connection: Connection): boolean {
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
  void nextTick(() => fitView(FIT))
}
</script>

<template>
  <div class="workflow-canvas surface relative overflow-hidden" :style="{ height }">
    <div class="absolute inset-0 bg-muted/30">
      <VueFlow
        :nodes="nodes"
        :edges="edges"
        :nodes-connectable="editable"
        :nodes-draggable="true"
        :edges-updatable="false"
        :delete-key-code="null"
        :zoom-on-double-click="false"
        :min-zoom="0.1"
        :max-zoom="1.5"
        :is-valid-connection="valid"
        @connect="connected"
        @node-drag-stop="moved"
        @edge-click="(event: EdgeMouseEvent) => emit('inspect', event.edge as unknown as CanvasEdge)"
      >
        <Background :gap="18" />
        <MiniMap v-if="nodes.length > MINIMAP_LIMIT" pannable zoomable />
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
      </VueFlow>
    </div>
    <Controls :show-interactive="false" />
    <div class="absolute right-3 top-3 z-10 flex gap-2">
      <Button v-if="mode === 'studio'" variant="outline" size="sm" class="h-7 bg-card/90 text-xs" @click="relayout"><LayoutGrid class="size-3.5" /> Auto layout</Button>
      <Button v-else variant="outline" size="sm" class="h-7 bg-card/90 text-xs" @click="fitView(FIT)"><LayoutGrid class="size-3.5" /> Fit view</Button>
    </div>
    <ul class="absolute bottom-3 right-3 z-10 flex flex-wrap gap-x-3 gap-y-1 rounded-md border border-border/70 bg-card/90 px-2.5 py-1.5 text-[11px] text-muted-foreground" aria-label="Kinds of wire">
      <li class="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" class="legend-plain" /></svg>One run</li>
      <li class="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" class="legend-scatter" /></svg>Scatter</li>
      <template v-if="mode === 'studio'">
        <li class="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" class="legend-unknown" /></svg>Unchecked</li>
        <li class="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" class="legend-bad" /></svg>Does not fit</li>
      </template>
    </ul>
  </div>
</template>

<style>
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/controls/dist/style.css';
@import '@vue-flow/minimap/dist/style.css';

.workflow-canvas .vue-flow__background circle {
  fill: hsl(var(--muted-foreground) / 0.35);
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
.workflow-canvas .vue-flow__handle.connectingfrom,
.workflow-canvas .vue-flow__handle.valid {
  background: rgb(16 185 129);
}
.workflow-canvas .vue-flow__controls {
  overflow: hidden;
  border: 1px solid hsl(var(--border));
  border-radius: 0.375rem;
  box-shadow: none;
}
.workflow-canvas .vue-flow__controls-button {
  background: hsl(var(--card));
  border-bottom-color: hsl(var(--border));
  color: hsl(var(--foreground));
}
.workflow-canvas .vue-flow__controls-button svg {
  fill: currentColor;
}
.workflow-canvas .vue-flow__controls-button:hover {
  background: hsl(var(--accent));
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
