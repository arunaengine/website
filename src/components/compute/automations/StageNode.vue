<script setup lang="ts">
// One step around the tools on the Studio's canvas: its name, its kind, what it does and Configure.
import { Handle, Position } from '@vue-flow/core'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FLOW_IN, FLOW_OUT, type StageNodeData } from '@/components/compute/workflows/nodeData'
import { STEP_ICONS } from './icons'

defineProps<{ data: StageNodeData }>()
const emit = defineEmits<{ (e: 'configure', id: string): void }>()
</script>

<template>
  <div class="surface w-[260px] text-left" :class="data.warning ? 'border-amber-500/70' : ''" :data-stage="data.name">
    <div class="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <Handle :id="FLOW_IN" type="target" :position="Position.Left" :connectable="false" />
      <IconTile :icon="STEP_ICONS[data.stageKind]" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate font-mono text-xs font-semibold text-foreground" :title="data.name">{{ data.name }}</p>
        <p class="text-[11px] text-muted-foreground">{{ data.title }}</p>
      </div>
      <Handle :id="FLOW_OUT" type="source" :position="Position.Right" :connectable="false" />
    </div>
    <p class="px-3 py-2 text-xs text-foreground">{{ data.line }}</p>
    <p v-if="data.warning" class="border-t border-border px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">{{ data.warning }}</p>
    <div class="border-t border-border px-3 py-1.5">
      <Button variant="outline" size="sm" class="nodrag h-7 w-full text-xs" @click.stop="emit('configure', data.id)">{{ data.editable ? 'Configure' : 'Details' }}</Button>
    </div>
  </div>
</template>
