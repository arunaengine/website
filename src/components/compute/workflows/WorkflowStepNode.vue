<script setup lang="ts">
// One tool step on the canvas: its name, the tool with its version, and what a person must know
// about it. In the Studio its ports stand where wires enter and leave: at the sides of a graph that
// runs to the right, at the top and the bottom of one that runs down.
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { GitBranch, Wrench } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import IconTile from '@/components/ui/IconTile.vue'
import type { Direction } from '@/lib/workflows/graphLayout'
import CardConfigure from './CardConfigure.vue'
import PortList from './PortList.vue'
import { FLOW_IN, FLOW_OUT, RUN_IN, RUN_OUT, stepMarks, type StepNodeData } from './nodeData'

const props = defineProps<{ data: StepNodeData; direction: Direction; subworkflow?: boolean }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()

const frame = computed(() => [
  props.subworkflow ? 'border-dashed' : '',
  props.data.fit === 'does_not_fit' ? 'border-mark-failed' : props.data.fit === 'unknown' ? 'border-mark-warn' : '',
])
const ends = computed(() => (props.direction === 'right' ? { in: Position.Left, out: Position.Right } : { in: Position.Top, out: Position.Bottom }))
const marks = computed(() => stepMarks(props.data))
// The tool is named only where its name says more than the step's.
const tool = computed(() => [props.data.tool.toLowerCase() === props.data.title.toLowerCase() ? '' : props.data.tool, props.data.version].filter(Boolean).join(' '))
</script>

<template>
  <div class="surface relative text-left" :class="frame" :data-step="data.id">
    <template v-if="!data.ports || data.flow">
      <Handle :id="data.ports ? FLOW_IN : RUN_IN" type="target" :position="ends.in" :connectable="false" :style="data.ports && direction === 'right' ? { top: '28px' } : undefined" />
      <Handle :id="data.ports ? FLOW_OUT : RUN_OUT" type="source" :position="ends.out" :connectable="false" :style="data.ports && direction === 'right' ? { top: '28px' } : undefined" />
      <!-- A read graph of tools with starts around it joins both to whole cards. -->
      <template v-if="!data.ports && data.flow">
        <Handle :id="FLOW_IN" type="target" :position="ends.in" :connectable="false" />
        <Handle :id="FLOW_OUT" type="source" :position="ends.out" :connectable="false" />
      </template>
    </template>
    <PortList v-if="data.ports && direction === 'down'" :ports="data.inputs" side="top" :connectable="data.editable" />
    <div class="flex items-center gap-2.5 px-3" :class="data.ports && direction === 'down' ? 'py-1.5' : 'py-2.5'">
      <IconTile :icon="subworkflow ? GitBranch : Wrench" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="line-clamp-2 text-[13px] font-semibold leading-[18px] text-foreground [overflow-wrap:anywhere]" :title="data.title">{{ data.title }}</p>
        <p v-if="tool" class="truncate text-xs text-muted-foreground" :title="tool">{{ tool }}</p>
      </div>
      <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    </div>
    <div v-if="marks.length" class="flex flex-wrap gap-1 px-3 pb-2">
      <Badge v-for="mark in marks" :key="mark.label" :variant="mark.look" size="sm" :title="mark.title">{{ mark.label }}</Badge>
    </div>
    <div v-if="data.ports && direction === 'right' && (data.inputs.length || data.outputs.length)" class="flex justify-between gap-3 border-t border-border-subtle py-1">
      <PortList :ports="data.inputs" side="left" :connectable="data.editable" />
      <PortList :ports="data.outputs" side="right" :connectable="data.editable" />
    </div>
    <PortList v-if="data.ports && direction === 'down'" :ports="data.outputs" side="bottom" :connectable="data.editable" />
  </div>
</template>
