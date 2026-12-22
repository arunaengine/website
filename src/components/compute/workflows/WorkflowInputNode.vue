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
  <div class="surface relative flex w-[200px] items-center gap-2.5 px-3 py-2.5 text-left" :data-input="data.name">
    <Handle v-if="data.flow" :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
    <IconTile :icon="FileInput" tone="sky" size="sm" />
    <div class="min-w-0 flex-1">
      <p class="truncate text-[13px] font-semibold leading-[18px] text-foreground" :title="data.name">{{ data.name }}</p>
      <!-- Inputs of a run that feed no step it shows; the Inputs tab holds their values. -->
      <p v-if="data.others" class="line-clamp-2 text-xs text-muted-foreground" :title="data.others.join(', ')">{{ data.others.join(', ') }}</p>
      <p v-else class="truncate text-xs text-muted-foreground"><PortPills :port="data.port" lead="Input" /></p>
    </div>
    <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    <Handle v-if="!data.others" :id="handleOut(data.port.name)" type="source" :position="Position.Right" :connectable="data.editable" />
  </div>
</template>
