<script setup lang="ts">
// Deleting a bucket stored on more nodes removes it everywhere. Writes stop at once; the nodes
// delete their own buckets after every coordinator has fenced its ranges.
import { ref } from 'vue'
import DeletionNotice from '@/components/distributed/DeletionNotice.vue'
import SetDeleteDialog from '@/components/distributed/SetDeleteDialog.vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Notice from '@/components/ui/Notice.vue'
import type { DistributedBucket } from '@/lib/distribution'
import { Trash2 } from '@lucide/vue'

defineProps<{ bucket: DistributedBucket; admin: boolean }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const open = ref(false)
// The node took the deletion; the bucket state may name it only a moment later.
const requested = ref(false)
function deleted() {
  requested.value = true
  emit('changed')
}
</script>

<template>
  <section class="surface flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
    <IconTile :icon="Trash2" tone="failed" size="sm" />
    <div class="min-w-0 flex-1">
      <h2 class="text-sm font-medium text-foreground">Delete bucket</h2>
      <p class="text-[13px] leading-[18px] text-muted-foreground">
        {{ admin ? 'Removes the bucket and all its files on every node' : 'Only group admins can delete this bucket' }}
      </p>
    </div>
    <Button v-if="admin && !bucket.live?.deletion && !requested" variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="open = true">
      <Trash2 class="size-3.5" /> Delete bucket
    </Button>
    <DeletionNotice v-if="bucket.live?.deletion" :deletion="bucket.live.deletion" class="basis-full" />
    <Notice v-else-if="requested" tone="warning" title="Deleting" class="basis-full">Writes have stopped. Every node deletes its bucket, which can take a minute.</Notice>
    <SetDeleteDialog v-model:open="open" :bucket="bucket" @changed="deleted" />
  </section>
</template>
