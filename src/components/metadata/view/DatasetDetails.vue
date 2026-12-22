<script setup lang="ts">
// Record details: the way to the dataset's metadata graph, its persistent id, Git repository and
// storage location. A visitor of a dataset with none of them sees no section.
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
import { crateGraph } from '@/lib/dataEntities'
import { formatCount } from '@/lib/formatCount'
import { ChartNetwork, List } from '@lucide/vue'

// `graph`: the page has no list of entities, so this card offers their graph.
const props = defineProps<{ state: DatasetViewState; links: RepositoryLink[] | null; graph?: boolean }>()
const emit = defineEmits<{ (e: 'graph'): void }>()
const { detailId, fetchedSummary, currentCrate, canWrite } = props.state
const { currentUser } = useAruna()

const entityCount = computed(() => crateGraph(currentCrate.value).length)
const pidSection = ref<InstanceType<typeof PersistentIdSection> | null>(null)
defineExpose({ reload: () => pidSection.value?.reload() })
</script>

<template>
  <section aria-labelledby="details-heading" class="hidden has-[[data-details]>*:not(.hidden)]:block has-[[data-details]_section]:block">
    <SectionHeading id="details-heading" title="Record details" :icon="List" />
    <div class="surface overflow-hidden [&>*:first-child]:border-t-0" data-details>
      <div v-if="graph" class="flex items-center gap-3 border-t border-border-subtle px-5 py-3.5">
        <IconTile :icon="ChartNetwork" size="sm" />
        <h3 class="min-w-0 flex-1 text-sm font-medium text-foreground">
          Metadata graph <span class="block text-xs font-normal tabular-nums text-muted-foreground">{{ formatCount(entityCount) }} {{ entityCount === 1 ? 'item' : 'items' }}</span>
        </h3>
        <Button variant="outline" size="sm" aria-label="Show graph" @click="emit('graph')"><ChartNetwork class="size-3.5" /> Show</Button>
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
