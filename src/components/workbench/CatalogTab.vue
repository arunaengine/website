<script setup lang="ts">
// The Catalog tab: the Create entries, then one list of everything the person can start in the group
// of the top bar, with search, a chip per kind (`?kind=`), From and curation filters, pins first,
// Details in a centered modal, and Run or Open. A kind a node did not answer for stays not known.
import StatusPill from '@/components/ui/StatusPill.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { AppWindow, ArrowRight, CirclePlus, Download, Ellipsis, FolderOpen, GitBranch, Info, LayoutDashboard, Library, NotebookPen, Pin, Play, Star, Trash2, Upload, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import type { TileTone } from '@/components/ui/IconTile.vue'
import FilterMenu from '@/components/compute/FilterMenu.vue'
import FilterFold from '@/components/ui/FilterFold.vue'
import KindTile from '@/components/compute/KindTile.vue'
import NotebookPicker from '@/components/notebook/NotebookPicker.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRouteTab } from '@/composables/useRouteTab'
import { useSavedRuns } from '@/composables/useSavedRuns'
import { formatCount } from '@/lib/formatCount'
import { onWake } from '@/lib/poll'
import type { SavedRun } from '@/lib/savedRuns'
import { errorMessage } from '@/lib/utils'
import type { PortalFeature } from '@/lib/features'
import CatalogDetails from './CatalogDetails.vue'
import CreateCards from './CreateCards.vue'
import { CATALOG_KINDS, CURATION_WORDS, launchRoute, orderItems, useCatalog, type CatalogItem, type CatalogKind } from './catalog'
import { useDeskLayouts } from './layouts'
import { usePins } from './pins'
import { useOffWords } from './switched'

const LOOK: Record<CatalogKind, { icon: typeof GitBranch; tone: TileTone }> = {
  workflow: { icon: GitBranch, tone: 'indigo' },
  tool: { icon: Wrench, tone: 'indigo' },
  notebook: { icon: NotebookPen, tone: 'indigo' },
  applet: { icon: AppWindow, tone: 'indigo' },
  template: { icon: Star, tone: 'indigo' },
}

const props = defineProps<{ refreshRevision?: number }>()
const route = useRoute()
const router = useRouter()
const groupId = computed(() => activeGroupId.value || null)
const catalog = useCatalog(groupId)
watch(() => props.refreshRevision, () => catalog.reload())
const pins = usePins()
const desk = useDeskLayouts()
const creates = ref(0)

const offered = computed(() => CATALOG_KINDS.filter((entry) => catalog.kinds.value[entry.kind]))
const kind = useRouteTab(['all', ...CATALOG_KINDS.map((entry) => entry.kind)], 'all', 'kind')
// An address of a kind whose feature is off for the group says so, instead of an empty list.
const KIND_FEATURES: Partial<Record<CatalogKind, PortalFeature>> = { workflow: 'workflows', tool: 'workflows', notebook: 'notebooks', applet: 'applets' }
const offWords = useOffWords(() => KIND_FEATURES[kind.value as CatalogKind] ?? null)
// A kind that is off or hidden filters nothing: the list shows every kind that is on, not an empty list.
const kindShown = computed(() => (offWords.value || (kind.value !== 'all' && !catalog.kinds.value[kind.value as CatalogKind]) ? 'all' : kind.value))
const text = ref('')
const from = ref<string[]>([])
const levels = ref<string[]>([])
const page = ref(1)
const pageSize = ref(10)

const partOf = (value: CatalogKind) => catalog.parts.value.find((part) => part.kind === value)
const known = (value: CatalogKind) => partOf(value)?.state === 'ready'
const kindWord = (value: CatalogKind) => CATALOG_KINDS.find((entry) => entry.kind === value)!.one

const ordered = computed(() => orderItems(catalog.items.value, pins.pins.value))
const searched = computed(() => {
  const words = text.value.trim().toLowerCase()
  return ordered.value.filter((item) => (!words || `${item.name} ${item.about} ${item.from} ${kindWord(item.kind)}`.toLowerCase().includes(words))
    && (!from.value.length || from.value.includes(item.from))
    && (!levels.value.length || (item.curation !== null && levels.value.includes(item.curation))))
})
const rows = computed(() => searched.value.filter((item) => kindShown.value === 'all' || item.kind === kindShown.value))
const shown = computed(() => rows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
// Only tools carry a level, so the column steps aside on a page without one.
const levelsShown = computed(() => shown.value.some((item) => item.curation))
watch([kind, text, from, levels, groupId], () => (page.value = 1))
watch(() => rows.value.length, (count) => {
  if ((page.value - 1) * pageSize.value >= count) page.value = Math.max(1, Math.ceil(count / pageSize.value))
})

// A count shows only while its part is known; a part a node did not answer for would count too low.
const chips = computed(() => [
  { value: 'all', label: 'All', count: offered.value.every((entry) => known(entry.kind)) ? searched.value.length : undefined },
  ...offered.value.map((entry) => ({ value: entry.kind, label: entry.many, count: known(entry.kind) ? searched.value.filter((item) => item.kind === entry.kind).length : undefined })),
])
const fromOptions = computed(() => [...new Set(catalog.items.value.map((item) => item.from))].sort().map((value) => ({ value, label: value })))
const levelOptions = computed(() => (catalog.kinds.value.tool ? Object.entries(CURATION_WORDS).map(([value, label]) => ({ value, label })) : []))
const filtered = computed(() => kindShown.value !== 'all' || Boolean(text.value.trim()) || from.value.length > 0 || levels.value.length > 0)
function clearFilters() {
  kind.value = 'all'
  text.value = ''
  from.value = []
  levels.value = []
}

// The parts the list depends on now: the chosen kind, or every kind offered.
const relevant = computed(() => catalog.parts.value.filter((part) => kindShown.value === 'all' || part.kind === kindShown.value))
const shellState = computed<'loading' | 'error' | 'ready'>(() => {
  const parts = catalog.parts.value
  if (parts.length && parts.every((part) => part.state === 'failed')) return 'error'
  if (!catalog.items.value.length && parts.some((part) => part.state === 'loading')) return 'loading'
  return 'ready'
})
// Each node that did not answer is named once, with the kinds it leaves not known.
const missing = computed(() => {
  const parts = catalog.parts.value.filter((part) => part.missing.length && part.state !== 'loading')
  const nodes = [...new Set(parts.flatMap((part) => part.missing))]
  if (!nodes.length) return null
  const kinds = parts.map((part) => CATALOG_KINDS.find((entry) => entry.kind === part.kind)!.many.toLowerCase())
  const names = nodes.length > 1 ? `${nodes.slice(0, -1).join(', ')} and ${nodes.at(-1)}` : nodes[0]
  return `${names} did not answer, so ${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0]} there are not known.`
})
const emptyLoading = computed(() => relevant.value.some((part) => part.state === 'loading'))
const emptyUnknown = computed(() => relevant.value.some((part) => part.state !== 'ready'))

const details = ref<CatalogItem | null>(null)
const detailsOpen = ref(false)
function openDetails(item: CatalogItem) {
  details.value = item
  detailsOpen.value = true
}
// Details follow the item when the list is read again, and close when it is gone.
watch(catalog.items, (items) => {
  if (!details.value) return
  const next = items.find((item) => item.key === details.value!.key)
  if (next) details.value = next
  else detailsOpen.value = false
})

const actionWord = (item: CatalogItem) => (item.kind === 'notebook' || item.kind === 'applet' ? 'Open' : 'Run')
function moreOf(item: CatalogItem): Array<{ label: string; to: RouteLocationRaw }> {
  if (item.kind === 'workflow' && item.workflow) return [{ label: 'Open the workflow', to: { name: 'workflow-detail', params: { workflowId: item.workflow.workflow_id } } }]
  if (item.kind === 'applet') return [{ label: 'Open the workspace', to: { name: 'applet', params: { appletId: item.applet.applet_id }, query: { node: item.applet.host_node } } }]
  return []
}

// The Create window goes onto the open layout once; the Desk then shows it.
const onDesk = computed(() => Boolean(desk.current.value?.windows.some((spec) => spec.kind === 'create')))
function showOnDesk() {
  if (!onDesk.value) desk.add('create')
  void router.push({ name: 'workbench' })
}

// `?new=1` of the old Notebooks tab opens Create notebook once.
const startNew = computed(() => (route.query.new === '1' ? 'notebook' : undefined))
function newStarted() {
  const query = { ...route.query }
  delete query.new
  void router.replace({ query, hash: route.hash })
}

// Run templates live in this browser: a file brings them in or takes them along, and Remove is final.
const saved = useSavedRuns()
const picker = ref<HTMLInputElement | null>(null)
const opening = ref(false)
const removing = ref<SavedRun | null>(null)
const done = ref<string | null>(null)
const failure = ref<string | null>(null)
const templatesWord = (count: number) => `${formatCount(count)} ${count === 1 ? 'run template' : 'run templates'}`
function exportAll() {
  saved.exportFile()
  done.value = `Exported ${templatesWord(saved.runs.value.length)} to my-runs.json.`
}
async function chosen(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  failure.value = null
  done.value = null
  const before = saved.runs.value.length
  try {
    await saved.importFile(file)
    done.value = `Imported ${templatesWord(Math.max(0, saved.runs.value.length - before))}.`
  } catch (cause) {
    failure.value = errorMessage(cause)
  }
}
function remove(run: SavedRun) {
  saved.remove(run.id)
  removing.value = null
  done.value = `Removed ${run.name}.`
}

const stopWake = onWake(() => void pins.refresh())
onBeforeUnmount(stopWake)
</script>

<template>
  <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group above</Notice>
  <template v-else>
    <Notice v-if="offWords" tone="info" class="mb-4" data-feature-off>{{ offWords }}</Notice>
    <section v-show="creates > 0" class="mb-8" aria-labelledby="catalog-create">
      <SectionHeading id="catalog-create" title="Create" :icon="CirclePlus">
        <template #actions>
          <Button v-if="desk.ready.value" variant="outline" size="sm" class="max-sm:hidden" data-create-to-desk @click="showOnDesk"><LayoutDashboard class="size-3.5" /> {{ onDesk ? 'Open on Desk' : 'Add to Desk' }}</Button>
        </template>
      </SectionHeading>
      <CreateCards :start="startNew" @count="(value: number) => (creates = value)" @started="newStarted" />
    </section>

    <section aria-labelledby="catalog-list">
      <SectionHeading id="catalog-list" title="Catalog items" :icon="Library">
        <template v-if="catalog.kinds.value.notebook || catalog.kinds.value.template" #actions>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="outline" size="icon" class="h-8 w-8" title="More for the Catalog" aria-label="More for the Catalog" data-catalog-more><Ellipsis class="size-3.5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem v-if="catalog.kinds.value.notebook" class="cursor-pointer" @select="opening = true"><FolderOpen class="h-3.5 w-3.5" /> Open a notebook</DropdownMenuItem>
              <template v-if="catalog.kinds.value.template">
                <DropdownMenuItem class="cursor-pointer" @select="picker?.click()"><Upload class="h-3.5 w-3.5" /> Import run templates</DropdownMenuItem>
                <DropdownMenuItem v-if="saved.runs.value.length" class="cursor-pointer" @select="exportAll"><Download class="h-3.5 w-3.5" /> Export run templates</DropdownMenuItem>
              </template>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </SectionHeading>
      <Notice v-if="failure || saved.failure.value" tone="error" class="mb-3">{{ failure || saved.failure.value }}</Notice>
      <p v-else-if="done" role="status" class="mb-3 text-xs text-muted-foreground">{{ done }}</p>
      <Notice v-if="missing" tone="warning" class="mb-3 flex flex-wrap items-center gap-3" data-catalog-missing>
        <span class="flex-1">{{ missing }}</span>
        <Button variant="outline" size="sm" @click="catalog.reload()">Try again</Button>
      </Notice>
      <Notice v-if="pins.status.value.state === 'failed'" tone="error" class="mb-3 flex flex-wrap items-center gap-3">
        <span class="flex-1">{{ pins.status.value.message }}</span>
        <Button variant="outline" size="sm" @click="pins.save()">Save again</Button>
      </Notice>
      <Notice v-else-if="pins.status.value.state === 'too-large'" tone="error" class="mb-3">{{ pins.status.value.message }}</Notice>

      <ListShell :state="shellState" error="The Catalog could not be read." :rows="6" @retry="catalog.reload()">
        <template #filters>
          <Input v-model="text" type="search" placeholder="Search catalog" aria-label="Find in the Catalog" class="h-8 min-w-0 flex-1 basis-40 text-xs sm:max-w-72" />
          <FilterChips class="max-sm:order-last max-sm:w-full" :model-value="kindShown" :options="chips" aria-label="Filter the Catalog by kind" data-kind-chips @update:model-value="(value: string) => (kind = value)" />
          <!-- On a phone the filters stand beside the search, and the kinds below both. -->
          <div class="flex flex-wrap items-center gap-2 max-sm:contents lg:ml-auto">
          <FilterFold :active="[from, levels].filter((picked) => picked.length).length">
            <FilterMenu v-model="from" label="From" :options="fromOptions" />
            <FilterMenu v-if="levelOptions.length" v-model="levels" label="Checked by" :options="levelOptions" />
          </FilterFold>
          <Button v-if="filtered && rows.length" variant="ghost" size="sm" @click="clearFilters">Clear filters</Button>
          </div>
        </template>

        <div v-if="!rows.length" class="px-5 py-8">
          <p v-if="emptyLoading" class="text-center text-sm text-muted-foreground">Loading the Catalog</p>
          <EmptyState v-else-if="emptyUnknown" compact class="rounded-none border-0 shadow-none" title="Catalog status unknown" description="Node unavailable">
            <Button variant="outline" size="sm" @click="catalog.reload()">Try again</Button>
          </EmptyState>
          <EmptyState v-else compact class="rounded-none border-0 shadow-none" :title="filtered ? 'No matches' : 'No items'">
            <Button v-if="filtered" variant="outline" size="sm" @click="clearFilters">Clear filters</Button>
          </EmptyState>
        </div>
        <table v-else class="data-table data-table-tall">
          <thead class="max-sm:hidden">
            <tr>
              <th class="w-12 pl-5 pr-0">Kind</th>
              <th class="pl-5">Name</th>
              <th v-if="levelsShown" class="hidden whitespace-nowrap lg:table-cell">Checked by</th>
              <th class="text-right"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in shown" :key="item.key" :data-catalog-row="item.name" :data-kind="item.kind">
              <td class="w-12 pl-5 pr-0 max-sm:pl-4"><KindTile :icon="LOOK[item.kind].icon" :tone="LOOK[item.kind].tone" :label="kindWord(item.kind)" /></td>
              <td class="w-full max-w-0 pl-5 max-sm:px-3">
                <span class="flex min-w-0 gap-x-2 gap-y-1 max-sm:flex-col max-sm:items-start sm:items-center">
                  <button type="button" class="line-clamp-2 min-w-0 text-left font-medium text-foreground hover:underline sm:line-clamp-1" :title="item.name" data-catalog-name @click="openDetails(item)">{{ item.name }}</button>
                  <StatusPill v-if="item.state" :state="item.state" class="!h-5" />
                </span>
                <!-- The top bar names the group, so only what comes from elsewhere says so. -->
                <p class="mt-0.5 flex gap-x-4 text-xs text-muted-foreground max-sm:hidden"><span class="min-w-0 truncate" :title="item.about">{{ item.about }}</span><span v-if="item.from !== catalog.groupName.value" class="shrink-0" data-from>{{ item.from }}</span></p>
              </td>
              <td v-if="levelsShown" class="hidden whitespace-nowrap text-[13px] text-muted-foreground lg:table-cell">{{ item.curation ? CURATION_WORDS[item.curation] : '-' }}</td>
              <td class="whitespace-nowrap pr-4 text-right max-sm:pl-0 max-sm:pr-3">
                <div class="inline-flex items-center gap-1.5 max-sm:gap-0.5">
                  <template v-if="launchRoute(item)">
                    <Button v-if="'to' in launchRoute(item)!" variant="outline" size="sm" class="max-sm:size-9 max-sm:px-0" as-child>
                      <RouterLink :to="(launchRoute(item) as { to: RouteLocationRaw }).to" :aria-label="`${actionWord(item)} ${item.name}`" data-catalog-act><component :is="actionWord(item) === 'Run' ? Play : ArrowRight" class="size-3.5" :class="actionWord(item) === 'Run' ? '' : 'sm:hidden'" /><span class="max-sm:hidden">{{ actionWord(item) }}</span></RouterLink>
                    </Button>
                    <Button v-else variant="outline" size="sm" class="max-sm:size-9 max-sm:px-0" as-child>
                      <a :href="(launchRoute(item) as { href: string }).href" target="_blank" rel="noopener" :aria-label="`Open ${item.name} in a new tab`" data-catalog-act><ArrowRight class="size-3.5 sm:hidden" /><span class="max-sm:hidden">Open</span></a>
                    </Button>
                  </template>
                  <IconButton
                    v-if="pins.ready.value"
                    :label="pins.isPinned(item.key) ? `Unpin ${item.name}` : `Pin ${item.name}`"
                    :aria-pressed="pins.isPinned(item.key)"
                    :class="pins.isPinned(item.key) ? 'text-primary' : 'text-muted-foreground'"
                    data-pin
                    @click="pins.toggle(item.key)"
                  ><Pin class="size-3.5" :fill="pins.isPinned(item.key) ? 'currentColor' : 'none'" /></IconButton>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button variant="outline" size="icon" class="h-8 w-8" :title="`More for ${item.name}`" :aria-label="`More for ${item.name}`" data-catalog-menu><Ellipsis class="size-3.5" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem class="cursor-pointer" @select="openDetails(item)"><Info class="h-3.5 w-3.5" /> Details</DropdownMenuItem>
                      <DropdownMenuItem v-for="entry in moreOf(item)" :key="entry.label" as-child>
                        <RouterLink :to="entry.to">{{ entry.label }}</RouterLink>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="item.kind === 'template' && item.saved" class="cursor-pointer text-destructive" @select="removing = item.saved"><Trash2 class="h-3.5 w-3.5" /> Remove</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <template #footer>
          <ListPager v-if="rows.length > 10" :page="page" :page-size="pageSize" :total="rows.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
          <p v-else class="text-xs tabular-nums text-muted-foreground">{{ formatCount(rows.length) }} {{ rows.length === 1 ? 'item' : 'items' }}{{ emptyUnknown ? ' listed, more may exist' : '' }}</p>
        </template>
      </ListShell>
    </section>
  </template>

  <CatalogDetails v-model:open="detailsOpen" :item="details" />
  <input ref="picker" type="file" accept="application/json,.json" class="hidden" aria-label="Import run templates" @change="chosen" />
  <NotebookPicker v-model:open="opening" />
  <ConfirmDialog
    :open="Boolean(removing)"
    :title="`Remove ${removing?.name ?? 'run template'}`"
    description="It is saved only on this computer. Without an exported file it cannot be restored."
    confirm-label="Remove"
    @update:open="(open: boolean) => { if (!open) removing = null }"
    @confirm="removing && remove(removing)"
  />
</template>
