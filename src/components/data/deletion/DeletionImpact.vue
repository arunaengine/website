<script setup lang="ts">
// What the chosen deletion touches: the node's bounded inventory, the sync
// relationships a bucket delete removes, datasets that reference the content,
// source bindings, and the quota a delete marker does not free.
import { computed } from 'vue'
import CompactList from '@/components/ui/CompactList.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import DatasetReferencesPreflightPanel from '@/components/data/DatasetReferencesPreflightPanel.vue'
import type { BacklinkPreflightResponse } from '@/lib/backlinks'
import type { StorageDeletionPreflight } from '@/lib/storageDeletion'

const props = defineProps<{
  preflight: StorageDeletionPreflight | null
  preflightBusy: boolean
  /** Bucket scope only: the relationships the delete would remove. */
  showSyncRemoval: boolean
  /** Quota sentence for an option that only writes a delete marker. */
  quotaNote: string | null
  syncApplies: boolean
  sourceStatus: 'unknown' | 'loading' | 'loaded' | 'error'
  sourceError: string | null
  sourceCount: number
  backlinkPreflight: BacklinkPreflightResponse | null
  backlinkBusy: boolean
  backlinkError: string | null
  selection?: boolean
  /** The request names one file, so a count of one says nothing new. */
  single?: boolean
}>()

const onlyFile = computed(() => {
  const counts = props.preflight?.counts
  return !!props.single && !!counts && inventoryRows(props.preflight!).every((row) => row.label === 'Files' && row.value === 1)
})

const syncRows = computed(() =>
  (props.preflight?.sync_relationships ?? []).map((relationship) => ({
    key: relationship.relationship_id,
    text: `${relationship.direction}: ${relationship.source} to ${relationship.target}`,
  })),
)

function inventoryRows(preflight: StorageDeletionPreflight) {
  return [
    { label: 'Files', value: preflight.counts.current_heads },
    { label: 'Older versions', value: preflight.counts.noncurrent_versions },
    { label: 'Deletion marks', value: preflight.counts.delete_markers },
    { label: 'Unfinished uploads', value: preflight.counts.open_multipart_uploads },
  ].filter((row, index) => !index || row.value)
}
</script>

<template>
  <div class="space-y-3 text-xs">
    <Spinner v-if="props.preflightBusy" show-label label="Checking what this contains…" />

    <template v-else-if="props.preflight">
      <!-- One file without older versions holds nothing to count. -->
      <section v-if="!onlyFile" class="space-y-2 border-t border-border-subtle pt-3">
        <h4 class="font-medium text-foreground">Contents</h4>
        <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground">
          <div v-for="row in inventoryRows(props.preflight)" :key="row.label" class="contents">
            <dt>{{ row.label }}</dt>
            <dd class="text-right font-mono text-foreground">{{ row.value }}</dd>
          </div>
        </dl>
        <p v-if="!props.preflight.counts.complete" class="text-status-warn">
          Partial counts. Actual totals may be higher.
        </p>
        <p v-if="props.preflight.truncation.versions_truncated" class="text-muted-foreground">
          More versions and deletion marks exist
        </p>
        <p v-if="props.preflight.truncation.multipart_uploads_truncated" class="text-muted-foreground">
          More unfinished uploads exist
        </p>
        <p v-if="props.preflight.counts.open_multipart_uploads > 0" class="text-muted-foreground">
          Unfinished uploads are stopped first.
        </p>
      </section>

      <p v-if="!props.preflight.permissions.read" class="text-muted-foreground">You may not read what this holds, so the counts may be too low.</p>
      <p v-if="!props.preflight.permissions.purge" class="text-muted-foreground">Permanent deletion unavailable</p>

      <Notice
        v-if="props.showSyncRemoval && props.preflight.sync_relationships_apply_to_bucket_delete"
        tone="warning"
        class="space-y-2"
      >
        <h4 class="font-medium">Sync-relationship removal</h4>
        <template v-if="syncRows.length">
          <p>
            Also removes sync relationships and repairs remote mirrors.
          </p>
          <CompactList label="sync relationship" :items="syncRows" />
        </template>
        <p v-else>No sync relationships will be removed.</p>
      </Notice>
    </template>

    <Notice v-if="props.quotaNote" tone="info">{{ props.quotaNote }}</Notice>

    <DatasetReferencesPreflightPanel
      :preflight="props.backlinkPreflight"
      :busy="props.backlinkBusy"
      :error="props.backlinkError"
      :selection="props.selection"
    />

    <section v-if="props.sourceStatus !== 'loaded' || props.sourceCount" aria-label="Source bindings" class="space-y-1 border-t border-border-subtle pt-3">
      <h4 class="font-medium text-foreground">Source bindings</h4>
      <Spinner v-if="props.sourceStatus === 'loading'" show-label label="Checking source bindings…" />
      <Notice v-else-if="props.sourceStatus === 'error'" tone="warning">
        <p class="font-medium">Source-binding lookup failed.</p>
        <p>Existing source bindings are unknown.</p>
        <p v-if="props.sourceError" class="mt-1 break-all font-mono text-xs">{{ props.sourceError }}</p>
      </Notice>
      <Notice v-else-if="props.sourceStatus === 'unknown'" tone="warning">
        Source-binding coverage is unknown for this scope.
      </Notice>
      <p v-else-if="props.sourceCount" class="text-status-warn">
        {{ props.sourceCount }} source binding{{ props.sourceCount === 1 ? '' : 's' }} apply to this scope. Deletion does not detach source bindings.
      </p>
    </section>

    <section
      v-if="props.syncApplies"
      aria-label="Sync relationships"
      class="space-y-1 border-t border-border-subtle pt-3"
    >
      <h4 class="font-medium text-foreground">Sync relationships</h4>
      <p class="text-muted-foreground">This scope overlaps a sync relationship. Sync state is separate from dataset references and source bindings.</p>
    </section>
  </div>
</template>
