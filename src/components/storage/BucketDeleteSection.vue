<script setup lang="ts">
// Deleting the bucket from its settings page, through the one delete dialog.
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import DeleteDialog from '@/components/data/DeleteDialog.vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { forgetBucket } from '@/composables/useAllBuckets'
import { useBuckets } from '@/composables/useBuckets'
import { useBucketShortcuts } from '@/composables/useBucketShortcuts'
import type { DeleteRequest, DeletionResult } from '@/lib/deletion/request'
import { Trash2 } from '@lucide/vue'

// `tableBucket`: the bucket holds Iceberg tables, so the dialog asks for its namespaces first.
const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null; tableBucket?: boolean }>()

const router = useRouter()
const bucketList = useBuckets()
const shortcuts = useBucketShortcuts()
const request = ref<DeleteRequest | null>(null)
// The bucket is gone; the page leaves once the dialog with the result closes.
const deleted = ref(false)

// The dialog asks the node that holds the bucket, whose preflight decides who may delete it.
function open() {
  deleted.value = false
  request.value = {
    kind: 'bucket',
    bucket: props.bucket,
    nodeId: props.nodeId,
    groupId: props.groupId,
    ...(props.tableBucket ? { tableBucket: true } : {}),
  }
}

function onCompleted(result: DeletionResult) {
  if (result.committed.includes(props.bucket)) deleted.value = true
}

async function onClose() {
  request.value = null
  if (!deleted.value) return
  deleted.value = false
  shortcuts.remove(props.bucket, props.nodeId)
  forgetBucket(props.bucket)
  if (!props.nodeId) await bucketList.refresh()
  await router.push({ name: 'buckets', query: props.groupId ? { group: props.groupId } : {} })
}
</script>

<template>
  <!-- The dialog asks how much to delete: an empty bucket only, or every file and version first. -->
  <section class="surface flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4">
    <IconTile :icon="Trash2" tone="failed" size="sm" />
    <div class="min-w-0 flex-1">
      <h2 class="text-sm font-medium text-foreground">Delete bucket</h2>
      <p class="text-[13px] leading-[18px] text-muted-foreground">Can permanently delete all versions</p>
    </div>
    <Button variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="open()">
      <Trash2 class="size-3.5" /> Delete bucket
    </Button>
    <DeleteDialog :request="request" @close="onClose" @completed="onCompleted" />
  </section>
</template>
