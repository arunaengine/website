<script setup lang="ts">
// Details: the dataset's technical facts in Aruna, then the way to its metadata graph, its persistent
// id, Git repository and storage location.
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import FactTile from '@/components/ui/FactTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import PersistentIdSection from '@/components/metadata/PersistentIdSection.vue'
import DatasetGitRow from '@/components/metadata/view/DatasetGitRow.vue'
import DatasetStorageRow from '@/components/metadata/view/DatasetStorageRow.vue'
import { useAruna } from '@/composables/useAruna'
import type { DatasetViewState } from '@/composables/useDatasetView'
import type { RepositoryLink } from '@/lib/api'
import { crateGraph, crateRootId, stringProp } from '@/lib/dataEntities'
import { formatCount } from '@/lib/formatCount'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { CalendarPlus, Fingerprint, List, Users, Waypoints, History, CalendarDays } from '@lucide/vue'

// `graph`: the page has no list of entities, so this card offers their graph.
const props = defineProps<{ state: DatasetViewState; links: RepositoryLink[] | null; graph?: boolean }>()
const emit = defineEmits<{ (e: 'graph'): void }>()
const { detailId, fetchedSummary, currentCrate, canWrite } = props.state
const { currentUser, myGroups } = useAruna()

const groupId = computed(() => fetchedSummary.value?.group_id ?? '')
const group = computed(() => myGroups.value.find((entry) => entry.id === groupId.value))
const entityCount = computed(() => crateGraph(currentCrate.value).length)
const version = computed(() => {
  const graph = crateGraph(currentCrate.value)
  const root = graph.find((entity) => entity['@id'] === crateRootId(currentCrate.value))
  return stringProp(root?.version) ?? ''
})
const pidSection = ref<InstanceType<typeof PersistentIdSection> | null>(null)
defineExpose({ reload: () => pidSection.value?.reload() })
</script>

<template>
  <section aria-labelledby="details-heading">
    <SectionHeading id="details-heading" title="Details" :icon="List" />
    <div class="surface overflow-hidden">
      <dl class="grid gap-x-4 gap-y-5 p-5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
        <FactTile v-if="groupId" :icon="Users" label="Group">
          <RouterLink v-if="group" :to="{ name: 'group', params: { id: groupId } }" class="text-primary hover:underline">{{ group.name }}</RouterLink>
          <span v-else :title="groupId">{{ truncateMiddle(groupId) }}</span>
        </FactTile>
        <FactTile v-if="version" :icon="History" label="Version">{{ version }}</FactTile>
        <template v-if="fetchedSummary">
          <FactTile :icon="CalendarPlus" label="Created"><span class="tabular-nums">{{ formatDateTime(fetchedSummary.created_at) }}</span></FactTile>
          <FactTile :icon="CalendarDays" label="Updated"><span class="tabular-nums">{{ formatDateTime(fetchedSummary.updated_at) }}</span></FactTile>
        </template>
        <FactTile :icon="Fingerprint" label="Dataset ID">
          <span class="flex min-w-0 items-center gap-1"><code class="min-w-0 truncate font-mono text-xs font-normal" :title="detailId">{{ truncateMiddle(detailId, 10, 6) }}</code><CopyButton :value="detailId" label="Copy the dataset ID" /></span>
        </FactTile>
      </dl>
      <div v-if="graph" class="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle px-5 py-4">
        <h3 class="flex items-baseline gap-2 text-sm font-medium text-foreground">
          Metadata graph <span class="text-xs font-normal tabular-nums text-muted-foreground">{{ formatCount(entityCount) }} {{ entityCount === 1 ? 'entity' : 'entities' }}</span>
        </h3>
        <Button variant="outline" size="sm" @click="emit('graph')"><Waypoints class="size-3.5" /> Show graph</Button>
      </div>
      <div v-if="fetchedSummary" class="hidden border-t border-border-subtle px-5 py-4 has-[section]:block">
        <PersistentIdSection ref="pidSection" :document-id="detailId" :is-public="fetchedSummary.public" :links="links" />
      </div>
      <DatasetGitRow v-if="currentUser" :document-id="detailId" :can-write="canWrite" />
      <DatasetStorageRow
        v-if="currentUser && fetchedSummary"
        :document-id="detailId"
        :group-id="fetchedSummary.group_id"
        :can-write="canWrite"
      />
    </div>
  </section>
</template>
