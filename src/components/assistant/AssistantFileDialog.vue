<script setup lang="ts">
// The file a link in the conversation asks for, opened over the chat so the
// link never leaves it. Mounting this registers the opener for its surface.
import { defineAsyncComponent, inject, ref } from 'vue'
import { routeLocationKey } from 'vue-router'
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
// The node a link names, else the one node that holds the bucket.
const nodeId = ref<string | null>(null)
const route = inject(routeLocationKey, null)
// True while the storage session of the file opens, so the dialog never starts on a refusal.
const opening = ref(false)
type Place = { nodeId: string | null; groupId: string }
let before: Place | null = null
let asked = 0
provideObjectOpener((next) => {
  target.value = next
  tab.value = 'preview'
  groupId.value = next.groupId ?? null
  nodeId.value = next.nodeId ?? null
  opening.value = !onData()
  const mine = ++asked
  const epoch = sessionEpoch.value
  const current = () => mine === asked && epoch === sessionEpoch.value
  void (next.groupId ? Promise.resolve({ nodeId: next.nodeId ?? null, groupId: next.groupId }) : placeOf(next))
    .then(async (found) => {
      if (!current()) return
      groupId.value = found?.groupId ?? null
      if (!found || !opening.value) return
      nodeId.value = found.nodeId
      await openSession(found)
    })
    .catch(() => undefined)
    .finally(() => {
      if (mine === asked) opening.value = false
    })
})

// The Data pages hold the session of the bucket they show and would take it back.
const onData = () => ['buckets', 'bucket', 'notebooks'].includes(String(route?.name ?? ''))

/** Opens the session of the file's node and group; without one no byte of the file can be read. */
async function openSession(place: Place) {
  const [{ activateContext, activeSession }, { localNodeId }] = await Promise.all([import('@/composables/s3/session'), import('@/composables/s3/endpoints')])
  const node = place.nodeId ?? localNodeId()
  const active = activeSession.value
  if (active?.groupId === place.groupId && active.issuerNodeId === node) return
  before ??= active ? { nodeId: active.issuerNodeId, groupId: active.groupId } : null
  await activateContext(node, place.groupId)
}

// The page behind gets back the session it had.
function close() {
  asked++
  target.value = null
  opening.value = false
  const place = before
  before = null
  if (place && !onData()) void openSession(place).then(() => (before = null), () => undefined)
}

/** The one group with a bucket of this name on the file's node; null when unknown or ambiguous. */
async function placeOf(next: ObjectTarget): Promise<Place | null> {
  const groups = new Set<string>()
  const nodes = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await searchBuckets(next.bucket, { limit: 50, cursor })
    for (const hit of page.hits) if (hit.bucket === next.bucket && (!next.nodeId || hit.node_id === next.nodeId)) {
      groups.add(hit.group_id)
      nodes.add(hit.node_id)
    }
    const nodeMissed = next.nodeId
      ? (page.failed_nodes.length ? page.failed_nodes.includes(next.nodeId) : page.nodes_failed > 0)
      : (page.nodes_failed > 0 || page.failed_nodes.length > 0)
    if (nodeMissed) return null
    cursor = page.next_cursor ?? undefined
    if (cursor && cursors.has(cursor)) return null
    if (cursor) cursors.add(cursor)
  } while (cursor)
  return groups.size === 1 ? { groupId: [...groups][0]!, nodeId: next.nodeId ?? (nodes.size === 1 ? [...nodes][0]! : null) } : null
}
</script>

<template>
  <FileDetailsDialog
    v-if="target && !opening"
    :raised="raised"
    :open="true"
    :tab="tab"
    :bucket="target.bucket"
    :object-key="target.key"
    :name="target.name ?? target.key.split('/').pop() ?? target.key"
    :size="target.size"
    :node-id="nodeId"
    :group-id="groupId"
    :browse-href="objectHref({ bucket: target.bucket, key: target.key })"
    @update:open="(value: boolean) => { if (!value) close() }"
    @update:tab="(value: string) => (tab = value)"
  />
</template>
