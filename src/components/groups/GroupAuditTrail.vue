<script setup lang="ts">
// The group's metadata audit trail, oldest first as the node merges it. `?audit_dataset=` narrows
// it to one dataset on the node, so the filter covers the whole trail, not only loaded rows.
import { computed, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListShell from '@/components/ui/ListShell.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import { useAruna } from '@/composables/useAruna'
import { useUserDirectory } from '@/composables/useUserDirectory'
import type { AuditRecord } from '@/lib/api'
import { errorMessage, formatDateTime, truncateMiddle } from '@/lib/utils'
import { ChevronDown, Copy, Eye, FileInput, Filter, Flag, Pencil, Plus, ScrollText, Tag, Trash2, Unlink, X } from '@lucide/vue'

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

watch([() => props.groupId, dataset, sessionEpoch], () => void load(), { immediate: true })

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
  <section aria-labelledby="group-audit-heading">
    <SectionHeading
      id="group-audit-heading"
      title="Audit trail"
      :icon="ScrollText"
      :count="count"
      info="Dataset changes, oldest first. Group admins only."
    >
      <template #actions>
        <Button v-if="dataset" variant="outline" size="sm" @click="filterDataset('')"><X class="size-3.5" /> Show every dataset</Button>
        <RefreshButton :busy="loading" sr-label="Reload the audit trail" @click="load()" />
      </template>
    </SectionHeading>

    <Notice v-if="partial" tone="warning" class="mb-3">
      {{ missingNodes === 1 ? '1 node' : `${missingNodes} nodes` }} did not answer, so records may be missing. Reload to ask again.
    </Notice>
    <Notice v-if="dataset" tone="info" class="mb-3">
      Showing one dataset: <RouterLink :to="{ name: 'dataset', params: { id: dataset } }" class="hover:underline" :class="titles?.[dataset] ? '' : 'font-mono'">{{ titles?.[dataset] ?? truncateMiddle(dataset) }}</RouterLink>
    </Notice>

    <ListShell
      :state="state"
      :error="loadError ?? undefined"
      :empty-title="dataset ? 'No audit records for this dataset' : 'No audit records'"
      @retry="load()"
    >
      <ul class="divide-y divide-border-subtle">
        <li v-for="(record, index) in records" :key="`${record.node_id}-${record.occurred_at_ms}-${index}`" class="flex items-center gap-3 px-5 py-3">
          <!-- Every row is about a dataset, so the tile keeps that color and its icon names the action. -->
          <IconTile :icon="OPERATIONS[record.operation]?.icon ?? ScrollText" tone="aqua" size="sm" class="self-start" />
          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="text-sm">
              <span class="font-medium">{{ operationLabel(record.operation) }}</span>
              <span class="text-muted-foreground"> by </span>
              <RouterLink :to="{ name: 'user', params: { id: record.user_id } }" class="hover:underline">{{ userName(record.user_id) }}</RouterLink>
            </p>
            <p class="flex flex-wrap items-center gap-x-4 gap-y-0.5 type-secondary">
              <RouterLink :to="{ name: 'dataset', params: { id: record.document_id } }" class="hover:underline" :class="titles?.[record.document_id] ? 'text-foreground' : 'font-mono'">{{ titles?.[record.document_id] ?? truncateMiddle(record.document_id) }}</RouterLink>
              <span class="tabular-nums">{{ formatDateTime(record.occurred_at_ms) }}</span>
              <NodeLabel :node-id="record.node_id" size="sm" />
            </p>
            <p v-if="record.details" class="truncate font-mono text-xs text-muted-foreground" :title="record.details">{{ record.details }}</p>
          </div>
          <Button v-if="!dataset" variant="ghost" size="sm" class="text-muted-foreground max-sm:w-8 max-sm:px-0" aria-label="Show only this dataset" title="Show only this dataset" @click="filterDataset(record.document_id)"><Filter class="size-3.5" /><span class="max-sm:sr-only">Filter</span></Button>
        </li>
      </ul>
      <template v-if="cursor || moreError" #footer>
        <div class="flex items-center justify-center gap-3 py-1">
          <span v-if="moreError" class="text-xs text-destructive">{{ moreError }}</span>
          <Button v-if="cursor" variant="outline" size="sm" :disabled="loadingMore" @click="load(true)">
            <ChevronDown class="size-3.5" /> {{ loadingMore ? 'Loading…' : 'Load more' }}
          </Button>
        </div>
      </template>
    </ListShell>
  </section>
</template>
