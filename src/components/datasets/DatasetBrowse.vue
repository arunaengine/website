<script setup lang="ts">
// Browse path: one page at a time, navigated by page number. The realm is never
// enumerated; favourites browse the user's own id list.
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Pagination from '@/components/ui/Pagination.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import DatasetCard from '@/components/datasets/DatasetCard.vue'
import DatasetRow from '@/components/datasets/DatasetRow.vue'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import type { DatasetSearchState } from '@/composables/useDatasetSearch'
import type { ViewMode } from '@/composables/useViewMode'
import { sizeOf } from '@/lib/datasetFacts'
import { Plus } from '@lucide/vue'

// One list of every dataset, run records and profiles included; the type filter narrows it.
const props = defineProps<{ state: DatasetSearchState; view: ViewMode }>()
const {
  browsePage,
  browseSource,
  browseBusy,
  browseStale,
  browseError,
  keptBrowse,
  favouriteProblem,
  browseSummary,
  favouritesOnly,
  filtering,
  pageFiltering,
  hasNextPage,
  pageCount,
  hits,
  favBusy,
} = props.state
const { goToPage, retryBrowse, clearFilters, isFavourite, toggleFav } = props.state

const router = useRouter()
const { realm, currentUser, error, bootstrapped, refresh } = useAruna()
const { writable } = useWorkflowGroups()
// Sizes get a column once one dataset on the page states its own.
const sized = computed(() => hits.value.some((doc) => sizeOf(doc)))
</script>

<template>
  <!-- One placeholder until the catalog page and the session have answered;
       paging keeps the outgoing page on screen instead (browseStale). -->
  <ListSkeleton
    v-if="!bootstrapped || (browseBusy && !browseSource.length)"
    layout="cards"
    header
    :rows="6"
    label="Loading datasets"
  />

  <ErrorPanel v-else-if="browseError && !keptBrowse" :message="browseError" @retry="retryBrowse" />

  <ErrorPanel v-else-if="error && !keptBrowse" :message="error" @retry="refresh" />

  <!-- Unloaded favourites may hold the matches, so nothing here reads as empty. -->
  <ErrorPanel v-else-if="favouriteProblem && !hits.length" :message="favouriteProblem" @retry="retryBrowse" />

  <template v-else>
    <!-- Kept documents: the failed refresh reports next to them. -->
    <div v-if="keptBrowse" class="flex flex-wrap items-center justify-center gap-2 text-xs text-destructive">
      {{ browseError }}
      <Button variant="outline" size="sm" @click="retryBrowse">Try again</Button>
    </div>
    <div v-if="favouriteProblem" class="flex flex-wrap items-center justify-center gap-2 text-xs text-destructive">
      {{ favouriteProblem }}
      <Button variant="outline" size="sm" @click="retryBrowse">Try again</Button>
    </div>

    <Spinner v-if="browseStale" show-label :label="`Loading page ${browsePage}…`" class="flex" />

    <!-- Paging keeps the outgoing page on screen; it dims and is marked
         busy so it never reads as the page that was just requested. -->
    <div
      v-if="hits.length"
      class="transition-opacity"
      :class="browseStale ? 'opacity-40' : ''"
      :aria-busy="browseBusy"
    >
      <ul v-if="view === 'list'" class="surface grid divide-y divide-border-subtle overflow-hidden" :class="sized ? 'lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,10rem)_minmax(0,8rem)_minmax(0,9rem)_auto_auto_auto]' : 'lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,10rem)_minmax(0,8rem)_minmax(0,9rem)_auto_auto]'">
        <li class="type-label col-span-full hidden h-9 grid-cols-subgrid items-center gap-x-4 px-5 lg:grid" aria-hidden="true">
          <span class="col-span-2">Name</span><span>Group</span><span>License</span><span>By</span><span v-if="sized" class="text-right">Size</span><span>Updated</span>
        </li>
        <DatasetRow
          v-for="doc in hits"
          :key="doc.ulid"
          :doc="doc"
          :size="sized"
          :favourite="isFavourite(doc.ulid)"
          :busy="favBusy.has(doc.ulid)"
          @toggle-favourite="toggleFav"
        />
      </ul>
      <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <DatasetCard
          v-for="doc in hits"
          :key="doc.ulid"
          :doc="doc"
          :favourite="isFavourite(doc.ulid)"
          :busy="favBusy.has(doc.ulid)"
          @toggle-favourite="toggleFav"
        />
      </div>
    </div>

    <!-- Past the end: the estimate can under- or over-count, so a page
         number can outrun the listing. Never strand the user there. -->
    <EmptyState
      v-else-if="browsePage > 1 && !browseSource.length"
      title="Nothing on this page"
      :description="`Page ${browsePage} is past the end of this listing.`"
    >
      <div class="flex flex-wrap items-center justify-center gap-2">
        <Button variant="outline" @click="goToPage(browsePage - 1)">Previous page</Button>
        <Button variant="outline" @click="goToPage(1)">First page</Button>
      </div>
    </EmptyState>

    <EmptyState
      v-else-if="filtering"
      title="No matches on this page"
      :description="hasNextPage
        ? 'Try another page or search'
        : undefined"
    >
      <Button variant="outline" @click="clearFilters">Clear filters</Button>
    </EmptyState>

    <EmptyState
      v-else
      :title="`No visible datasets in ${realm.shortName}`"
    >
      <Button v-if="currentUser && writable.length" @click="router.push({ name: 'dataset-new' })"><Plus class="h-4 w-4" /> New dataset</Button>
    </EmptyState>

    <!-- The page count is derived from an approximate estimate, so it is
         shown as "about"; only a short page ends the listing. -->
    <div v-if="browseSource.length || browsePage > 1 || hasNextPage" class="flex flex-col items-center gap-2">
      <p v-if="!hits.length" class="text-xs text-muted-foreground">{{ browseSummary }}</p>
      <Pagination
        v-if="browsePage > 1 || hasNextPage"
        :page="browsePage"
        :page-count="pageCount"
        :has-next="hasNextPage"
        :disabled="browseBusy"
        @update:page="goToPage"
      />
    </div>
  </template>
</template>
