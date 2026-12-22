<script setup lang="ts">
// One step around the tools on the Studio's canvas: its name, its kind, what it does and Configure.
import { Handle, Position } from '@vue-flow/core'
import CardConfigure from '@/components/compute/workflows/CardConfigure.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FLOW_IN, FLOW_OUT, type StageNodeData } from '@/components/compute/workflows/nodeData'
import type { Direction } from '@/lib/workflows/graphLayout'
import { STEP_ICONS } from './icons'

defineProps<{ data: StageNodeData; direction: Direction }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface relative text-left" :class="data.warning ? 'border-mark-warn' : ''" :data-stage="data.name">
    <Handle :id="FLOW_IN" type="target" :position="direction === 'right' ? Position.Left : Position.Top" :connectable="false" />
    <Handle :id="FLOW_OUT" type="source" :position="direction === 'right' ? Position.Right : Position.Bottom" :connectable="false" />
    <div class="flex items-center gap-2.5 px-3 pt-2.5">
      <IconTile :icon="STEP_ICONS[data.stageKind]" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13px] font-semibold leading-[18px] text-foreground" :title="data.name">{{ data.name }}</p>
        <p class="text-xs text-muted-foreground">{{ data.title }}</p>
      </div>
      <CardConfigure :label="data.editable ? 'Configure' : 'Details'" @click.stop="emit('configure', data.id)" />
    </div>
    <p class="px-3 pb-2.5 pt-1.5 text-xs text-foreground">{{ data.line }}</p>
    <p v-if="data.warning" class="border-t border-border-subtle px-3 py-1.5 text-xs text-status-warn">{{ data.warning }}</p>
  </div>
</template>
