<script setup lang="ts">
// The buckets of the realm with the policies each one puts on new files. A row opens the choice of
// policies; a bucket kept on several nodes opens its settings, which write every node.
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { useRouter } from 'vue-router'
import { ChevronRight, Package } from '@lucide/vue'
import BucketPolicyDialog from '@/components/placement/BucketPolicyDialog.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { useRemotePicker } from '@/composables/usePicker'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { BucketSearchHit } from '@/lib/api'
import { mergeSets, type ListedBucket } from '@/lib/distribution'
import type { PolicyRefBody } from '@/lib/placementPolicies'
import { isHiddenBucket } from '@/lib/workspaces'

const props = defineProps<{ ready: boolean; revision?: number }>()

const router = useRouter()
const { searchBuckets, sessionEpoch, myGroups, discoverableGroups } = useAruna()
const { isTarget, isLocalNode, displayName } = useRealmNodes()
const { getBucketPlacement, policyName } = usePlacementPolicies()

const keyOf = (hit: BucketSearchHit) => `${hit.node_id}/${hit.group_id}/${hit.bucket}`
const text = ref('')
const picker = useRemotePicker<BucketSearchHit>({
  fetchPage: async (query, cursor, signal) => {
    const answer = await searchBuckets(query, { limit: 50, cursor: cursor ?? undefined, signal })
    return { items: answer.hits.filter((hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id)), next: answer.next_cursor ?? null, failed: answer.nodes_failed }
  },
  key: keyOf,
})
const load = () => picker.search(text.value.trim())
const searchSoon = useDebounceFn(load, 250)
watch(text, () => void searchSoon())

const rows = computed(() => mergeSets(picker.items.value, isLocalNode))
const pager = usePagedList(rows)
const listing = computed(() => picker.state.value === 'idle' || (picker.state.value === 'loading' && !picker.items.value.length))
const groupName = (id: string) => [...myGroups.value, ...discoverableGroups.value].find((group) => group.id === id)?.name ?? id
const nodeNames = (row: ListedBucket) => row.nodes.map((node) => displayName(node)).join(', ')

// Each bucket's node answers for its policies; 'unknown' stands for a read that failed.
const attached = ref(new Map<string, PolicyRefBody[] | 'unknown'>())
const asked = new Set<string>()
async function read(row: ListedBucket) {
  const key = keyOf(row)
  if (asked.has(key)) return
  asked.add(key)
  const epoch = sessionEpoch.value
  const answer = await getBucketPlacement(row.bucket, isLocalNode(row.node_id) ? null : row.node_id).then((stored) => stored.policies, () => 'unknown' as const)
  if (epoch === sessionEpoch.value) attached.value.set(key, answer)
}
function policyText(row: ListedBucket): string {
  const answer = attached.value.get(keyOf(row))
  if (!answer) return 'Loading…'
  if (answer === 'unknown') return 'Not reported'
  return answer.map((policy) => policyName(policy)).join(', ') || 'None'
}
// On a phone the policy stands under each bucket, or once when no bucket of the page has one.
const noneHere = computed(() => pager.shown.value.length > 1 && pager.shown.value.every((row) => { const answer = attached.value.get(keyOf(row)); return Array.isArray(answer) && !answer.length }))
const governed = (row: ListedBucket) => Array.isArray(attached.value.get(keyOf(row))) && attached.value.get(keyOf(row))!.length > 0

function reload() {
  asked.clear()
  attached.value = new Map()
  void load()
}
const chosen = ref<ListedBucket | null>(null)
watch([() => props.ready, () => props.revision, sessionEpoch], () => { if (props.ready) reload() }, { immediate: true })
watch(() => pager.shown.value, (shown) => { for (const row of shown) void read(row) }, { immediate: true })

function open(row: ListedBucket) {
  if (row.set_id) void router.push({ name: 'bucket-storage', params: { bucketId: row.bucket }, query: { tab: 'placement', node: row.node_id } })
  else chosen.value = row
}
function onSaved(row: ListedBucket, policies: PolicyRefBody[]) {
  attached.value.set(keyOf(row), policies)
  chosen.value = null
}
</script>

<template>
  <section>
    <SectionHeading title="Buckets" :icon="Package" :level="3" />
    <div class="surface" :aria-busy="picker.state.value === 'loading'">
      <div class="flex items-center gap-3 border-b border-border-subtle px-5 py-2.5">
        <Input v-model="text" type="search" class="h-8 w-full sm:w-72" placeholder="Find a bucket" aria-label="Find a bucket" />
      </div>
      <p v-if="noneHere" class="border-b border-border-subtle px-5 py-2.5 type-secondary sm:hidden">{{ pager.shown.value.length === 1 ? 'No policy on this bucket' : `No policies on these ${pager.shown.value.length} buckets` }}</p>
      <p v-if="listing" class="flex items-center gap-2 px-5 py-4 text-[13px] text-muted-foreground"><Spinner label="Listing buckets" /> Listing buckets…</p>
      <EmptyState v-else-if="picker.state.value === 'ready' && !rows.length" compact bare :icon="Package" :title="text ? 'No bucket matches' : 'No buckets'" />
      <table v-else-if="rows.length" class="data-table sm:table-fixed">
        <thead class="max-sm:hidden">
          <tr><th class="w-[36%] pl-5!">Bucket</th><th>Group</th><th>Node</th><th>Policy</th><th class="w-12 pr-5!"><span class="sr-only">Open</span></th></tr>
        </thead>
        <tbody>
          <tr v-for="row in pager.shown.value" :key="keyOf(row)" class="cursor-pointer" data-bucket-policy @click="open(row)">
            <td class="pl-5!">
              <div class="flex items-center gap-3">
                <IconTile :icon="Package" size="sm" />
                <span class="min-w-0">
                  <button type="button" class="block text-left font-medium text-foreground [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{{ row.bucket }}</button>
                  <span class="flex flex-col type-secondary sm:hidden"><span>Group: {{ groupName(row.group_id) }}</span><span>Node: {{ nodeNames(row) }}</span><span v-if="!noneHere">Policy: {{ policyText(row) }}</span></span>
                </span>
              </div>
            </td>
            <td class="text-muted-foreground max-sm:hidden">{{ groupName(row.group_id) }}</td>
            <td class="text-muted-foreground max-sm:hidden">{{ nodeNames(row) }}</td>
            <td class="max-sm:hidden" :class="governed(row) ? 'font-medium text-foreground' : 'text-muted-foreground'">{{ policyText(row) }}</td>
            <td class="pr-5! text-right"><ChevronRight class="inline size-4 text-muted-foreground" aria-hidden="true" /></td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" :partial="picker.hasPrevious.value || picker.hasNext.value" class="border-t border-border-subtle" />
      <div v-if="picker.hasPrevious.value || picker.hasNext.value" class="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-2 text-xs text-muted-foreground">
        <span>Buckets, part {{ picker.page.value }}</span>
        <Button variant="outline" size="sm" :disabled="!picker.hasPrevious.value" @click="picker.previousPage()">Previous</Button>
        <Button variant="outline" size="sm" :disabled="!picker.hasNext.value" @click="picker.nextPage()">Next</Button>
      </div>
    </div>
    <Notice v-if="picker.state.value === 'failed' || picker.failed.value" :tone="picker.state.value === 'failed' ? 'error' : 'warning'" class="mt-3 flex items-center gap-2">
      <span class="flex-1">{{ picker.state.value === 'failed' ? 'The buckets could not be listed.' : 'Some nodes did not answer, so buckets they hold are missing here.' }}</span>
      <Button variant="outline" size="sm" @click="load">Retry</Button>
    </Notice>

    <BucketPolicyDialog v-if="chosen" :bucket="chosen.bucket" :node-id="chosen.node_id" :group-id="chosen.group_id" :group-name="groupName(chosen.group_id)" @saved="(policies: PolicyRefBody[]) => onSaved(chosen!, policies)" @close="chosen = null" />
  </section>
</template>
