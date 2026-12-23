<script setup lang="ts">
// A bucket or folder listing the assistant asked to show. Every file links into the data browser once
// the bucket is known.
import { computed } from 'vue'
import BucketLink from '@/components/assistant/BucketLink.vue'
import CardFrame from '@/components/assistant/cards/CardFrame.vue'
import TreeRows from '@/components/assistant/cards/TreeRows.vue'
import type { TreeView } from '@/lib/assistant/types'
import { formatCount } from '@/lib/formatCount'
import { FolderTree } from '@lucide/vue'

const props = defineProps<{ view: TreeView }>()

const files = computed(() => props.view.entries.filter((entry) => entry.kind !== 'folder').length)
</script>

<template>
  <CardFrame :icon="FolderTree" :title="view.title" :meta="`${formatCount(files)} ${files === 1 ? 'file' : 'files'}`">
    <p v-if="view.bucket" class="border-b border-border-subtle px-3 py-1.5 text-xs">
      <BucketLink :bucket="view.bucket" class="break-all text-primary hover:underline" :title="`Open the bucket ${view.bucket}`">{{ view.bucket }}</BucketLink>
    </p>
    <TreeRows :entries="view.entries" :bucket="view.bucket" />
    <p v-if="view.dropped" class="border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">{{ formatCount(view.dropped) }} more are not listed here</p>
    <template #large><TreeRows :entries="view.entries" :bucket="view.bucket" large /></template>
  </CardFrame>
</template>
