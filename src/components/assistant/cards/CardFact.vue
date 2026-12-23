<script setup lang="ts">
// One fact of a card: a gray label above its value.
defineProps<{ label: string }>()
</script>

<template>
  <div class="min-w-0"><dt class="type-label">{{ label }}</dt><dd class="mt-0.5 break-words text-foreground"><slot /></dd></div>
</template>
