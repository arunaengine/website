<script setup lang="ts">
// Record: when Aruna saved the dataset and its version, then the way to its metadata graph, its
// persistent id, Git repository and storage location.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import FactTile from '@/components/ui/FactTile.vue'
import IconTile from '@/components/ui/IconTile.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import PersistentIdSection from '@/components/metadata/PersistentIdSection.vue'
import DatasetGitRow from '@/components/metadata/view/DatasetGitRow.vue'
import DatasetStorageRow from '@/components/metadata/view/DatasetStorageRow.vue'
import { useAruna } from '@/composables/useAruna'
import type { DatasetViewState } from '@/composables/useDatasetView'
import type { RepositoryLink } from '@/lib/api'
import { crateGraph, crateRootId, stringProp } from '@/lib/dataEntities'
import { formatCount } from '@/lib/formatCount'
import { formatDateTime } from '@/lib/utils'
import { CalendarDays, ChartNetwork, History, List } from '@lucide/vue'

// `graph`: the page has no list of entities, so this card offers their graph.
const props = defineProps<{ state: DatasetViewState; links: RepositoryLink[] | null; graph?: boolean }>()
const emit = defineEmits<{ (e: 'graph'): void }>()
const { detailId, fetchedSummary, currentCrate, canWrite } = props.state
const { currentUser } = useAruna()

const entityCount = computed(() => crateGraph(currentCrate.value).length)
const version = computed(() => {
  const graph = crateGraph(currentCrate.value)
  const root = graph.find((entity) => entity['@id'] === crateRootId(currentCrate.value))
  return stringProp(root?.version) ?? ''
})
const dates = computed(() => {
  const saved = fetchedSummary.value
  const [created, updated] = saved ? [formatDateTime(saved.created_at), formatDateTime(saved.updated_at)] : ['', '']
  return [
    { label: 'Created', value: created, icon: CalendarDays },
    // A record nobody changed says its date once.
    { label: 'Updated', value: updated === created ? '' : updated, icon: CalendarDays },
    { label: 'Version', value: version.value, icon: History },
  ].filter((fact) => fact.value)
})
const pidSection = ref<InstanceType<typeof PersistentIdSection> | null>(null)
defineExpose({ reload: () => pidSection.value?.reload() })
</script>

<template>
  <section aria-labelledby="details-heading">
    <SectionHeading id="details-heading" title="Record" :icon="List" />
    <div class="surface overflow-hidden">
      <dl v-if="dates.length" class="grid grid-cols-2 gap-x-4 gap-y-5 p-5 max-sm:[&>:only-child]:col-span-2 sm:grid-cols-3">
        <FactTile v-for="fact in dates" :key="fact.label" :icon="fact.icon" :label="fact.label"><span class="tabular-nums">{{ fact.value }}</span></FactTile>
      </dl>
      <div v-if="graph" class="flex items-center gap-3 border-t border-border-subtle px-5 py-3.5">
        <IconTile :icon="ChartNetwork" size="sm" />
        <h3 class="min-w-0 flex-1 text-sm font-medium text-foreground">
          Metadata graph <span class="block text-xs font-normal tabular-nums text-muted-foreground">{{ formatCount(entityCount) }} {{ entityCount === 1 ? 'item' : 'items' }}</span>
        </h3>
        <Button variant="outline" size="sm" @click="emit('graph')"><ChartNetwork class="size-3.5" /> Show graph</Button>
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
