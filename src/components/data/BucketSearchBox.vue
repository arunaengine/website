<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import BucketRow from '@/components/data/BucketRow.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { MIN_CHARS } from '@/composables/useBucketSearch'
import { useAruna } from '@/composables/useAruna'
import { useRemotePicker } from '@/composables/usePicker'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useBucketShortcuts } from '@/composables/useBucketShortcuts'
import { syncBucketKey } from '@/lib/sync'
import { isHiddenBucket } from '@/lib/workspaces'
import type { BucketSearchHit } from '@/lib/api'
import { mergeSets, type ListedBucket } from '@/lib/distribution'
import { useDebounceFn } from '@vueuse/core'
import { computed, ref, useId, watch } from 'vue'
import { AlertTriangle, ArrowLeftRight, Search, X } from '@lucide/vue'

// Federated bucket search over GET /search/buckets, rendered as a compact
// combobox: one input, results in a dropdown overlay. Local and remote hits
// share one list; remote rows carry a small node annotation. Two modes:
//  - browse (Data manager sidebar): rows open the bucket; pin toggles and a
//    "sync to this node" affordance on remote hits.
//  - picker (dialogs): the input doubles as the bucket-name field (v-model);
//    rows fill it in and emit `select`.
// ws-* scratch buckets never surface.
const props = withDefaults(
  defineProps<{
    modelValue?: string
    mode?: 'browse' | 'picker'
    /** Picker: restrict suggestions to buckets hosted on this node. */
    filterNodeId?: string | null
    /** Picker: hide this bucket when it is hosted on the connected node. */
    excludeLocalBucket?: string
    /** Picker: explain that an unmatched value may create a new bucket. */
    allowNew?: boolean
    placeholder?: string
    /** Buckets with sync relationships, keyed by lib/sync syncBucketKey; hits show the sync glyph. */
    syncByBucket?: ReadonlyMap<string, unknown> | null
  }>(),
  {
    modelValue: undefined,
    mode: 'browse',
    filterNodeId: null,
    excludeLocalBucket: undefined,
    allowNew: false,
    placeholder: 'Find buckets across nodes…',
    syncByBucket: null,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'open', hit: BucketSearchHit): void
  (e: 'select', hit: BucketSearchHit): void
  (e: 'sync', hit: BucketSearchHit): void
}>()

const { displayName, isLocalNode, isTarget, localNodeId } = useRealmNodes()

// Same (node, bucket) key the Data manager builds its overview map with.
function hitSynced(hit: BucketSearchHit): boolean {
  if (!props.syncByBucket) return false
  const nodeId = isLocalNode(hit.node_id) ? (localNodeId.value ?? '') : hit.node_id
  return props.syncByBucket.has(syncBucketKey(nodeId, hit.bucket))
}
const shortcuts = useBucketShortcuts()

const listId = `bucket-search-results-${useId()}`

const query = ref(props.modelValue ?? '')
watch(
  () => props.modelValue,
  (value) => {
    if (value !== undefined && value !== query.value) query.value = value
  },
)

// The nodes answer one page per cursor; a page the filters below leave empty is passed over.
const { searchBuckets } = useAruna()
const nodesQueried = ref(0)
const keep = (hit: BucketSearchHit) => {
  if (isHiddenBucket(hit.bucket)) return false
  // A device's buckets are its owner's, not a place to pick from.
  if (!isTarget(hit.node_id)) return false
  if (props.filterNodeId && hit.node_id !== props.filterNodeId) return false
  if (props.excludeLocalBucket === hit.bucket && isLocalNode(hit.node_id)) return false
  return true
}
const picker = useRemotePicker<BucketSearchHit>({
  fetchPage: async (term, cursor, signal) => {
    const answer = await searchBuckets(term, { cursor: cursor ?? undefined, signal })
    nodesQueried.value = answer.nodes_queried
    return { items: answer.hits.filter(keep), next: answer.next_cursor ?? null, failed: answer.nodes_failed }
  },
  key: (hit) => `${hit.node_id}/${hit.bucket}`,
  minLength: MIN_CHARS,
})
const searchSoon = useDebounceFn((term: string) => (term === query.value.trim() ? picker.search(term) : undefined), 250)
watch([query, () => props.filterNodeId, () => props.excludeLocalBucket], () => {
  picker.reset()
  void searchSoon(query.value.trim())
}, { immediate: true })
const searching = computed(() => picker.state.value === 'loading' || (active.value && picker.state.value === 'idle'))
const searched = computed(() => picker.state.value === 'ready')
const error = computed(() => picker.error.value)
const nodesFailed = computed(() => picker.failed.value)

const active = computed(() => query.value.trim().length >= MIN_CHARS)
const partial = computed(() => nodesFailed.value > 0)

// One node's buckets are its own hits; otherwise a distributed bucket is one row.
const visibleHits = computed<ListedBucket[]>(() =>
  props.filterNodeId ? picker.items.value.map((hit) => ({ ...hit, nodes: [hit.node_id] })) : mergeSets(picker.items.value, isLocalNode),
)

// Dropdown state: opens on focus/typing, closes on blur (deferred so
// mousedown on a row lands first), Escape, or a browse-mode pick.
const open = ref(false)
const activeIndex = ref(-1)
watch(visibleHits, () => (activeIndex.value = -1))
// A table bucket wears the table icon once its node named it as one; a spread bucket is never one.
const tableBuckets = useTableBuckets()
watch(visibleHits, (hits) => {
  for (const hit of hits) if (!hit.set_id) tableBuckets.ensure(hit.group_id, hit.node_id)
}, { immediate: true })
watch(query, () => (activeIndex.value = -1))
const dropdownVisible = computed(() => open.value && active.value)
let hideTimer: number | undefined

function show() {
  if (hideTimer !== undefined) window.clearTimeout(hideTimer)
  open.value = true
}

function scheduleHide() {
  hideTimer = window.setTimeout(() => (open.value = false), 120)
}

function onKeydown(event: KeyboardEvent) {
  const list = visibleHits.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    open.value = true
    activeIndex.value = list.length ? (activeIndex.value + 1) % list.length : -1
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = list.length ? (activeIndex.value - 1 + list.length) % list.length : -1
  } else if (event.key === 'Enter') {
    const hit = list[activeIndex.value]
    if (hit) pick(hit)
  } else if (event.key === 'Escape') {
    open.value = false
  }
}

watch(
  query,
  (value) => {
    emit('update:modelValue', value)
  },
  { immediate: true },
)

function clear() {
  query.value = ''
  picker.reset()
}

function pick(hit: BucketSearchHit) {
  if (props.mode === 'picker') {
    query.value = hit.bucket
    emit('select', hit)
  } else {
    emit('open', hit)
  }
  open.value = false
}

function syncHit(hit: BucketSearchHit) {
  open.value = false
  emit('sync', hit)
}

function pinNodeId(hit: BucketSearchHit): string | null {
  return isLocalNode(hit.node_id) ? null : hit.node_id
}
</script>

<template>
  <div class="relative">
    <Search class="pointer-events-none absolute left-2.5 top-4 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
    <input
      v-model="query"
      role="combobox"
      :aria-controls="listId"
      :aria-expanded="dropdownVisible"
      :placeholder="placeholder"
      :aria-label="placeholder"
      class="h-8 w-full rounded-md border border-input bg-field pl-8 pr-7 text-xs shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
      @focus="show"
      @blur="scheduleHide"
      @keydown="onKeydown"
    />
    <button
      v-if="query"
      type="button"
      aria-label="Clear bucket search"
      class="absolute right-1.5 top-4 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
      @mousedown.prevent
      @click="clear"
    >
      <X class="h-3.5 w-3.5" />
    </button>

    <div
      v-if="dropdownVisible"
      :id="listId"
      class="absolute left-0 right-0 top-9 z-40 overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md"
    >
      <Notice
        v-if="partial && searched"
        tone="warning"
        class="flex items-center gap-1.5 rounded-none border-x-0 border-t-0"
       :icon="false">
        <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
        <span>Partial results, {{ nodesQueried - nodesFailed }} of {{ nodesQueried }} nodes answered; matches on failed nodes are missing.</span>
      </Notice>

      <p v-if="error" class="px-2.5 py-2 text-xs text-destructive">{{ error }}</p>

      <Spinner v-else-if="searching && !visibleHits.length" show-label label="Searching buckets…" class="px-2.5 py-2" />

      <ul v-else-if="visibleHits.length" role="listbox" class="max-h-64 overflow-y-auto p-1">
        <li v-for="(hit, index) in visibleHits" :key="hit.arn">
          <BucketRow
            :bucket="hit.bucket"
            :node-id="hit.nodes.length > 1 ? null : pinNodeId(hit)"
            :node-count="hit.nodes.length > 1 ? hit.nodes.length : 0"
            :table="!hit.set_id && tableBuckets.kindOf(hit.bucket, hit.group_id, hit.node_id) === 'table'"
            :pinned="shortcuts.isPinned(hit.bucket, pinNodeId(hit))"
            :synced="hitSynced(hit)"
            :subtitle="hit.group_name || null"
            :highlighted="index === activeIndex"
            option
            open-on-mousedown
            :pinnable="mode === 'browse'"
            @open="pick(hit)"
            @toggle-pin="shortcuts.togglePin(hit.bucket, pinNodeId(hit))"
          >
            <template #tooltip>
              <dl class="grid max-w-72 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
                <dt class="text-muted-foreground">Node</dt>
                <dd class="min-w-0 break-all"><NodeLabel :node-id="hit.node_id" size="sm" /></dd>
                <dt class="text-muted-foreground">Group</dt>
                <dd class="min-w-0 break-all"><span class="font-medium">{{ hit.group_name || 'Unnamed group' }}</span><br><span class="font-mono text-xs">{{ hit.group_id }}</span></dd>
              </dl>
            </template>
            <template v-if="mode === 'browse' && !isLocalNode(hit.node_id)" #actions>
              <Button
                variant="ghost"
                size="icon-sm"
                class="shrink-0 text-muted-foreground hover:text-foreground"
                :title="`Sync ${hit.bucket} from ${displayName(hit.node_id)} to this node…`"
                :aria-label="`Sync ${hit.bucket} to this node`"
                @mousedown.prevent="syncHit(hit)"
              >
                <ArrowLeftRight class="size-3.5" />
              </Button>
            </template>
          </BucketRow>
        </li>
      </ul>

      <p v-else-if="searched && !searching" class="px-2.5 py-2 text-xs text-muted-foreground">
        {{ allowNew ? 'No existing bucket matched. This name will create a new target bucket.' : 'No buckets matched.' }}
      </p>

      <Spinner v-else show-label label="Searching buckets…" class="px-2.5 py-2" />
      <div v-if="picker.hasPrevious.value || picker.hasNext.value" class="flex items-center justify-end gap-2 border-t border-border-subtle px-2.5 py-1.5 text-xs text-muted-foreground">
        <span>Page {{ picker.page.value }}</span>
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!picker.hasPrevious.value || searching" @mousedown.prevent @click="picker.previousPage()">Previous</Button>
        <Button variant="outline" size="sm" class="h-6 px-2 text-xs" :disabled="!picker.hasNext.value || searching" @mousedown.prevent @click="picker.nextPage()">Next</Button>
      </div>
    </div>
  </div>
</template>
