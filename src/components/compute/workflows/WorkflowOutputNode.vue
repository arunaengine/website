<script setup lang="ts">
// A workflow output: the step output it publishes comes in on its one port.
import { Handle, Position } from '@vue-flow/core'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import { FLOW_OUT, handleIn, type OutputNodeData } from './nodeData'

defineProps<{ data: OutputNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[200px] text-left" :class="data.connected ? '' : 'border-amber-500/70'" :data-output="data.name">
    <div class="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <Handle :id="handleIn(data.name)" type="target" :position="Position.Left" :connectable="data.editable" />
      <p class="min-w-0 flex-1 truncate text-xs font-semibold text-foreground" :title="data.name">{{ data.name }}</p>
      <Badge variant="outline" size="sm">Output</Badge>
      <Handle v-if="data.flow" :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
    </div>
    <p v-if="!data.connected" class="px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">Not connected</p>
    <div v-if="data.editable" class="border-t border-border px-3 py-1.5">
      <Button variant="outline" size="sm" class="nodrag h-7 w-full text-xs" @click.stop="emit('configure', data.id)">Configure</Button>
    </div>
  </div>
</template>
