<script setup lang="ts">
// Points at the question of the storage feature guide that matches the setting next to it.
import DocsLink from '@/components/ui/DocsLink.vue'
import { STORAGE_QUESTIONS, type StorageQuestion } from '@/lib/distribution'

defineProps<{ question: StorageQuestion; icon?: boolean; button?: boolean }>()
</script>

<template>
  <DocsLink
    topic="storage-features"
    :section="STORAGE_QUESTIONS[question]"
    :icon="icon"
    :button="button"
    :label="icon ? undefined : 'Storage guide'"
  />
</template>
