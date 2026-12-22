<script setup lang="ts">
// A workflow output: the step output it publishes comes in on its one port.
import { FileOutput } from '@lucide/vue'
import { Handle, Position } from '@vue-flow/core'
import IconTile from '@/components/ui/IconTile.vue'
import type { Direction } from '@/lib/workflows/graphLayout'
import CardConfigure from './CardConfigure.vue'
import { FLOW_OUT, handleIn, type OutputNodeData } from './nodeData'

defineProps<{ data: OutputNodeData; direction: Direction }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface relative flex items-center gap-2.5 px-3 py-2.5 text-left" :class="[data.connected ? '' : 'border-mark-warn', data.planned ? 'border-dashed border-mark-navy shadow-none!' : '']" :data-output="data.name">
    <Handle :id="handleIn(data.name)" type="target" :position="direction === 'right' ? Position.Left : Position.Top" :connectable="data.editable" />
    <IconTile :icon="FileOutput" size="sm" />
    <div class="min-w-0 flex-1">
      <!-- What it is comes first, so an output is never taken for the step of the same name. -->
      <p v-if="data.connected" class="text-xs text-muted-foreground">{{ data.planned ? 'Planned output' : 'Output' }}</p>
      <p v-else class="text-xs text-status-warn">Not connected</p>
      <p class="line-clamp-2 text-sm font-semibold text-foreground [overflow-wrap:anywhere]" :title="data.name">{{ data.name }}</p>
    </div>
    <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    <Handle v-if="data.flow" :id="FLOW_OUT" type="source" :position="direction === 'right' ? Position.Right : Position.Bottom" :connectable="false" />
  </div>
</template>
