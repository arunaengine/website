<script setup lang="ts">
// Browse path: one page at a time, navigated by page number. The realm is never
// enumerated; favourites browse the user's own id list.
import { useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Pagination from '@/components/ui/Pagination.vue'
import ListSkeleton from '@/components/ui/ListSkeleton.vue'
import Spinner from '@/components/ui/Spinner.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import DatasetCard from '@/components/datasets/DatasetCard.vue'
import DatasetRow from '@/components/datasets/DatasetRow.vue'
import DatasetTable from '@/components/datasets/DatasetTable.vue'
import { useAruna } from '@/composables/useAruna'
import type { DatasetSearchState } from '@/composables/useDatasetSearch'
import { useViewMode } from '@/composables/useViewMode'
import { formatCount } from '@/lib/formatCount'
import { LayoutGrid, List, Plus, Table } from '@lucide/vue'

// One list of every dataset, run records and profiles included; the type filter narrows it.
const props = defineProps<{ state: DatasetSearchState }>()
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
  catalogEstimate,
  hits,
  favBusy,
} = props.state
const { goToPage, retryBrowse, clearFilters, isFavourite, toggleFav } = props.state

const router = useRouter()
const { realm, currentUser, error, bootstrapped, refresh } = useAruna()

const view = useViewMode('datasets', 'list')
const VIEWS = [
  { value: 'cards', label: 'Cards', icon: LayoutGrid },
  { value: 'table', label: 'Table', icon: Table },
  { value: 'list', label: 'List', icon: List },
]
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
      class="space-y-3 transition-opacity"
      :class="browseStale ? 'opacity-40' : ''"
      :aria-busy="browseBusy"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <!-- Only the node's estimate is a total; rows on this page are not. -->
        <p class="text-sm text-muted-foreground">
          <template v-if="catalogEstimate !== null && !pageFiltering">
            About <span class="tabular-nums text-foreground">{{ formatCount(catalogEstimate) }}</span>
            {{ filtering ? (catalogEstimate === 1 ? 'matching dataset' : 'matching datasets') : catalogEstimate === 1 ? 'dataset' : 'datasets' }}
          </template>
        </p>
        <OptionToggle :model-value="view" :options="VIEWS" aria-label="Show as" @update:model-value="(value: string) => (view = value as typeof view)" />
      </div>
      <DatasetTable
        v-if="view === 'table'"
        :docs="hits"
        :can-favourite="Boolean(currentUser)"
        :is-favourite="isFavourite"
        :busy="favBusy"
        @toggle-favourite="toggleFav"
      />
      <ul v-else-if="view === 'list'" class="space-y-3">
        <DatasetRow
          v-for="doc in hits"
          :key="doc.ulid"
          :doc="doc"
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
        ? 'No dataset on this page matches the active filters. Try the next page, or search by name.'
        : pageFiltering
          ? 'No dataset on this page matches the active filters.'
          : `Nothing in ${realm.shortName} matches the active filters.`"
    >
      <Button variant="outline" @click="clearFilters">Clear filters</Button>
    </EmptyState>

    <EmptyState
      v-else
      :title="`No visible datasets in ${realm.shortName}`"
      description="No RO-Crate datasets are visible here yet."
    >
      <Button v-if="currentUser" @click="router.push({ name: 'dataset-new' })"><Plus class="h-4 w-4" /> Create dataset</Button>
    </EmptyState>

    <!-- The page count is derived from an approximate estimate, so it is
         shown as "about"; only a short page ends the listing. -->
    <div v-if="browseSource.length || browsePage > 1 || hasNextPage" class="flex flex-col items-center gap-2">
      <p
        class="text-xs text-muted-foreground"
        :title="pageCount !== null && !favouritesOnly ? 'The node estimates this count per group, so the number of pages is approximate.' : undefined"
      >
        {{ browseSummary }}
      </p>
      <Pagination
        :page="browsePage"
        :page-count="pageCount"
        :has-next="hasNextPage"
        :disabled="browseBusy"
        @update:page="goToPage"
      />
    </div>
  </template>
</template>
