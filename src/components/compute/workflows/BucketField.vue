<script setup lang="ts">
// One bucket of a form: the chosen one with a way to change it, or the chooser that searches the
// nodes by name and pages their cursor. A choice names the node that holds it.
import Button from '@/components/ui/Button.vue'
import type { BucketSearchHit } from '@/lib/api'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import BucketChooser from './BucketChooser.vue'

defineProps<{ label: string; modelValue: string; nodeId?: string | null; groupId?: string; disabled?: boolean; keep?: (hit: BucketSearchHit) => boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'choose', bucket: { bucket: string; nodeId: string; groupId: string }): void
}>()

function choose(bucket: { bucket: string; nodeId: string; groupId: string }) {
  emit('update:modelValue', bucket.bucket)
  emit('choose', bucket)
}
</script>

<template>
  <div role="group" :aria-label="label" class="space-y-1 text-xs">
    <p class="font-medium text-foreground">{{ label }}</p>
    <div v-if="modelValue" class="flex items-center gap-2">
      <span class="min-w-0 flex-1 truncate font-mono text-foreground" :title="modelValue">{{ modelValue }}</span>
      <NodeLabel v-if="nodeId" :node-id="nodeId" size="sm" class="shrink-0" />
      <Button v-if="!disabled" variant="outline" size="sm" :aria-label="`Change ${label.toLowerCase()}`" @click="emit('update:modelValue', '')">Change</Button>
    </div>
    <BucketChooser v-else-if="!disabled" :group-id="groupId" :keep="keep" @choose="choose" />
    <p v-else class="text-muted-foreground">None chosen</p>
  </div>
</template>
