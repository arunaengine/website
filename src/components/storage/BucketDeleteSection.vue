<script setup lang="ts">
// Deleting the bucket from its settings page, through the one delete dialog.
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import DeleteDialog from '@/components/data/DeleteDialog.vue'
import Button from '@/components/ui/Button.vue'
import { forgetBucket } from '@/composables/useAllBuckets'
import { useBuckets } from '@/composables/useBuckets'
import { useBucketShortcuts } from '@/composables/useBucketShortcuts'
import { useS3 } from '@/composables/useS3'
import type { DeleteRequest, DeletionResult } from '@/lib/deletion/request'
import { Trash2 } from '@lucide/vue'

// `bare`: inside a section that already names it, without its own card and title.
const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null; bare?: boolean }>()

const router = useRouter()
const s3 = useS3()
const bucketList = useBuckets()
const shortcuts = useBucketShortcuts()
const request = ref<DeleteRequest | null>(null)

// A bucket on another node is deleted through that node's API, which checks the rights itself.
const refusal = computed(() => {
  if (props.nodeId) return null
  if (!s3.canDeletePrefix(props.bucket, '', null)) {
    return 'This session cannot delete this bucket: it needs write on the whole bucket.'
  }
  return null
})

async function onCompleted(result: DeletionResult) {
  if (!result.committed.length) return
  shortcuts.remove(props.bucket, props.nodeId)
  forgetBucket(props.bucket)
  if (!props.nodeId) await bucketList.refresh()
  await router.push({ name: 'buckets', query: props.groupId ? { group: props.groupId } : {} })
}
</script>

<template>
  <section :class="bare ? 'border-t border-border' : 'surface'">
    <header class="flex items-center gap-2 border-b border-border px-5 py-4">
      <template v-if="!bare">
        <Trash2 class="size-4 text-primary" />
        <h2 class="font-display text-sm font-semibold text-aruna-navy">Delete bucket</h2>
      </template>
      <Button
        variant="outline"
        size="sm"
        class="ml-auto text-destructive hover:text-destructive"
        :disabled="Boolean(refusal)"
        :title="refusal ?? undefined"
        @click="request = { kind: 'bucket', bucket, nodeId, groupId, option: 'delete-permanently' }"
      >
        Delete permanently…
      </Button>
      <Button
        variant="destructive"
        size="sm"
        :disabled="Boolean(refusal)"
        :title="refusal ?? undefined"
        @click="request = { kind: 'bucket', bucket, nodeId }"
      >
        <Trash2 class="h-3.5 w-3.5" /> Delete bucket
      </Button>
    </header>
    <p class="px-5 py-4 text-sm text-muted-foreground">
      {{ refusal ?? 'Delete bucket removes an empty bucket. Delete permanently first deletes every file and version in it, which nothing brings back.' }}
    </p>
    <DeleteDialog :request="request" @close="request = null" @completed="onCompleted" />
  </section>
</template>
