<script setup lang="ts">
// The Create window of the Desk: the Catalog's Create entries as a window, for a person who wants
// them at hand. Each entry opens its builder as in the Catalog.
import { ref } from 'vue'
import CreateCards from '../CreateCards.vue'

const creates = ref<number | null>(null)
</script>

<template>
  <div class="h-full min-h-0 p-3">
    <CreateCards compact @count="(value: number) => (creates = value)" />
    <p v-if="creates === 0" class="text-sm text-muted-foreground">Nothing to create here. Your role in this group only reads, or its features are off.</p>
  </div>
</template>
