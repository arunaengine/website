<script setup lang="ts">
// A workflow output: the step output it publishes comes in on its one port.
import { FileOutput } from '@lucide/vue'
import { Handle, Position } from '@vue-flow/core'
import IconTile from '@/components/ui/IconTile.vue'
import CardConfigure from './CardConfigure.vue'
import { FLOW_OUT, handleIn, type OutputNodeData } from './nodeData'

defineProps<{ data: OutputNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface relative flex w-[200px] items-center gap-2.5 px-3 py-2.5 text-left" :class="data.connected ? '' : 'border-amber-500/70'" :data-output="data.name">
    <Handle :id="handleIn(data.name)" type="target" :position="Position.Left" :connectable="data.editable" />
    <IconTile :icon="FileOutput" tone="sky" size="sm" />
    <div class="min-w-0 flex-1">
      <p class="truncate text-[13px] font-semibold leading-[18px] text-foreground" :title="data.name">{{ data.name }}</p>
      <p v-if="data.connected" class="text-xs text-muted-foreground">Output</p>
      <p v-else class="text-xs text-amber-700 dark:text-amber-300">Not connected</p>
    </div>
    <CardConfigure v-if="data.editable" @click.stop="emit('configure', data.id)" />
    <Handle v-if="data.flow" :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
  </div>
</template>
