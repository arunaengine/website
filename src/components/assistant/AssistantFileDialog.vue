<script setup lang="ts">
// The file a link in the conversation asks for, opened over the chat so the
// link never leaves it. Mounting this registers the opener for its surface.
import { defineAsyncComponent, ref } from 'vue'
import { sessionEpoch } from '@/composables/aruna/state'
import { searchBuckets } from '@/composables/aruna/search'
import { provideObjectOpener, type ObjectTarget } from '@/composables/useAssistantObject'
import { objectHref } from '@/lib/assistant/objectLinks'

// Only loaded once a link asks for a file.
const FileDetailsDialog = defineAsyncComponent(() => import('@/components/data/FileDetailsDialog.vue'))

/** Set in the panel, which floats above the modal layer. */
defineProps<{ raised?: boolean }>()

const target = ref<ObjectTarget | null>(null)
const tab = ref('preview')
// The file's own group, never the active one: public access and notebooks act in it.
const groupId = ref<string | null>(null)
let asked = 0
provideObjectOpener((next) => {
  target.value = next
  tab.value = 'preview'
  groupId.value = next.groupId ?? null
  const mine = ++asked
  const epoch = sessionEpoch.value
  if (next.groupId) return
  void groupOf(next).then((found) => {
    if (mine === asked && epoch === sessionEpoch.value) groupId.value = found
  }, () => undefined)
})

/** The one group with a bucket of this name on the file's node; null when unknown or ambiguous. */
async function groupOf(next: ObjectTarget): Promise<string | null> {
  const groups = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await searchBuckets(next.bucket, { limit: 50, cursor })
    for (const hit of page.hits) if (hit.bucket === next.bucket && (!next.nodeId || hit.node_id === next.nodeId)) groups.add(hit.group_id)
    const nodeMissed = next.nodeId
      ? (page.failed_nodes.length ? page.failed_nodes.includes(next.nodeId) : page.nodes_failed > 0)
      : (page.nodes_failed > 0 || page.failed_nodes.length > 0)
    if (nodeMissed) return null
    cursor = page.next_cursor ?? undefined
    if (cursor && cursors.has(cursor)) return null
    if (cursor) cursors.add(cursor)
  } while (cursor)
  return groups.size === 1 ? [...groups][0]! : null
}
</script>

<template>
  <FileDetailsDialog
    v-if="target"
    :raised="raised"
    :open="true"
    :tab="tab"
    :bucket="target.bucket"
    :object-key="target.key"
    :name="target.name ?? target.key.split('/').pop() ?? target.key"
    :size="target.size"
    :node-id="target.nodeId ?? null"
    :group-id="groupId"
    :browse-href="objectHref({ bucket: target.bucket, key: target.key })"
    @update:open="(value: boolean) => { if (!value) target = null }"
    @update:tab="(value: string) => (tab = value)"
  />
</template>
