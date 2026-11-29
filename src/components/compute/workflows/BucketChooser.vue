<script setup lang="ts">
// The buckets the caller may read across the realm, each on the node that holds it, filtered by
// name and paged like the Data view. `groupId` limits the list to one group's buckets.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { listBuckets } from '@/composables/useBucketCount'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { BucketSearchHit } from '@/lib/api'
import { isHiddenBucket } from '@/lib/workspaces'

const props = defineProps<{ groupId?: string }>()
const emit = defineEmits<{ (e: 'choose', bucket: { bucket: string; nodeId: string; groupId: string }): void }>()

const { searchBuckets, sessionEpoch, myGroups } = useAruna()
const { isTarget } = useRealmNodes()
const hits = ref<BucketSearchHit[] | null>(null)
const complete = ref(true)
const failed = ref(false)
const text = ref('')
const page = ref(1)
const pageSize = ref(10)
let generation = 0

async function load() {
  const id = ++generation
  const epoch = sessionEpoch.value
  const group = props.groupId
  const current = () => id === generation && epoch === sessionEpoch.value && group === props.groupId
  hits.value = null
  failed.value = false
  try {
    const listing = await listBuckets(searchBuckets, group || undefined, current)
    if (!current()) return
    hits.value = listing.hits.filter((hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id))
    complete.value = listing.complete
  } catch {
    if (!current()) return
    failed.value = true
    hits.value = []
  }
}
watch([() => props.groupId, sessionEpoch], () => void load(), { immediate: true })
watch(text, () => (page.value = 1))

const groupName = (id: string) => myGroups.value.find((group) => group.id === id)?.name ?? id
const shown = computed(() => {
  const needle = text.value.trim().toLowerCase()
  return (hits.value ?? []).filter((hit) => !needle || hit.bucket.toLowerCase().includes(needle))
})
const paged = computed(() => shown.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
</script>

<template>
  <div class="space-y-2">
    <Input v-model="text" type="search" class="h-8 text-xs" placeholder="Find a bucket" aria-label="Find a bucket" />
    <p v-if="hits === null" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing buckets" /> Listing buckets…</p>
    <template v-else>
      <ul class="divide-y divide-border rounded-md border border-border text-xs">
        <li v-for="hit in paged" :key="`${hit.node_id}/${hit.bucket}`">
          <button type="button" class="flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-muted/40" @click="emit('choose', { bucket: hit.bucket, nodeId: hit.node_id, groupId: hit.group_id })">
            <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ hit.bucket }}</span>
            <span class="shrink-0 text-muted-foreground">{{ groupName(hit.group_id) }}</span>
            <NodeLabel :node-id="hit.node_id" size="sm" class="shrink-0" />
          </button>
        </li>
        <li v-if="!shown.length" class="px-3 py-3 text-muted-foreground">{{ text ? 'No bucket matches.' : 'No buckets to choose from.' }}</li>
      </ul>
      <ListPager v-if="shown.length > 10" :page="page" :page-size="pageSize" :total="shown.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
      <Notice v-if="failed || !complete" :tone="failed ? 'error' : 'warning'" class="flex items-center gap-2">
        <span class="flex-1">{{ failed ? 'The buckets could not be listed.' : 'Some nodes did not answer, so this list may be incomplete.' }}</span>
        <Button variant="outline" size="sm" @click="load">Retry</Button>
      </Notice>
    </template>
  </div>
</template>
