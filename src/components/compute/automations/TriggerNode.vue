<script setup lang="ts">
// One trigger on the Studio's canvas: its kind, the sentence of its values and Configure.
import { Handle, Position } from '@vue-flow/core'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FLOW_OUT, type TriggerNodeData } from '@/components/compute/workflows/nodeData'
import { TRIGGER_ICONS } from './icons'

defineProps<{ data: TriggerNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[260px] text-left" :data-trigger="data.index">
    <div class="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <IconTile :icon="TRIGGER_ICONS[data.triggerKind]" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-xs font-semibold text-foreground">{{ data.title }}</p>
        <p class="text-[11px] text-muted-foreground">Trigger</p>
      </div>
      <Handle :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
    </div>
    <p class="px-3 py-2 text-xs text-foreground">{{ data.line }}</p>
    <div class="border-t border-border px-3 py-1.5">
      <Button variant="outline" size="sm" class="nodrag h-7 w-full text-xs" @click.stop="emit('configure', data.id)">{{ data.editable ? 'Configure' : 'Details' }}</Button>
    </div>
  </div>
</template>
