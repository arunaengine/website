<script setup lang="ts">
// Deleting a bucket stored on more nodes removes it everywhere. Writes stop at once; the nodes
// delete their own buckets after every coordinator has fenced its ranges.
import { ref } from 'vue'
import DeletionNotice from '@/components/distributed/DeletionNotice.vue'
import SetDeleteDialog from '@/components/distributed/SetDeleteDialog.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Button from '@/components/ui/Button.vue'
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
  <section class="surface" aria-label="Delete bucket">
    <SettingRow label="Delete bucket" :icon="Trash2">
      {{ admin ? 'With all files and versions on every node' : 'Only group admins can delete this bucket' }}
      <template v-if="admin && !bucket.live?.deletion && !requested" #action>
        <Button variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="open = true">Delete</Button>
      </template>
    </SettingRow>
    <DeletionNotice v-if="bucket.live?.deletion" :deletion="bucket.live.deletion" class="mx-5 mb-5" />
    <Notice v-else-if="requested" tone="warning" title="Deleting" class="mx-5 mb-5">Writes have stopped. Every node deletes its bucket, which can take a minute.</Notice>
    <SetDeleteDialog v-model:open="open" :bucket="bucket" @changed="deleted" />
  </section>
</template>
