<script setup lang="ts">
// The latest datasets and run records, newest first from the registry, under a section heading. A
// node that cannot order by recency falls back to the loaded catalog window; a failed refresh keeps
// the list shown. It says there are none only when the registry was read to its end.
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { FileJson2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DatasetTile from '@/components/datasets/DatasetTile.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import type { MetadataDoc } from '@/data/types'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { crateTypeOf } from '@/lib/crateType'
import { licenseOf } from '@/lib/datasetFacts'
import { relativeTime } from '@/lib/utils'

/** `limit`: how many rows, so the card ends with the list beside it. */
const props = withDefaults(defineProps<{ refreshRevision?: number; limit?: number }>(), { refreshRevision: 0, limit: 4 })
const READ = 5

const { currentUser, metadata, myGroups, listRecentMetadata, sessionEpoch } = useAruna()
const { writable } = useWorkflowGroups()
const recent = ref<{ documents: MetadataDoc[]; complete: boolean } | null>(null)
const settled = ref(false)
let round = 0

async function load() {
  const mine = ++round
  const epoch = sessionEpoch.value
  const answer = await listRecentMetadata(READ).catch(() => null)
  if (mine !== round || epoch !== sessionEpoch.value) return
  if (answer || !settled.value) recent.value = answer
  settled.value = true
}
watch([sessionEpoch, () => props.refreshRevision], () => void load(), { immediate: true })
watch(sessionEpoch, () => {
  recent.value = null
  settled.value = false
}, { flush: 'sync' })

const shown = computed(() =>
  (recent.value?.documents ?? [...metadata.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))).slice(0, props.limit),
)
const knownNone = computed(() => recent.value?.complete === true)
const groupName = (doc: MetadataDoc) => myGroups.value.find((group) => group.id === doc.realmId)?.name ?? null
const isRun = (doc: MetadataDoc) => crateTypeOf(doc).endsWith('-run')
const files = (doc: MetadataDoc) => doc.linkedObjects?.length ?? 0
</script>

<template>
  <section class="flex flex-col" aria-labelledby="recent-datasets-heading">
    <SectionHeading id="recent-datasets-heading" :title="currentUser ? 'Recent datasets' : 'Recent public datasets'" :icon="FileJson2">
      <template #actions>
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'datasets' }">All datasets</RouterLink></Button>
      </template>
    </SectionHeading>
    <div class="surface flex flex-1 flex-col overflow-hidden">
      <p v-if="!settled" class="px-5 py-4 text-xs text-muted-foreground">Loading…</p>
      <!-- The walk stopped early or only the loaded window was read: older datasets may exist. -->
      <EmptyState v-else-if="!shown.length" compact bare :icon="FileJson2" :title="knownNone ? 'No visible datasets' : 'No recent datasets'">
        <RouterLink v-if="knownNone && currentUser && writable.length" :to="{ name: 'dataset-new' }" class="text-sm font-medium text-primary hover:underline">New dataset</RouterLink>
      </EmptyState>
      <ul v-else class="divide-y divide-border-subtle">
        <li v-for="doc in shown" :key="doc.ulid" class="flex items-start gap-3 px-4 py-3 hover:bg-muted/40 sm:px-5">
          <DatasetTile :doc="doc" />
          <div class="min-w-0 flex-1">
            <RouterLink :to="{ name: 'dataset', params: { id: doc.ulid } }" class="line-clamp-4 sm:line-clamp-2 break-words text-sm font-medium text-foreground hover:underline">
              {{ doc.title }}
            </RouterLink>
            <p class="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
              <span v-if="isRun(doc)">Run record</span>
              <span v-if="files(doc)" >{{ files(doc) }} {{ files(doc) === 1 ? 'file' : 'files' }}</span>
              <span v-if="groupName(doc)" >{{ groupName(doc) }}</span>
              <span v-if="doc.license" >{{ licenseOf(doc) }}</span>
              <span><span class="sr-only">Updated </span>{{ relativeTime(doc.updatedAt) }}</span>
            </p>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>
