<script setup lang="ts">
// The tool palette in the shared centered modal, for windows narrower than 1024 px.
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ToolPalette from './ToolPalette.vue'
import type { ToolSummary } from '@/lib/api/workflows'

defineProps<{ open: boolean; groupId: string; editable: boolean }>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'add', tool: ToolSummary): void
  (e: 'extract'): void
}>()
</script>

<template>
  <DetailDialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle class="font-sans tracking-normal text-base font-semibold text-foreground">Tools</DialogTitle>
      <DialogDescription class="mt-1 text-xs text-muted-foreground">Add a tool as a step of the workflow.</DialogDescription>
    </template>
    <ToolPalette
      :group-id="groupId"
      :editable="editable"
      @add="(tool: ToolSummary) => { emit('add', tool); emit('update:open', false) }"
      @extract="emit('extract'); emit('update:open', false)"
    />
  </DetailDialog>
</template>
