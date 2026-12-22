<script setup lang="ts">
// Beside the bucket list of a visitor while no bucket is open.
import EmptyState from '@/components/ui/EmptyState.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { Boxes, FolderOpen } from '@lucide/vue'
</script>

<template>
  <div class="min-w-0 self-start">
    <SectionHeading title="Files" :icon="FolderOpen" />
    <EmptyState :icon="Boxes" title="Choose a bucket" />
  </div>
</template>
