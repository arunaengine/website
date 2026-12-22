<script setup lang="ts">
// A realm by name with the start of its id, so equal names stay distinguishable.
import { shortId } from '@/composables/aruna/format'

defineProps<{ realmId: string; name?: string }>()
</script>

<template>
  <span
    class="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card/80 px-2 py-0.5 text-xs font-medium text-foreground/90"
    :title="`Realm ${realmId}`"
  >
    <span class="truncate">{{ name || 'Unknown realm' }}</span>
    <span class="font-mono text-xs font-normal text-muted-foreground">{{ shortId(realmId) }}</span>
  </span>
</template>
