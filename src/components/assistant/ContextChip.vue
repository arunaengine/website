<script setup lang="ts">
// A thing that goes with the next message, and the button that takes it out. A page that was taken
// out keeps its place, dashed, so one press puts it back.
import { Plus, X } from '@lucide/vue'
import IconButton from '@/components/ui/IconButton.vue'

const props = defineProps<{ label?: string; name: string; out?: boolean }>()
const emit = defineEmits<{ (e: 'toggle'): void }>()
</script>

<template>
  <span
    class="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full border pl-3 pr-0.5 text-xs"
    :class="props.out ? 'border-dashed border-input text-muted-foreground' : 'border-tone-quiet-edge bg-tone-quiet-ground text-tone-quiet'"
    :title="props.name"
  >
    <span v-if="props.label" class="shrink-0">{{ props.label }}</span>
    <span class="min-w-0 truncate" :class="props.out ? '' : 'font-medium'">{{ props.name }}</span>
    <IconButton :label="props.out ? 'Put it back into the message' : 'Take it out of the message'" class="size-6 shrink-0 rounded-full" @click="emit('toggle')">
      <component :is="props.out ? Plus : X" class="size-3.5" />
    </IconButton>
  </span>
</template>
