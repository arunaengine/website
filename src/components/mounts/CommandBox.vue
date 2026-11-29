<script setup lang="ts">
// Lines to copy, in the markup of the "CLI usage" box of the key dialog: they wrap instead of scrolling.
import CopyButton from '@/components/ui/CopyButton.vue'

defineProps<{ text: string; label: string }>()
</script>

<template>
  <div class="relative rounded-md border border-border bg-muted/40 py-2 pl-3 pr-10">
    <pre class="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90">{{ text }}</pre>
    <div class="absolute right-2 top-2"><CopyButton :value="text" :label="label" /></div>
  </div>
</template>
