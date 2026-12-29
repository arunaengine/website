<script setup lang="ts">
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Notice from '@/components/ui/Notice.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import ImportDatasetDialog from '@/components/metadata/ImportDatasetDialog.vue'
import DatasetBrowse from '@/components/datasets/DatasetBrowse.vue'
import DatasetResults from '@/components/datasets/DatasetResults.vue'
import DatasetSearch from '@/components/datasets/DatasetSearch.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SparqlWorkbench from '@/components/datasets/SparqlWorkbench.vue'
import { computed, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useAruna } from '@/composables/useAruna'
import { assistantAvailable } from '@/composables/assistantState'
import { useDatasetSearch } from '@/composables/useDatasetSearch'
import { useViewMode } from '@/composables/useViewMode'
import { useSparqlWorkbench } from '@/composables/useSparqlWorkbench'
import { useJobs } from '@/composables/useJobs'
import { truncateMiddle } from '@/lib/utils'
import { Check, Ellipsis, Import, LayoutGrid, List, Plus, SearchCode, Sparkles, UserRoundCog } from '@lucide/vue'

const { currentUser } = useAruna()
const { jobsEnabled } = useJobs()
// A new or imported dataset needs a group the person may write in; a viewer only reads.
const { writable } = useWorkflowGroups()

const searchBox = ref<{ focus: () => void } | null>(null)
const state = useDatasetSearch(searchBox)
const {
  q,
  documentScope,
  expertMode,
  filterModel,
  groupFilter,
  groupNames,
  groupOptions,
  profileNotice,
  favError,
  searchActive,
  searchBusy,
  refreshBusy,
  browseSummary,
  favouritesOnly,
  pageCount,
  hits,
} = state
const view = useViewMode('datasets', 'list')
// The list holds what the table showed, so a kept choice of the table opens the list.
if (view.value === 'table') view.value = 'list'
const VIEWS = [
  { value: 'cards', label: 'Cards', icon: LayoutGrid },
  { value: 'list', label: 'List', icon: List },
]
const sparqlState = useSparqlWorkbench(documentScope)

// Run records are a type filter in the one list; an old link to their tab opens that filter.
const route = useRoute()
const router = useRouter()
if (route.query.tab === 'records') {
  void router.replace({ query: { ...route.query, tab: undefined, type: 'process-run,workflow-run' } })
}

const showImport = ref(false)

const askPrompt = computed(() =>
  q.value.trim()
    ? `Help me refine my search for "${q.value.trim()}" in this realm and summarize the results.`
    : 'Help me find datasets in this realm.',
)
// Lazy so the chat module stays out of this view's chunk.
function askAi() {
  void import('@/composables/useAssistantChat').then(({ useAssistantChat }) => useAssistantChat().openWith(askPrompt.value, 'dataset search'))
}
</script>

<template>
  <div>
    <!-- The query is a page of its own below Datasets. -->
    <PageHeader
      :title="expertMode ? 'SPARQL query' : 'Datasets'"
      :icon="expertMode ? SearchCode : undefined"
      :crumbs="expertMode ? [{ label: 'SPARQL query' }] : []"
      :docs="{ topic: 'datasets' }"
    >
      <template v-if="groupFilter" #breadcrumbs>
        <template v-if="groupFilter">
          <Badge variant="outline" :title="groupFilter">
            Group: {{ groupNames.get(groupFilter) ?? truncateMiddle(groupFilter) }}
          </Badge>
        </template>
      </template>
      <template #actions>
        <RefreshButton v-if="!expertMode" :busy="refreshBusy" @click="state.refreshShown" />
        <!-- An import registers a NEW document, so it lives here rather than on a dataset. -->
        <Button v-if="currentUser && jobsEnabled && writable.length && !expertMode" variant="outline" size="sm" class="max-sm:hidden" title="Import an RO-Crate, a repository record or a dataset from another realm" @click="showImport = true">
          <Import class="h-4 w-4" /> Import
        </Button>
        <Button v-if="currentUser && writable.length && !expertMode" size="sm" as-child>
          <RouterLink :to="{ name: 'dataset-new' }" aria-label="New dataset"><Plus class="h-4 w-4" /><span>New<span class="max-sm:hidden"> dataset</span></span></RouterLink>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon-sm" aria-label="More actions" title="More actions"><Ellipsis class="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-64">
            <DropdownMenuItem @click="router.push({ name: 'presets' })"><UserRoundCog class="h-3.5 w-3.5" /> Presets</DropdownMenuItem>
            <DropdownMenuItem v-if="currentUser && jobsEnabled && writable.length" :class="expertMode ? '' : 'sm:hidden'" @click="showImport = true"><Import class="h-3.5 w-3.5" /> Import</DropdownMenuItem>
            <DropdownMenuItem role="menuitemcheckbox" :aria-checked="expertMode" @click="expertMode = !expertMode">
              <SearchCode class="h-3.5 w-3.5" /> SPARQL query
              <Check v-if="expertMode" class="ml-auto h-3.5 w-3.5" />
            </DropdownMenuItem>
            <DropdownMenuItem v-if="assistantAvailable" @click="askAi"><Sparkles class="h-3.5 w-3.5" /> Ask the assistant</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </PageHeader>

    <div class="w-full page-x space-y-4 py-6">
      <SparqlWorkbench v-if="expertMode" :state="sparqlState" />

      <template v-else>
        <DatasetSearch
          ref="searchBox"
          v-model:query="q"
          v-model:filters="filterModel"
          :group-options="groupOptions"
          :busy="searchBusy"
        >
          <template v-if="!searchActive && hits.length" #tools>
            <p
              class="whitespace-nowrap text-[13px] tabular-nums text-muted-foreground"
              :title="pageCount !== null && !favouritesOnly ? 'The node estimates counts per group. Page totals are approximate.' : undefined"
            >{{ browseSummary }}</p>
            <OptionToggle :model-value="view" :options="VIEWS" icon-only aria-label="Show as" @update:model-value="(value: string) => (view = value as typeof view)" />
          </template>
        </DatasetSearch>

        <Notice v-if="profileNotice" tone="warning">{{ profileNotice }}</Notice>
        <p v-if="favError" class="text-xs text-destructive">{{ favError }}</p>

        <DatasetResults v-if="searchActive" :state="state" />

        <DatasetBrowse v-else :state="state" :view="view" />
      </template>
    </div>

    <ImportDatasetDialog v-model:open="showImport" />
  </div>
</template>
