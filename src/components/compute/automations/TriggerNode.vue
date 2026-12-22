<script setup lang="ts">
// One trigger on the Studio's canvas: its kind, the sentence of its values and Configure.
import { Handle, Position } from '@vue-flow/core'
import CardConfigure from '@/components/compute/workflows/CardConfigure.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FLOW_OUT, type TriggerNodeData } from '@/components/compute/workflows/nodeData'
import type { Direction } from '@/lib/workflows/graphLayout'
import { TRIGGER_ICONS } from './icons'

defineProps<{ data: TriggerNodeData; direction: Direction }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface relative text-left" :data-trigger="data.index">
    <Handle :id="FLOW_OUT" type="source" :position="direction === 'right' ? Position.Right : Position.Bottom" :connectable="false" />
    <div class="flex items-center gap-2.5 px-3 py-2.5">
      <IconTile :icon="TRIGGER_ICONS[data.triggerKind]" tone="indigo" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13px] font-semibold leading-[18px] text-foreground">{{ data.title }}</p>
        <p class="text-xs text-muted-foreground">Trigger</p>
      </div>
      <CardConfigure :label="data.editable ? 'Configure' : 'Details'" @click.stop="emit('configure', data.id)" />
    </div>
    <p v-if="data.line !== data.title" class="px-3 pb-2.5 text-xs text-foreground">{{ data.line }}</p>
  </div>
</template>
