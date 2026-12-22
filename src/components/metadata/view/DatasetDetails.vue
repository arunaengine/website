<script setup lang="ts">
// Record: when Aruna saved the dataset and its version, then the way to its metadata graph, its
// persistent id, Git repository and storage location.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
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
import { CalendarDays, List, Waypoints } from '@lucide/vue'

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
    { label: 'Created', value: created },
    // A record nobody changed says its date once.
    { label: 'Updated', value: updated === created ? '' : updated },
    { label: 'Version', value: version.value },
  ].filter((fact) => fact.value)
})
const pidSection = ref<InstanceType<typeof PersistentIdSection> | null>(null)
defineExpose({ reload: () => pidSection.value?.reload() })
</script>

<template>
  <section aria-labelledby="details-heading">
    <SectionHeading id="details-heading" title="Record" :icon="List" />
    <div class="surface overflow-hidden">
      <div v-if="dates.length" class="flex items-center gap-3 px-5 py-3.5">
        <IconTile :icon="CalendarDays" size="sm" />
        <dl class="flex min-w-0 flex-wrap gap-x-10 gap-y-2">
          <div v-for="fact in dates" :key="fact.label">
            <dt class="text-sm font-medium text-foreground">{{ fact.label }}</dt>
            <dd class="text-xs tabular-nums text-muted-foreground">{{ fact.value }}</dd>
          </div>
        </dl>
      </div>
      <div v-if="graph" class="flex items-center gap-3 border-t border-border-subtle px-5 py-3.5">
        <IconTile :icon="Waypoints" size="sm" />
        <h3 class="min-w-0 flex-1 text-sm font-medium text-foreground">
          Metadata graph <span class="block text-xs font-normal tabular-nums text-muted-foreground">{{ formatCount(entityCount) }} {{ entityCount === 1 ? 'item' : 'items' }}</span>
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
