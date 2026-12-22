<script setup lang="ts">
// One trigger on the Studio's canvas: its kind, the sentence of its values and Configure.
import { Handle, Position } from '@vue-flow/core'
import CardConfigure from '@/components/compute/workflows/CardConfigure.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FLOW_OUT, type TriggerNodeData } from '@/components/compute/workflows/nodeData'
import { TRIGGER_ICONS } from './icons'

defineProps<{ data: TriggerNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[260px] text-left" :data-trigger="data.index">
    <div class="relative flex items-center gap-2 px-3 pt-2">
      <IconTile :icon="TRIGGER_ICONS[data.triggerKind]" tone="indigo" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-xs font-semibold text-foreground">{{ data.title }}</p>
        <p class="text-xs text-muted-foreground">Trigger</p>
      </div>
      <CardConfigure :label="data.editable ? 'Configure' : 'Details'" @click.stop="emit('configure', data.id)" />
      <Handle :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
    </div>
    <p v-if="data.line !== data.title" class="px-3 pt-1.5 text-xs text-foreground">{{ data.line }}</p>
    <div class="h-2.5" aria-hidden="true" />
  </div>
</template>
