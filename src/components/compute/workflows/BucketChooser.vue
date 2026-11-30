<script setup lang="ts">
// The buckets the caller may read across the realm, each on the node that holds it, searched by
// name on the nodes and paged by their cursor, so a bucket past any count of others is found.
// `groupId` limits the list to one group's buckets and `keep` to others a host can use. A choice
// names its node, group and bucket.
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { useRemotePicker } from '@/composables/usePicker'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { BucketSearchHit } from '@/lib/api'
import { isHiddenBucket } from '@/lib/workspaces'

const props = defineProps<{ groupId?: string; keep?: (hit: BucketSearchHit) => boolean }>()
const emit = defineEmits<{ (e: 'choose', bucket: { bucket: string; nodeId: string; groupId: string }): void }>()

const { searchBuckets, sessionEpoch, myGroups } = useAruna()
const { isTarget } = useRealmNodes()
const text = ref('')
const picker = useRemotePicker<BucketSearchHit>({
  fetchPage: async (query, cursor, signal) => {
    const group = props.groupId || undefined
    const answer = await searchBuckets(query, { limit: 50, groupId: group, cursor: cursor ?? undefined, signal })
    const items = answer.hits.filter((hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id) && (!group || hit.group_id === group) && (props.keep?.(hit) ?? true))
    return { items, next: answer.next_cursor ?? null, failed: answer.nodes_failed }
  },
  key: (hit) => `${hit.node_id}/${hit.group_id}/${hit.bucket}`,
})
const load = () => picker.search(text.value.trim())
const searchSoon = useDebounceFn(load, 250)
watch([() => props.groupId, sessionEpoch], () => void load(), { immediate: true })
watch(text, () => void searchSoon())

const groupName = (id: string) => myGroups.value.find((group) => group.id === id)?.name ?? id
const listing = computed(() => picker.state.value === 'idle' || (picker.state.value === 'loading' && !picker.items.value.length))
</script>

<template>
  <div class="space-y-2">
    <Input v-model="text" type="search" class="h-8 text-xs" placeholder="Find a bucket" aria-label="Find a bucket" />
    <p v-if="listing" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing buckets" /> Listing buckets…</p>
    <template v-else>
      <ul class="divide-y divide-border rounded-md border border-border text-xs" :aria-busy="picker.state.value === 'loading'">
        <li v-for="hit in picker.items.value" :key="`${hit.node_id}/${hit.group_id}/${hit.bucket}`">
          <button type="button" class="flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-muted/40" @click="emit('choose', { bucket: hit.bucket, nodeId: hit.node_id, groupId: hit.group_id })">
            <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ hit.bucket }}</span>
            <span class="shrink-0 text-muted-foreground">{{ groupName(hit.group_id) }}</span>
            <NodeLabel :node-id="hit.node_id" size="sm" class="shrink-0" />
          </button>
        </li>
        <li v-if="picker.state.value === 'ready' && !picker.items.value.length" class="px-3 py-3 text-muted-foreground">
          {{ picker.hasNext.value ? 'No bucket to choose on this page.' : text ? 'No bucket matches.' : 'No buckets to choose from.' }}
        </li>
      </ul>
      <div v-if="picker.hasPrevious.value || picker.hasNext.value" class="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        <span>Page {{ picker.page.value }}</span>
        <Button variant="outline" size="sm" :disabled="!picker.hasPrevious.value" @click="picker.previousPage()">Previous</Button>
        <Button variant="outline" size="sm" :disabled="!picker.hasNext.value" @click="picker.nextPage()">Next</Button>
      </div>
      <Notice v-if="picker.state.value === 'failed' || picker.failed.value" :tone="picker.state.value === 'failed' ? 'error' : 'warning'" class="flex items-center gap-2">
        <span class="flex-1">{{ picker.state.value === 'failed' ? 'The buckets could not be listed.' : 'Some nodes did not answer, so buckets they hold are missing here.' }}</span>
        <Button variant="outline" size="sm" @click="load">Retry</Button>
      </Notice>
    </template>
  </div>
</template>
