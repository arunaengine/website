<script setup lang="ts">
// A workflow input: its name, what it delivers, and one output port to wire into steps.
import { Handle, Position } from '@vue-flow/core'
import { FileInput } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import CardConfigure from './CardConfigure.vue'
import PortPills from './PortPills.vue'
import { FLOW_IN, handleOut, type InputNodeData } from './nodeData'

defineProps<{ data: InputNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[200px] text-left" :data-input="data.name">
    <div class="relative flex items-center gap-2 px-3 pt-2">
      <Handle v-if="data.flow" :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
      <IconTile :icon="FileInput" size="xs" />
      <p class="min-w-0 flex-1 truncate text-xs font-semibold text-foreground" :title="data.name">{{ data.name }}</p>
      <span class="text-[11px] text-muted-foreground">Input</span>
      <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    </div>
    <div class="relative flex items-center gap-1.5 pb-2 pl-3 pr-3 pt-1 text-[11px]">
      <PortPills :port="data.port" />
      <Handle :id="handleOut(data.port.name)" type="source" :position="Position.Right" :connectable="data.editable" />
    </div>
  </div>
</template>
