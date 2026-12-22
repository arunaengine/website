<script setup lang="ts">
// A workflow input: its name and one port to wire into steps.
import { Handle, Position } from '@vue-flow/core'
import { FileInput } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import type { Direction } from '@/lib/workflows/graphLayout'
import CardConfigure from './CardConfigure.vue'
import { FLOW_IN, handleOut, type InputNodeData } from './nodeData'

defineProps<{ data: InputNodeData; direction: Direction }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface relative flex items-center gap-2.5 px-3 py-2.5 text-left" :data-input="data.name">
    <Handle v-if="data.flow" :id="FLOW_IN" type="target" :position="direction === 'right' ? Position.Left : Position.Top" :connectable="false" />
    <IconTile :icon="FileInput" size="sm" />
    <div class="min-w-0 flex-1">
      <!-- What it is comes first, so an input is never taken for a step of the same name. -->
      <p v-if="!data.others && data.name.toLowerCase() !== 'input'" class="text-xs text-muted-foreground" :title="data.port.formatLabels.join(', ') || undefined">Input</p>
      <p class="line-clamp-2 text-sm font-semibold text-foreground [overflow-wrap:anywhere]" :title="data.name">{{ data.name }}</p>
      <!-- Inputs of a run that feed no step it shows; the Inputs tab holds their values. -->
      <p v-if="data.others" class="line-clamp-2 text-xs text-muted-foreground" :title="data.others.join(', ')">{{ data.others.join(', ') }}</p>
    </div>
    <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    <Handle v-if="!data.others" :id="handleOut(data.port.name)" type="source" :position="direction === 'right' ? Position.Right : Position.Bottom" :connectable="data.editable" />
  </div>
</template>
