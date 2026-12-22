<script setup lang="ts">
// The group's metadata audit trail. The node pages it oldest first: a trail that fits one page shows
// the newest first, a longer one keeps the order of the node. The filters look through the records read so
// far; `?audit_dataset=` narrows the trail to one dataset on the node.
import { computed, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import Select from '@/components/ui/Select.vue'
import SectionBar from '@/components/settings/SectionBar.vue'
import { useAruna } from '@/composables/useAruna'
import { usePagedList } from '@/composables/usePagedList'
import { useUserDirectory } from '@/composables/useUserDirectory'
import type { AuditRecord } from '@/lib/api'
import { errorMessage, formatDateTime, truncateMiddle } from '@/lib/utils'
import { ChevronDown, Copy, Eye, FileInput, Flag, Pencil, Plus, ScrollText, Tag, Trash2, Unlink, X } from '@lucide/vue'

const props = defineProps<{
  groupId: string
  /** Titles of datasets the page already knows, by id; another dataset shows its id. */
  titles?: Record<string, string>
}>()

const PAGE_SIZE = 50
const OPERATIONS: Record<string, { label: string; icon: Component }> = {
  create: { label: 'Created dataset', icon: Plus },
  replace_rocrate: { label: 'Saved dataset', icon: Pencil },
  upsert_data_entity: { label: 'Changed file entry', icon: FileInput },
  upsert_contextual_entity: { label: 'Changed entity', icon: Tag },
  delete: { label: 'Deleted dataset', icon: Trash2 },
  set_visibility: { label: 'Changed visibility', icon: Eye },
  place_replicas: { label: 'Placed copies', icon: Copy },
  withdraw_persistent_id: { label: 'Withdrew the persistent ID', icon: Unlink },
  checkpoint: { label: 'Checkpoint', icon: Flag },
}

const route = useRoute()
const router = useRouter()
const { listGroupAudit, sessionEpoch } = useAruna()
const { resolveUsers, cachedUser } = useUserDirectory()

const records = ref<AuditRecord[]>([])
const cursor = ref<string | null>(null)
const partial = ref(false)
const missingNodes = ref(0)
const loading = ref(false)
const loadingMore = ref(false)
const loadError = ref<string | null>(null)
const moreError = ref<string | null>(null)
let generation = 0

const dataset = computed(() => (typeof route.query.audit_dataset === 'string' ? route.query.audit_dataset : ''))
const state = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (loading.value) return 'loading'
  if (loadError.value) return 'error'
  return records.value.length ? 'ready' : 'empty'
})
// Only a complete trail has a count; a partial page or a further page leaves it open.
const count = computed(() =>
  state.value === 'ready' && !cursor.value && !partial.value ? `${records.value.length} ${records.value.length === 1 ? 'record' : 'records'}` : undefined,
)

// Fixed by the first page, so loading more never turns the list around.
const newestFirst = ref(true)
const rows = computed(() => (newestFirst.value ? [...records.value].reverse() : records.value))

const text = ref('')
const action = ref('')
const person = ref('')
const datasetName = (id: string) => props.titles?.[id] ?? id
const visible = computed(() => {
  const words = text.value.trim().toLowerCase()
  return rows.value.filter((record) =>
    (!action.value || record.operation === action.value)
    && (!person.value || record.user_id === person.value)
    && (!words || [datasetName(record.document_id), record.document_id, operationLabel(record.operation), userName(record.user_id), record.details ?? ''].some((part) => part.toLowerCase().includes(words))),
  )
})
const pager = usePagedList(visible)
watch([text, action, person], () => { pager.page.value = 1 })
/** The values the records read so far hold, by name, and one that chooses none of them. */
function choices(value: (record: AuditRecord) => string, label: (id: string) => string) {
  const ids = [...new Set(records.value.map(value))]
  return [{ value: '', label: 'Any' }, ...ids.map((id) => ({ value: id, label: label(id) })).sort((a, b) => a.label.localeCompare(b.label))]
}
const actionOptions = computed(() => choices((record) => record.operation, operationLabel))
const personOptions = computed(() => choices((record) => record.user_id, userName))
const datasetOptions = computed(() => choices((record) => record.document_id, (id) => props.titles?.[id] ?? truncateMiddle(id)))

// A group whose datasets are all described on one node names it nowhere; from two on every row says it.
const manyNodes = computed(() => new Set(records.value.map((record) => record.node_id)).size > 1)

async function load(more = false) {
  const run = more ? generation : ++generation
  if (more) {
    loadingMore.value = true
    moreError.value = null
  } else {
    loading.value = true
    loadError.value = null
    moreError.value = null
    records.value = []
    cursor.value = null
    partial.value = false
    missingNodes.value = 0
  }
  try {
    const page = await listGroupAudit(props.groupId, {
      documentId: dataset.value || undefined,
      cursor: more ? (cursor.value ?? undefined) : undefined,
      limit: PAGE_SIZE,
    })
    if (run !== generation) return
    if (!more) newestFirst.value = !page.next_cursor
    records.value = [...records.value, ...page.records]
    cursor.value = page.next_cursor ?? null
    partial.value = page.partial
    missingNodes.value = (page.missing_nodes?.length ?? 0) + page.missing_overflow
    void resolveUsers(page.records.map((record) => record.user_id))
  } catch (error) {
    if (run !== generation) return
    if (more) moreError.value = errorMessage(error)
    else loadError.value = errorMessage(error)
  } finally {
    if (run === generation) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

watch([() => props.groupId, dataset, sessionEpoch], () => {
  text.value = action.value = person.value = ''
  void load()
}, { immediate: true })

function filterDataset(id: string) {
  const query = { ...route.query }
  if (id) query.audit_dataset = id
  else delete query.audit_dataset
  void router.replace({ query })
}

function operationLabel(operation: string): string {
  return OPERATIONS[operation]?.label ?? operation.replace(/_/g, ' ')
}

function userName(userId: string): string {
  return cachedUser(userId)?.name || truncateMiddle(userId)
}
</script>

<template>
  <section aria-label="Audit trail">
    <SectionBar name="the audit trail" :count="count">
      <template #actions>
        <RefreshButton :busy="loading" sr-label="Reload the audit trail" @click="load()" />
      </template>
    </SectionBar>

    <Notice v-if="partial" tone="warning" class="mb-3">
      {{ missingNodes === 1 ? '1 node' : `${missingNodes} nodes` }} did not answer, so records may be missing. Reload to ask again.
    </Notice>
    <Notice v-if="dataset" tone="info" class="mb-3">
      <span class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span>Showing one dataset: <RouterLink :to="{ name: 'dataset', params: { id: dataset } }" class="font-medium hover:underline" :class="titles?.[dataset] ? '' : 'font-mono'">{{ titles?.[dataset] ?? truncateMiddle(dataset) }}</RouterLink></span>
        <Button variant="outline" size="sm" @click="filterDataset('')"><X class="size-3.5" /> Show every dataset</Button>
      </span>
    </Notice>

    <ListShell
      :state="state"
      :error="loadError ?? undefined"
      :empty-title="dataset ? 'No audit records for this dataset' : 'No audit records'"
      @retry="load()"
    >
      <template #filters>
        <Input v-model="text" type="search" class="h-8 sm:max-w-64" placeholder="Find a record" aria-label="Find a record" />
        <Select v-model="action" :options="actionOptions" label="Action" aria-label="Filter the records by action" class="h-8 w-auto max-w-full text-xs" />
        <Select v-model="person" :options="personOptions" label="By" aria-label="Filter the records by person" class="h-8 w-auto max-w-full text-xs" />
        <!-- With more records on the node than read so far, the node itself finds those of one dataset. -->
        <Select v-if="cursor && !dataset" model-value="" :options="datasetOptions" label="Dataset" aria-label="Show one dataset" class="h-8 w-auto max-w-full text-xs" @update:model-value="filterDataset" />
      </template>
      <EmptyState v-if="!visible.length" compact bare :icon="ScrollText" title="No record matches" />
      <table v-else class="data-table data-table-tall">
        <thead class="max-sm:hidden">
          <tr>
            <th scope="col" class="pl-5!">Action</th>
            <th scope="col">Dataset</th>
            <th scope="col">By</th>
            <th scope="col" :class="manyNodes ? '' : 'pr-5!'">{{ newestFirst ? 'Time' : 'Time, oldest first' }}</th>
            <th v-if="manyNodes" scope="col" class="pr-5!">Node</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(record, index) in pager.shown.value" :key="`${record.node_id}-${record.occurred_at_ms}-${index}`">
            <td class="pl-5! max-sm:pr-5! sm:whitespace-nowrap">
              <span class="flex items-center gap-3 font-medium text-foreground">
                <IconTile :icon="OPERATIONS[record.operation]?.icon ?? ScrollText" size="sm" />
                <span class="min-w-0 max-sm:flex-1"><span class="flex gap-x-4"><span class="shrink-0">{{ operationLabel(record.operation) }}</span><span v-if="record.details" class="truncate self-center font-mono text-xs font-normal text-muted-foreground sm:hidden">{{ record.details }}</span></span>
                  <!-- A phone has no columns: the dataset, then who and when. -->
                  <span class="block font-normal sm:hidden">
                    <RouterLink :to="{ name: 'dataset', params: { id: record.document_id } }" class="line-clamp-1 text-[13px] leading-[18px] text-foreground [overflow-wrap:anywhere] hover:underline" :class="titles?.[record.document_id] ? '' : 'font-mono'">{{ titles?.[record.document_id] ?? truncateMiddle(record.document_id) }}</RouterLink>
                    <span class="flex flex-wrap gap-x-4 type-secondary"><RouterLink :to="{ name: 'user', params: { id: record.user_id } }" class="hover:text-foreground hover:underline">{{ userName(record.user_id) }}</RouterLink><span class="tabular-nums">{{ formatDateTime(record.occurred_at_ms) }}</span><span v-if="manyNodes" class="flex gap-1">Node: <NodeLabel :node-id="record.node_id" size="sm" class="[&>span]:text-[13px]" /></span></span>
                  </span>
                </span>
              </span>
            </td>
            <td class="w-1/2 max-sm:hidden">
              <RouterLink :to="{ name: 'dataset', params: { id: record.document_id } }" class="text-foreground [overflow-wrap:anywhere] hover:underline" :class="titles?.[record.document_id] ? '' : 'font-mono text-xs'">{{ titles?.[record.document_id] ?? truncateMiddle(record.document_id) }}</RouterLink>
              <p v-if="record.details" class="truncate font-mono text-xs text-muted-foreground" :title="record.details">{{ record.details }}</p>
            </td>
            <td class="whitespace-nowrap max-sm:hidden"><RouterLink :to="{ name: 'user', params: { id: record.user_id } }" class="text-muted-foreground hover:text-foreground hover:underline">{{ userName(record.user_id) }}</RouterLink></td>
            <td class="whitespace-nowrap tabular-nums text-muted-foreground max-sm:hidden" :class="manyNodes ? '' : 'pr-5!'">{{ formatDateTime(record.occurred_at_ms) }}</td>
            <td v-if="manyNodes" class="whitespace-nowrap pr-5! max-sm:hidden"><NodeLabel :node-id="record.node_id" size="sm" class="text-muted-foreground" /></td>
          </tr>
        </tbody>
      </table>
      <ListPager v-if="pager.paged.value" v-model:page="pager.page.value" v-model:page-size="pager.pageSize.value" :total="pager.total.value" :partial="Boolean(cursor)" class="border-t border-border-subtle" />
      <template v-if="cursor || moreError" #footer>
        <div class="flex items-center justify-center gap-3 py-1">
          <span v-if="moreError" class="text-xs text-destructive">{{ moreError }}</span>
          <Button v-if="cursor" variant="outline" size="sm" :disabled="loadingMore" @click="load(true)">
            <ChevronDown class="size-3.5" /> {{ loadingMore ? 'Loading…' : 'Load more' }}
          </Button>
          <span v-if="cursor" class="text-xs tabular-nums text-muted-foreground">{{ records.length }} read</span>
        </div>
      </template>
    </ListShell>
  </section>
</template>
