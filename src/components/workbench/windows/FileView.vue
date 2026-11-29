<script setup lang="ts">
// One file shown with the portal's preview on the node that holds its bucket. A file that is gone, a
// bucket that may no longer be read and a node that does not answer each say so in their own line.
import { computed, provide } from 'vue'
import Button from '@/components/ui/Button.vue'
import Spinner from '@/components/ui/Spinner.vue'
import PreviewBody from '@/components/preview/PreviewBody.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { S3_SOURCE, useS3 } from '@/composables/useS3'
import { referenceForContext, referenceForNode, sessionForReference } from '@/composables/s3/session'
import type { FileRef } from '../types'
import { nameOf, useFileCheck } from './file'

const props = defineProps<{ file: FileRef & { nodeId: string }; groupId: string }>()

const { displayName } = useRealmNodes()
const { check, again } = useFileCheck(computed(() => props.file), computed(() => props.groupId))
const name = computed(() => nameOf(props.file.key))

// The preview reads through this window's own session of the bucket's node and group, so windows on
// other nodes, and the Data page's open bucket, never share or move one session.
const storage = useS3()
const reference = () => referenceForNode(props.file.nodeId, props.groupId)
provide(S3_SOURCE, {
  ...storage,
  activeSession: computed(() => {
    const known = referenceForContext(props.file.nodeId, props.groupId)
    return known ? sessionForReference(known) : null
  }),
  headObject: async (bucket, key, nodeId, versionId) => storage.headObject(bucket, key, nodeId, versionId, await reference()),
  getObjectText: async (bucket, key, nodeId, versionId) => storage.getObjectText(bucket, key, nodeId, versionId, await reference()),
  getObjectBlob: async (bucket, key, nodeId, versionId) => storage.getObjectBlob(bucket, key, nodeId, versionId, await reference()),
  downloadUrl: async (bucket, key, nodeId, versionId, filename) => storage.downloadUrl(bucket, key, nodeId, versionId, filename, await reference()),
})

const line = computed(() => {
  const found = check.value
  if (found.state !== 'failed') return null
  if (found.failure === 'gone') return `${name.value} is no longer in ${props.file.bucket}. It was deleted or moved.`
  if (found.failure === 'denied') return `You may no longer read ${props.file.bucket}.`
  if (found.failure === 'offline') return `${displayName(props.file.nodeId)} does not answer, so ${name.value} cannot be shown now.`
  return found.message
})
</script>

<template>
  <div class="file-view" data-file-view>
    <Spinner v-if="check.state === 'checking'" label="Loading the file" show-label />
    <div v-else-if="check.state === 'failed'" class="grid gap-2">
      <p class="text-sm text-muted-foreground" :data-file-line="check.failure">{{ line }}</p>
      <div v-if="check.failure !== 'gone'"><Button variant="outline" size="sm" @click="again">Try again</Button></div>
    </div>
    <PreviewBody
      v-else
      active
      :bucket="file.bucket"
      :object-key="file.key"
      :name="name"
      :size="check.head.size"
      :content-type="check.head.contentType"
      :node-id="file.nodeId"
    />
  </div>
</template>

<style scoped>
/* The window is the one place that scrolls, up and down only: the preview's own heights and
   unbroken table cells give way here. HTML stays in the preview's sandboxed frame. */
.file-view :deep([class*='max-h-']) { max-height: none; }
.file-view :deep(.overflow-auto) { overflow: visible; }
.file-view :deep(td), .file-view :deep(th) { white-space: normal; overflow-wrap: anywhere; }
.file-view :deep(pre) { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
