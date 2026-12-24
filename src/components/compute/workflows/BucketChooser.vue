<script setup lang="ts">
// The buckets the caller may read across the realm, each on the node that holds it, searched by
// name on the nodes and paged by their cursor, so a bucket past any count of others is found.
// `groupId` limits the list to one group's buckets and `keep` to others a host can use. A choice
// names its node, group and bucket. With `client`, one node's API lists the buckets `nodeId`
// holds, as this computer's node does for its own; `ordinary` leaves table buckets out, and
// `feature` those on a node where that feature is off, saying how many.
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { ChevronRight, Package } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { usePagedList } from '@/composables/usePagedList'
import { useAruna } from '@/composables/useAruna'
import { useRemotePicker } from '@/composables/usePicker'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useTableBuckets } from '@/composables/useTableBuckets'
import type { ApiClientOptions, BucketSearchHit, FeatureKey } from '@/lib/api'
import { nodeFeature } from '@/lib/features'
import { formatNumber } from '@/lib/utils'
import { isHiddenBucket } from '@/lib/workspaces'

const props = defineProps<{ groupId?: string; keep?: (hit: BucketSearchHit) => boolean; client?: ApiClientOptions | null; nodeId?: string | null; ordinary?: boolean; feature?: FeatureKey }>()
const emit = defineEmits<{ (e: 'choose', bucket: { bucket: string; nodeId: string; groupId: string }): void }>()

const { searchBuckets, sessionEpoch, myGroups } = useAruna()
const { isTarget } = useRealmNodes()
const text = ref('')
const picker = useRemotePicker<BucketSearchHit>({
  fetchPage: async (query, cursor, signal) => {
    const group = props.groupId || undefined
    const client = props.client ?? undefined
    const answer = await searchBuckets(query, { limit: 50, groupId: group, cursor: cursor ?? undefined, signal, client })
    const placed = (hit: BucketSearchHit) => (client ? hit.node_id === props.nodeId : isTarget(hit.node_id))
    const items = answer.hits.filter((hit) => !isHiddenBucket(hit.bucket) && placed(hit) && (!group || hit.group_id === group) && (props.keep?.(hit) ?? true))
    return { items, next: answer.next_cursor ?? null, failed: answer.nodes_failed }
  },
  key: (hit) => `${hit.node_id}/${hit.group_id}/${hit.bucket}`,
})
const load = () => picker.search(text.value.trim())
const searchSoon = useDebounceFn(load, 250)
watch([() => props.groupId, sessionEpoch, () => props.client, () => props.nodeId], () => void load(), { immediate: true })
watch(text, () => void searchSoon())

const groupName = (id: string) => myGroups.value.find((group) => group.id === id)?.name ?? id
const tableBuckets = useTableBuckets()
// A bucket whose kind is not known yet stays listed; a known table bucket leaves.
const listed = computed(() => (props.ordinary ? picker.items.value.filter((hit) => {
  tableBuckets.ensureBucket(hit.bucket, hit.group_id, hit.node_id)
  return tableBuckets.kindOf(hit.bucket, hit.group_id, hit.node_id) !== 'table'
}) : picker.items.value))
// A node whose features are not known keeps its buckets listed; the node decides at the start.
const shown = computed(() => (props.feature ? listed.value.filter((hit) => {
  void loadFeatures(hit.group_id, hit.node_id)
  return featureInEffect(props.feature!, hit.group_id, hit.node_id) !== 'off'
}) : listed.value))
const leftOut = computed(() => listed.value.length - shown.value.length)
// Five rows and the pager fit the dialog on a phone.
const pager = usePagedList(shown, typeof window !== 'undefined' && window.innerWidth < 640 ? 5 : undefined)
const choose = (hit: BucketSearchHit) => emit('choose', { bucket: hit.bucket, nodeId: hit.node_id, groupId: hit.group_id })
const listing = computed(() => picker.state.value === 'idle' || (picker.state.value === 'loading' && !picker.items.value.length))
</script>

<template>
  <div class="space-y-3">
    <Input v-model="text" type="search" class="h-9" placeholder="Find a bucket" aria-label="Find a bucket" />
    <p v-if="listing" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner label="Listing buckets" /> Listing buckets…</p>
    <template v-else>
      <div class="surface overflow-hidden" :aria-busy="picker.state.value === 'loading'">
        <p v-if="picker.state.value === 'ready' && !shown.length" class="px-5 py-4 text-sm text-muted-foreground">
          {{ picker.hasNext.value ? 'No bucket to choose on this page.' : text ? 'No bucket matches.' : 'No buckets to choose from.' }}
        </p>
        <table v-else class="data-table sm:table-fixed">
          <thead class="max-sm:hidden"><tr><th class="w-1/2 pl-5">Bucket</th><th v-if="!groupId">Group</th><th>Node</th><th class="w-12 pr-5"><span class="sr-only">Open</span></th></tr></thead>
          <tbody>
            <tr v-for="hit in pager.shown.value" :key="`${hit.node_id}/${hit.group_id}/${hit.bucket}`" class="cursor-pointer" data-bucket-choice @click="choose(hit)">
              <td class="pl-5 max-sm:py-2 max-sm:pr-5">
                <button type="button" class="flex w-full items-center gap-3 text-left font-medium text-foreground [overflow-wrap:anywhere] sm:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><IconTile :icon="Package" size="xs" /><span class="min-w-0 flex-1">{{ hit.bucket }}<span class="flex flex-wrap gap-x-3 text-xs font-normal text-muted-foreground sm:hidden"><span v-if="!groupId">Group: {{ groupName(hit.group_id) }}</span><span class="inline-flex gap-1">Node: <NodeLabel :node-id="hit.node_id" /></span></span></span><ChevronRight class="size-4 shrink-0 text-muted-foreground sm:hidden" aria-hidden="true" /></button>
              </td>
              <td v-if="!groupId" class="text-[13px] text-muted-foreground max-sm:hidden">{{ groupName(hit.group_id) }}</td>
              <td class="text-[13px] text-muted-foreground max-sm:hidden"><NodeLabel :node-id="hit.node_id" class="*:text-[13px]" /></td>
              <td class="w-12 pr-5 max-sm:hidden"><ChevronRight class="ml-auto size-4 text-muted-foreground" aria-hidden="true" /></td>
            </tr>
          </tbody>
        </table>
        <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" :partial="picker.hasPrevious.value || picker.hasNext.value" class="border-t border-border-subtle" />
      </div>
      <p v-if="leftOut" class="text-xs text-muted-foreground" data-left-out>{{ leftOut === 1 ? '1 bucket is' : `${formatNumber(leftOut)} buckets are` }} left out: {{ nodeFeature(feature!)?.label ?? feature }} are off on {{ leftOut === 1 ? 'its node' : 'their nodes' }}.</p>
      <div v-if="picker.hasPrevious.value || picker.hasNext.value" class="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        <span>Buckets, part {{ picker.page.value }}</span>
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
