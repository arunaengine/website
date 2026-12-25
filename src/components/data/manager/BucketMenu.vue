<script setup lang="ts">
// The "..." menu of one bucket in the full-width list: what a person does with a bucket without opening it.
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { Ellipsis, FolderSync, Settings, Trash2 } from '@lucide/vue'

defineProps<{
  bucket: string
  /** The node that holds it; null for the connected node. */
  nodeId: string | null
  groupId: string
  /** The person may write in the group, so settings and delete are theirs. */
  writes: boolean
  /** Desktop: the bucket can be linked to a folder on this computer. */
  linkable?: boolean
  /** Stored on several nodes; deleted in the bucket settings. */
  distributed?: boolean
}>()
const emit = defineEmits<{ (e: 'link'): void; (e: 'delete'): void }>()
</script>

<template>
  <DropdownMenu v-if="writes || linkable">
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="icon" class="size-8" :aria-label="`Actions for ${bucket}`" :title="`Actions for ${bucket}`">
        <Ellipsis class="size-4" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem v-if="writes" as-child>
        <RouterLink :to="{ name: 'bucket-storage', params: { bucketId: bucket }, query: { ...(nodeId ? { node: nodeId } : {}), ...(groupId ? { group: groupId } : {}) } }"><Settings class="size-4" /> Settings</RouterLink>
      </DropdownMenuItem>
      <DropdownMenuItem v-if="linkable" @click="emit('link')"><FolderSync class="size-4" /> Link a local folder</DropdownMenuItem>
      <template v-if="writes && !distributed">
        <DropdownMenuSeparator />
        <DropdownMenuItem class="text-destructive focus:text-destructive" @click="emit('delete')"><Trash2 class="size-4" /> Delete bucket</DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
