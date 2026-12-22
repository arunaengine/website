<script setup lang="ts">
// The always visible button in the head of a card on the workflow canvas that opens its settings.
import Button from '@/components/ui/Button.vue'
import { Settings2 } from '@lucide/vue'

withDefaults(defineProps<{ label?: string }>(), { label: 'Configure' })
</script>

<template>
  <Button variant="outline" size="icon-sm" class="card-configure nodrag -my-1 -mr-1.5 size-7 shrink-0" :aria-label="label" :title="label">
    <Settings2 class="size-3.5" />
  </Button>
</template>
