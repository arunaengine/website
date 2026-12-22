<script setup lang="ts">
// The tool palette in the shared centered modal, for windows narrower than 1024 px.
import { Blocks } from '@lucide/vue'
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
  <DetailDialog :open="open" fit content-class="max-w-2xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="Blocks">Parts and tools</DialogTitle>
      <DialogDescription class="sr-only">Add a part to the workflow.</DialogDescription>
    </template>
    <div class="surface divide-y divide-border-subtle">
      <slot />
      <ToolPalette
        v-if="editable"
        class="p-3"
        :group-id="groupId"
        :editable="editable"
        @add="(tool: ToolSummary) => { emit('add', tool); emit('update:open', false) }"
        @extract="emit('extract'); emit('update:open', false)"
      />
    </div>
  </DetailDialog>
</template>
