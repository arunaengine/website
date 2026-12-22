<script setup lang="ts">
// Deleting the bucket from its settings page, through the one delete dialog.
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import DeleteDialog from '@/components/data/DeleteDialog.vue'
import Button from '@/components/ui/Button.vue'
import { forgetBucket } from '@/composables/useAllBuckets'
import { useBuckets } from '@/composables/useBuckets'
import { useBucketShortcuts } from '@/composables/useBucketShortcuts'
import type { DeleteRequest, DeletionResult } from '@/lib/deletion/request'
import { Trash2 } from '@lucide/vue'

// `bare`: inside a section that already names it, without its own card and title.
// `tableBucket`: the bucket holds Iceberg tables, so the dialog asks for its namespaces first.
const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null; tableBucket?: boolean; bare?: boolean }>()

const router = useRouter()
const bucketList = useBuckets()
const shortcuts = useBucketShortcuts()
const request = ref<DeleteRequest | null>(null)
// The bucket is gone; the page leaves once the dialog with the result closes.
const deleted = ref(false)

// The dialog asks the node that holds the bucket, whose preflight decides who may delete it.
function open(option?: 'delete-permanently') {
  deleted.value = false
  request.value = {
    kind: 'bucket',
    bucket: props.bucket,
    nodeId: props.nodeId,
    groupId: props.groupId,
    ...(props.tableBucket ? { tableBucket: true } : {}),
    ...(option ? { option } : {}),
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
  <section :class="bare ? 'border-t border-border-subtle' : 'surface'">
    <header class="flex items-center gap-2 border-b border-border-subtle px-5 py-4">
      <template v-if="!bare">
        <Trash2 class="size-4 text-primary" />
        <h2 class="font-display text-sm font-semibold text-foreground">Delete bucket</h2>
      </template>
      <Button
        variant="outline"
        size="sm"
        class="ml-auto text-destructive hover:text-destructive"
        @click="open('delete-permanently')"
      >
        Delete permanently…
      </Button>
      <Button
        variant="destructive"
        size="sm"
        @click="open()"
      >
        <Trash2 class="h-3.5 w-3.5" /> Delete bucket
      </Button>
    </header>
    <p class="px-5 py-4 text-sm text-muted-foreground">
      Delete bucket removes an empty bucket. Delete permanently first deletes every file and version in it, which nothing brings back.
    </p>
    <DeleteDialog :request="request" @close="onClose" @completed="onCompleted" />
  </section>
</template>
