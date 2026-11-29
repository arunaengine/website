<script setup lang="ts">
// A workflow input: its name, what it delivers, and one output port to wire into steps.
import { Handle, Position } from '@vue-flow/core'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import PortPills from './PortPills.vue'
import { FLOW_IN, handleOut, type InputNodeData } from './nodeData'

defineProps<{ data: InputNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[200px] text-left" :data-input="data.name">
    <div class="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <Handle v-if="data.flow" :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
      <p class="min-w-0 flex-1 truncate text-xs font-semibold text-foreground" :title="data.name">{{ data.name }}</p>
      <Badge variant="outline" size="sm">Input</Badge>
    </div>
    <div class="relative flex items-center gap-1.5 py-1.5 pl-3 pr-3 text-[11px]">
      <PortPills :port="data.port" />
      <Handle :id="handleOut(data.port.name)" type="source" :position="Position.Right" :connectable="data.editable" />
    </div>
    <div v-if="data.editable" class="border-t border-border px-3 py-1.5">
      <Button variant="outline" size="sm" class="nodrag h-7 w-full text-xs" @click.stop="emit('configure', data.id)">Configure</Button>
    </div>
  </div>
</template>
