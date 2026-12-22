<script setup lang="ts">
// The Start window: the pinned items of the Catalog, or what fits the files selected in the Files
// window, or what a search finds, each with Run or Open. Run of a workflow hands the selected files
// to its launch page, which starts nothing by itself. A window too small for its rows says so.
import EmptyHint from '@/components/ui/EmptyHint.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { AppWindow, Ellipsis, GitBranch, Info, Library, NotebookPen, Pin, RefreshCw, SearchX, Star, Upload, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { TileTone } from '@/components/ui/IconTile.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { formatCount } from '@/lib/formatCount'
import { onWake } from '@/lib/poll'
import CatalogDetails from '../CatalogDetails.vue'
import { orderItems, useCatalog, type CatalogItem, type CatalogKind } from '../catalog'
import { rowsThatFit } from '../elements/fit'
import { useDeskWindow } from '../frame'
import { useLaunchFiles, type LaunchTarget } from '../launch'
import { usePins } from '../pins'
import { useDeskSelection } from '../selection'
import { fitLine, fittingItems, importFor, kindWord, missingLine, searchItems, selectedFormats } from '../start'

const LOOK: Record<CatalogKind, { icon: typeof GitBranch; tone: TileTone }> = {
  workflow: { icon: GitBranch, tone: 'indigo' },
  tool: { icon: Wrench, tone: 'indigo' },
  notebook: { icon: NotebookPen, tone: 'indigo' },
  applet: { icon: AppWindow, tone: 'indigo' },
  template: { icon: Star, tone: 'indigo' },
}

const win = useDeskWindow()
const router = useRouter()
const catalog = useCatalog(win.groupId)
const pins = usePins()
const selection = useDeskSelection()
const handing = useLaunchFiles()
const { access } = useStartAccess()
const groups = useWorkflowGroups()
const { myGroups } = useAruna()
const { displayName } = useRealmNodes()

const group = computed(() => win.groupId.value ?? '')
const groupName = computed(() => myGroups.value.find((entry) => entry.id === group.value)?.name ?? 'this group')
const readOnly = computed(() => Boolean(group.value) && access(group.value).write === false)
const mayImport = computed(() => catalog.kinds.value.workflow && Boolean(group.value) && groups.canWrite(group.value))

const text = ref('')
const searching = computed(() => Boolean(text.value.trim()))
const chosen = computed(() => selectedFormats(selection.files.value))
const pinned = computed(() => orderItems(catalog.items.value.filter((item) => pins.isPinned(item.key)), pins.pins.value))
const fits = computed(() => fittingItems(catalog.items.value, chosen.value.formats, pins.pins.value))
const partOf = (kind: CatalogKind) => catalog.parts.value.find((part) => part.kind === kind)
const loading = computed(() => catalog.parts.value.some((part) => part.state === 'loading'))
const allKnown = computed(() => catalog.parts.value.every((part) => part.state === 'ready'))
const fitsLoading = computed(() => partOf('workflow')?.state === 'loading')

const mode = computed<'search' | 'fits' | 'unfit' | 'pins'>(() => {
  if (searching.value) return 'search'
  if (!selection.files.value.length) return 'pins'
  return fits.value.length ? 'fits' : 'unfit'
})
// Before anything is pinned the window offers the first things of the Catalog that can start.
const suggested = computed(() => (pinned.value.length ? [] : catalog.items.value.filter((item) => item.launch).slice(0, 5)))
const listed = computed(() => (mode.value === 'search' ? searchItems(catalog.items.value, text.value, pins.pins.value) : mode.value === 'fits' ? fits.value : pinned.value.length ? pinned.value : suggested.value))
const offer = computed(() => (searching.value && mayImport.value ? importFor(text.value) : null))
const line = computed(() => {
  if (mode.value === 'search') return `Results for "${text.value.trim()}"`
  if (mode.value === 'pins') return suggested.value.length ? '' : 'Select files for suggestions'
  if (mode.value === 'fits') return fitLine(chosen.value)
  return fitsLoading.value ? '' : 'No known matches for these files'
})
const empty = computed(() => {
  if (mode.value === 'search') return allKnown.value ? 'No catalog matches' : 'No known matches'
  if (!pins.pins.value.length) return 'No pinned items'
  return allKnown.value ? 'No pins in this group' : 'Pinned items unknown'
})
const missing = computed(() => missingLine(catalog.parts.value))

// On the Desk the window shows the rows that fit and says so; its full screen pages lists above ten rows.
const page = ref(1)
const pageSize = ref(10)
watch([text, mode, group], () => (page.value = 1))
const paged = computed(() => win.focused.value && listed.value.length > 10)
const fitted = ref<number | null>(null)
const rows = computed(() => {
  if (paged.value) return listed.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value)
  return win.focused.value ? listed.value : listed.value.slice(0, fitted.value ?? listed.value.length)
})
const cut = computed(() => !win.focused.value && fitted.value !== null && fitted.value < listed.value.length)

const root = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const ROOMY = 420
/** The rows a window shows that nobody sized, and the height of the line that then says how many there are. */
const OWN_ROWS = 8
const MORE = 20
const roomy = ref(true)
/** The line over the list leaves when even one row has no room beside it. */
const tight = ref(false)
let measuring = 0
// The list may take the room the window leaves between the parts above it and the parts below.
async function measure() {
  const area = root.value?.parentElement
  if (!area) return
  roomy.value = area.clientWidth >= ROOMY
  if (win.focused.value) return
  const run = ++measuring
  fitted.value = null
  tight.value = false
  for (;;) {
    await nextTick()
    const box = list.value
    if (run !== measuring || !root.value || !box) return
    const outer = root.value.getBoundingClientRect()
    const inner = box.getBoundingClientRect()
    const room = area.clientHeight - (inner.top - outer.top) - (outer.bottom - inner.bottom)
    const bottoms = [...box.querySelectorAll<HTMLElement>('[data-start-row]')].map((row) => row.getBoundingClientRect().bottom - inner.top)
    if (!tight.value) {
      const all = [...box.children].reduce((sum, part) => sum + (part as HTMLElement).offsetHeight, 0)
      const own = area.clientHeight - room + (bottoms.length > OWN_ROWS ? bottoms[OWN_ROWS - 1]! + MORE : all)
      win.natural.value = Number.isFinite(own) ? Math.ceil(own) : null
    }
    const fit = rowsThatFit(room, bottoms)
    fitted.value = fit.rows
    if (!fit.scroll || tight.value || !line.value) return
    tight.value = true
    fitted.value = null
  }
}
let observer: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && root.value?.parentElement) {
    observer = new ResizeObserver(() => void measure())
    observer.observe(root.value.parentElement)
  }
  void measure()
})
watch([listed, () => win.focused.value, missing, line, offer, readOnly], () => void measure())

// "3 of 8 rows" beside the title; a phone or a narrow window says it under the list instead.
const wide = useMediaQuery('(min-width: 640px)')
const aside = computed(() => cut.value && roomy.value && wide.value)
const rowsLine = computed(() => `${formatCount(rows.value.length)} of ${formatCount(listed.value.length)}`)
watch([aside, rowsLine], () => (win.subtitle.value = aside.value ? rowsLine.value : null), { immediate: true })

const details = ref<CatalogItem | null>(null)
const detailsOpen = ref(false)
function openDetails(item: CatalogItem) {
  details.value = item
  detailsOpen.value = true
}

const actionWord = (item: CatalogItem) => (item.kind === 'notebook' || item.kind === 'applet' ? 'Open' : 'Run')
const routeOf = (item: CatalogItem): RouteLocationRaw | null => (item.launch && 'to' in item.launch ? item.launch.to : null)
const hrefOf = (item: CatalogItem) => (item.launch && 'href' in item.launch ? item.launch.href : null)
function targetOf(item: CatalogItem): LaunchTarget | null {
  const to = routeOf(item)
  if (!to || typeof to !== 'object' || !('name' in to)) return null
  const params = (to.params ?? {}) as Record<string, string>
  if (to.name === 'workflow-launch' && params.workflowId) return { workflowId: params.workflowId }
  if (to.name === 'automation-launch' && params.automationId) return { automationId: params.automationId }
  return null
}
// A Run that opens a launch page takes the selected files along; the Desk's selection goes with them.
const handsFiles = (item: CatalogItem) => selection.files.value.length > 0 && targetOf(item) !== null
const busy = ref('')
async function run(item: CatalogItem) {
  const target = targetOf(item)
  const to = routeOf(item)
  if (!target || !to || busy.value) return
  busy.value = item.key
  try {
    if (!(await handing.hand(target, selection.files.value, displayName))) return
    if (!(await router.push(to))) selection.clear()
  } finally {
    busy.value = ''
  }
}

function moreOf(item: CatalogItem): Array<{ label: string; to: RouteLocationRaw }> {
  if (item.kind === 'workflow' && item.workflow) return [{ label: 'Open the workflow', to: { name: 'workflow-detail', params: { workflowId: item.workflow.workflow_id } } }]
  if (item.kind === 'applet') return [{ label: 'Open the workspace', to: { name: 'applet', params: { appletId: item.applet.applet_id }, query: { node: item.applet.host_node } } }]
  return []
}

const importTo = (source: string): RouteLocationRaw => ({ name: 'workflow-import', ...(source ? { query: { source } } : {}) })
watch(mayImport, (may) => {
  win.menu.value = [
    ...(may ? [{ label: 'Import a workflow', icon: Upload, run: () => void router.push(importTo('')) }] : []),
    { label: 'Refresh', icon: RefreshCw, run: () => catalog.reload() },
  ]
}, { immediate: true })

const stopWake = onWake(() => void pins.refresh())
onBeforeUnmount(() => {
  stopWake()
  observer?.disconnect()
  win.subtitle.value = null
})
</script>

<template>
  <div ref="root" class="flex min-h-full min-w-0 flex-col" data-start>
    <p v-if="!group" class="px-4 py-4 text-sm text-muted-foreground">Choose a group above</p>
    <template v-else>
      <div class="px-3 pt-3" :class="line && !tight ? '' : 'pb-1.5'">
        <Input v-model="text" type="search" class="h-9" placeholder="Search catalog" aria-label="Find something to start" data-start-find />
      </div>
      <p v-if="readOnly" class="px-4 pt-2 text-xs text-muted-foreground" data-start-readonly>You have read-only access in {{ groupName }}, so you cannot start runs.</p>
      <Notice v-if="missing" tone="warning" class="mx-3 mt-2 flex flex-wrap items-center gap-2" data-start-missing>
        <span class="flex-1">{{ missing }}</span>
        <Button variant="outline" size="sm" @click="catalog.reload()">Try again</Button>
      </Notice>
      <p v-if="line && !tight" class="px-4 pb-1.5 pt-3 text-xs text-muted-foreground" data-start-line>{{ line }}</p>

      <div ref="list" class="min-w-0 flex-1">
        <RouterLink v-if="offer" :to="importTo(offer.source)" class="flex items-center gap-3 border-b border-border-subtle px-4 py-2 hover:bg-muted/50" data-start-import>
          <KindTile :icon="Upload" tone="indigo" label="Import" />
          <span class="min-w-0">
            <span class="block text-sm font-medium text-foreground">{{ offer.label }}</span>
            <span class="block text-xs text-muted-foreground">Opens the import page</span>
          </span>
        </RouterLink>
        <div v-if="!listed.length && (loading || (mode === 'unfit' && fitsLoading))" class="px-4 py-3"><Spinner label="Reading the Catalog" show-label /></div>
        <EmptyHint v-else-if="!listed.length && !offer" :icon="mode === 'search' ? SearchX : Pin" :title="empty" data-start-empty>
          <Button v-if="mode !== 'search'" variant="outline" size="sm" as-child><RouterLink :to="{ name: 'workbench', query: { tab: 'catalog' } }"><Library class="size-3.5" /> Catalog</RouterLink></Button>
        </EmptyHint>
        <ul v-else-if="listed.length">
          <li v-for="item in rows" :key="item.key" class="flex min-h-12 items-center gap-3 border-b border-border-subtle px-4 py-2 last:border-0" :data-start-row="item.name" :data-kind="item.kind">
            <KindTile :icon="LOOK[item.kind].icon" :tone="LOOK[item.kind].tone" :label="kindWord(item)" />
            <span class="min-w-0 flex-1">
              <button type="button" class="block max-w-full text-left text-sm font-medium text-foreground [overflow-wrap:anywhere] hover:underline" data-start-name @click="openDetails(item)">{{ item.name }}</button>
              <span v-if="item.from !== catalog.groupName.value" class="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ item.from }}</span>
            </span>
            <span class="inline-flex shrink-0 items-center gap-1.5">
              <template v-if="item.launch">
                <Button v-if="hrefOf(item)" variant="outline" size="sm" as-child>
                  <a :href="hrefOf(item)!" target="_blank" rel="noopener" :aria-label="`Open ${item.name} in a new tab`" data-start-act>Open</a>
                </Button>
                <Button v-else-if="handsFiles(item)" variant="outline" size="sm" :disabled="Boolean(busy)" :aria-label="`Run ${item.name} with the selected files`" data-start-act @click="run(item)">
                  <Spinner v-if="busy === item.key" label="Reading the selected files" class="text-current" />
                  Run
                </Button>
                <Button v-else variant="outline" size="sm" as-child>
                  <RouterLink :to="routeOf(item)!" :aria-label="`${actionWord(item)} ${item.name}`" data-start-act>{{ actionWord(item) }}</RouterLink>
                </Button>
              </template>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="outline" size="icon" class="h-8 w-8" :title="`More for ${item.name}`" :aria-label="`More for ${item.name}`" data-start-menu><Ellipsis class="size-3.5" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem class="cursor-pointer" @select="openDetails(item)"><Info class="h-3.5 w-3.5" /> Details</DropdownMenuItem>
                  <DropdownMenuItem v-if="pins.ready.value" class="cursor-pointer" data-start-pin @select="pins.toggle(item.key)"><Pin class="h-3.5 w-3.5" /> {{ pins.isPinned(item.key) ? 'Unpin' : 'Pin' }}</DropdownMenuItem>
                  <DropdownMenuItem v-for="entry in moreOf(item)" :key="entry.label" as-child>
                    <RouterLink :to="entry.to">{{ entry.label }}</RouterLink>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          </li>
        </ul>
      </div>

      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="listed.length" />
      <div v-if="listed.length || mode === 'search'" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle px-4 py-2 text-xs" data-start-foot>
        <span v-if="cut && !aside" class="text-muted-foreground" data-start-rows>{{ rowsLine }}</span>
        <RouterLink v-if="listed.length || mode === 'search'" :to="{ name: 'workbench', query: { tab: 'catalog' } }" class="text-primary hover:underline" data-start-catalog>All items</RouterLink>
      </div>
    </template>
  </div>

  <CatalogDetails v-model:open="detailsOpen" :item="details" />
</template>
