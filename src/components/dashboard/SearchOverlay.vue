<script lang="ts">
/**
 * Below the lg breakpoint the inline input is squeezed between the realm
 * switcher and the top-bar icons, so those widths use the compact trigger and
 * the full-width search panel instead.
 */
export const TOP_BAR_SEARCH_COLLAPSE_PX = 1024
</script>

<script setup lang="ts">
import GroupMark from '@/components/groups/GroupMark.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Button from '@/components/ui/Button.vue'
import Popover from '@/components/ui/Popover.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import CoverageIcon from '@/components/search/CoverageIcon.vue'
import { useAruna } from '@/composables/useAruna'
import { useDatabases } from '@/composables/useDatabases'
import { useRealm } from '@/composables/useRealm'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useSearchSettings } from '@/composables/useSearchSettings'
import { OBJECT_SEARCH_MODE_LABELS, useUnifiedSearch } from '@/composables/useUnifiedSearch'
import { isLeafFile } from '@/lib/dataEntities'
import { targetKey, type DatabaseRow } from '@/lib/databases'
import type { MetadataSearchHit } from '@/lib/api'
import { errorMessage, spaced, truncateMiddle } from '@/lib/utils'
import { ArrowRight, Database, File, FileJson2, Package, Search, Settings2, UserRound, Users, X } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { type Component, computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

type QuickSection = 'datasets' | 'files' | 'buckets' | 'objects' | 'databases' | 'groups' | 'people'

interface QuickItem {
  key: string
  section: QuickSection
  title: string
  subtitle?: string
  routeName: string
  routeParams: Record<string, string>
  routeQuery?: Record<string, string>
  /** A database opens where it is held, which is resolved on open. */
  database?: DatabaseRow
}

// Declaration order is the order the summary line lists the kinds in.
const QUICK_KIND_LABELS: Record<QuickSection, string> = {
  datasets: 'Dataset',
  files: 'File',
  buckets: 'Bucket',
  objects: 'Object',
  databases: 'Database',
  groups: 'Group',
  people: 'User',
}

const KIND_LOOKS: Record<QuickSection, { icon: Component }> = {
  datasets: { icon: FileJson2 },
  files: { icon: File },
  buckets: { icon: Package },
  objects: { icon: File },
  databases: { icon: Database },
  groups: { icon: Users },
  people: { icon: UserRound },
}

const PANEL_HISTORY_KEY = '__arunaGlobalSearchPanel'
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const q = ref('')
const showResults = ref(false)
const panelOpen = ref(false)
const activeIndex = ref(-1)
const triggerEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const wrapperEl = ref<HTMLElement | null>(null)
const isNarrowSearch = useMediaQuery(`(max-width: ${TOP_BAR_SEARCH_COLLAPSE_PX - 0.02}px)`)
const { realm } = useRealm()
const { authToken, myGroups, discoverableGroups } = useAruna()
// A group by its name where this person knows it; its id stays the fallback.
function groupLabel(id: string, name?: string | null): string {
  return name || [...myGroups.value, ...discoverableGroups.value].find((group) => group.id === id)?.name || truncateMiddle(id)
}
const { displayName: nodeDisplayName, isLocalNode } = useRealmNodes()
const router = useRouter()
const route = useRoute()
const { objectSearchMode } = useSearchSettings()
const databases = useDatabases()
const objectModeOptions = Object.entries(OBJECT_SEARCH_MODE_LABELS).map(([value, label]) => ({ value, label }))

// Quick search is server-backed only: the catalog is paged, so a client-side
// filter over it would silently answer from the first pages.
const {
  documents: quickDocuments,
  buckets: quickBuckets,
  groups: quickGroups,
  users: quickUsers,
  objects: quickObjects,
  objectError: quickObjectError,
  objectSearched: quickObjectSearched,
  pending: quickPending,
  searched: quickSearched,
  error: quickError,
  complete: quickComplete,
  retry: retrySearch,
  cancel: cancelSearch,
} = useUnifiedSearch(q, { limit: 5, includeObjects: true, objectMode: objectSearchMode, active: showResults })

function objectParentPrefix(key: string): string | undefined {
  const separator = key.lastIndexOf('/')
  return separator > 0 ? key.slice(0, separator) : undefined
}

// Hits of other documents with the same title are told apart by their path, else by their id.
function documentQualifier(hit: MetadataSearchHit): string | null {
  const title = hit.title || hit.document_path
  const twins = quickDocuments.value.filter((other) => other.document_id !== hit.document_id && (other.title || other.document_path) === title)
  if (!twins.length) return null
  return twins.some((other) => other.document_path === hit.document_path) ? `ID: ${truncateMiddle(hit.document_id)}` : `Path: ${hit.document_path}`
}

// The text around a match is worth a line only where the title does not show the match itself.
function matchContext(hit: MetadataSearchHit): string | null {
  const words = q.value.trim().toLowerCase().split(/\s+/)
  const title = (hit.title || hit.document_path).toLowerCase()
  return words.every((word) => title.includes(word)) ? null : (hit.snippet ?? null)
}

// Each entry once: two nodes or two pages may name the same subject, bucket or object.
const items = computed<QuickItem[]>(() => uniqueByKey([
  // One hit is one matched RDF subject, so a crate's root and its file entities
  // arrive as separate hits of the same document and are keyed by subject.
  ...quickDocuments.value.map((hit): QuickItem => ({
    key: `d:${hit.graph_iri}:${hit.subject_iri}`,
    section: isLeafFile(hit.subject_types ?? []) ? 'files' : 'datasets',
    title: hit.title || hit.document_path,
    subtitle: spaced([`Group: ${groupLabel(hit.group_id)}`, documentQualifier(hit), matchContext(hit)]),
    routeName: 'dataset',
    routeParams: { id: hit.document_id },
  })),
  ...quickBuckets.value.map((hit): QuickItem => ({
    key: `b:${hit.node_id}:${hit.bucket}`,
    section: 'buckets',
    title: hit.bucket,
    subtitle: spaced([`Node: ${nodeDisplayName(hit.node_id)}`, `Group: ${groupLabel(hit.group_id, hit.group_name)}`]),
    routeName: 'bucket',
    routeParams: { bucketId: hit.bucket },
    routeQuery: { group: hit.group_id, ...(!isLocalNode(hit.node_id) ? { node: hit.node_id } : {}) },
  })),
  ...quickObjects.value.map((hit): QuickItem => ({
    key: `o:${hit.issuer_node_id}:${hit.bucket}:${hit.key}`,
    section: 'objects',
    title: hit.key,
    subtitle: spaced([OBJECT_SEARCH_MODE_LABELS[hit.mode], `Node: ${nodeDisplayName(hit.issuer_node_id)}`, `Group: ${groupLabel(hit.group_id)}`, `Bucket: ${hit.bucket}`]),
    routeName: 'bucket',
    routeParams: { bucketId: hit.bucket },
    routeQuery: {
      group: hit.group_id,
      ...(!isLocalNode(hit.issuer_node_id) ? { node: hit.issuer_node_id } : {}),
      ...(objectParentPrefix(hit.key) ? { prefix: objectParentPrefix(hit.key) as string } : {}),
    },
  })),
  // The databases the user may use, by their title and the bucket name.
  ...databases.search(q.value).map((row): QuickItem => ({
    key: `db:${targetKey(row.target)}`,
    section: 'databases',
    title: row.title || row.bucket,
    subtitle: `Bucket: ${row.bucket}`,
    routeName: 'bucket',
    routeParams: { bucketId: row.bucket },
    routeQuery: { group: row.ownerGroup },
    database: row,
  })),
  ...quickGroups.value.map((group): QuickItem => ({
    key: `g:${group.group_id}`,
    section: 'groups',
    title: group.display_name,
    routeName: 'group',
    routeParams: { id: group.group_id },
  })),
  ...quickUsers.value.map((user): QuickItem => ({
    key: `u:${user.user_id}`,
    section: 'people',
    title: user.name,
    routeName: 'user',
    routeParams: { id: user.user_id },
  })),
]))

function uniqueByKey(list: QuickItem[]): QuickItem[] {
  const seen = new Set<string>()
  // By kind, each kind in the order it was found, as every kind has one heading.
  const kinds = Object.keys(QUICK_KIND_LABELS)
  return list.filter((item) => !seen.has(item.key) && Boolean(seen.add(item.key))).sort((a, b) => kinds.indexOf(a.section) - kinds.indexOf(b.section))
}

// The previous matches stay listed while a new request runs, so they are dimmed
// rather than read as the answer to what was just typed.
const quickStale = computed(() => quickPending.value && items.value.length > 0)
// One icon carries the whole answer; the numbers live on the search page.
// The databases are matched from the list read for the session, so it counts towards coverage.
const databasesSearched = computed(() => Boolean(authToken.value) && q.value.trim().length >= 2)
const databasesCovered = computed(
  () => !databasesSearched.value || (databases.state.value === 'ready' && databases.complete.value),
)
const datasetsShown = computed(() => items.value.some((item) => item.section === 'datasets'))
const coverageComplete = computed(() => quickComplete.value && databasesCovered.value)
const quickCoverageShown = computed(() =>
  quickSearched.value || quickObjectSearched.value || Boolean(quickError.value) || !databasesCovered.value,
)

function retryAll() {
  if (!databasesCovered.value) void databases.reload()
  if (!quickComplete.value) retrySearch()
}
const quickObjectErrorDetail = computed(() => {
  if (!quickObjectError.value) return ''
  const strict = objectSearchMode.value === 'distributed_strict'
    ? ' Strict mode did not fall back to best-effort.'
    : ''
  return `${OBJECT_SEARCH_MODE_LABELS[objectSearchMode.value]} unavailable.${strict} ${quickObjectError.value}`.trim()
})
// One line for the whole answer, so the flat list needs no section headers. It
// counts the listed items, so a file hit is never counted as a dataset.
const quickSummary = computed(() => {
  const counts = new Map<QuickSection, number>()
  for (const item of items.value) counts.set(item.section, (counts.get(item.section) ?? 0) + 1)
  return (Object.keys(QUICK_KIND_LABELS) as QuickSection[])
    .map((section) => [section, counts.get(section) ?? 0] as const)
    .filter(([, count]) => count > 0)
    .map(([section, count]) => `${count} ${QUICK_KIND_LABELS[section].toLowerCase()}${count === 1 ? '' : 's'}`)
    .join(', ')
})
const activeKey = computed(() => items.value[activeIndex.value]?.key ?? null)

watch(items, () => (activeIndex.value = -1))
watch(q, (value) => {
  activeIndex.value = -1
  databaseProblem.value = null
  opening++
  // The list of databases is read once, when the first search needs it.
  if (value.trim().length >= 2) databases.ensure()
})
// Closed results stop the search and its paging; a search cut short runs again when they reopen.
watch(showResults, (shown) => {
  if (!shown) cancelSearch()
  else if (q.value.trim().length >= 2 && !quickSearched.value && !quickPending.value) retrySearch()
})
watch(() => route.fullPath, () => (showResults.value = false))
watch(isNarrowSearch, (narrow) => {
  if (!narrow && panelOpen.value) requestPanelClose(false)
})

let ownsHistoryEntry = false
let restoreTriggerAfterClose = true
let afterClose: (() => void) | null = null

function finishPanelClose() {
  panelOpen.value = false
  showResults.value = false
  const shouldRestoreTrigger = restoreTriggerAfterClose
  const callback = afterClose
  restoreTriggerAfterClose = true
  afterClose = null
  void nextTick(() => {
    if (shouldRestoreTrigger) triggerEl.value?.focus()
    callback?.()
  })
}

function onPopState() {
  if (!panelOpen.value) return
  ownsHistoryEntry = false
  finishPanelClose()
}

async function openPanel(event: MouseEvent | null) {
  triggerEl.value = (event?.currentTarget ?? document.activeElement) as HTMLElement | null
  if (panelOpen.value) return
  const state = window.history.state
  window.history.pushState(
    { ...(state && typeof state === 'object' ? state : {}), [PANEL_HISTORY_KEY]: true },
    '',
  )
  ownsHistoryEntry = true
  panelOpen.value = true
  showResults.value = true
  await nextTick()
  inputEl.value?.focus()
}

function requestPanelClose(restoreTrigger = true, callback: (() => void) | null = null) {
  if (!panelOpen.value) {
    callback?.()
    return
  }
  restoreTriggerAfterClose = restoreTrigger
  afterClose = callback
  if (ownsHistoryEntry) {
    ownsHistoryEntry = false
    window.history.back()
  } else {
    finishPanelClose()
  }
}

function navigateAfterPanel(callback: () => void) {
  if (panelOpen.value) requestPanelClose(false, callback)
  else callback()
}

// Why a chosen database cannot open from here; a later choice drops an earlier answer.
const databaseProblem = ref<string | null>(null)
let opening = 0

async function openItem(chosen: QuickItem) {
  const run = ++opening
  let item = chosen
  databaseProblem.value = null
  if (chosen.database) {
    try {
      const place = await databases.locate(chosen.database)
      if (run !== opening) return
      const routeQuery: Record<string, string> = { group: chosen.database.ownerGroup }
      if (!isLocalNode(place.nodeId)) routeQuery.node = place.nodeId
      item = { ...chosen, routeParams: { bucketId: place.bucket }, routeQuery }
    } catch (cause) {
      if (run === opening) databaseProblem.value = errorMessage(cause)
      return
    }
  }
  showResults.value = false
  q.value = ''
  navigateAfterPanel(() => void router.push({
    name: item.routeName,
    params: item.routeParams,
    query: item.routeQuery,
  }))
}

function openSearchPage() {
  const term = q.value
  showResults.value = false
  q.value = ''
  navigateAfterPanel(() => void router.push({ name: 'datasets', query: { q: term } }))
}

function onInputKeydown(event: KeyboardEvent) {
  const list = items.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    showResults.value = true
    activeIndex.value = list.length ? (activeIndex.value + 1) % list.length : -1
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = list.length ? (activeIndex.value - 1 + list.length) % list.length : -1
  } else if (event.key === 'Enter') {
    const item = list[activeIndex.value]
    if (item) void openItem(item)
    else if (q.value.trim()) openSearchPage()
  } else if (event.key === 'Escape') {
    showResults.value = false
  }
}

function onPanelKeydown(event: KeyboardEvent) {
  if (!isNarrowSearch.value || !panelOpen.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    requestPanelClose()
    return
  }
  if (event.key !== 'Tab') return

  const focusable = Array.from(panelEl.value?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [])
  if (!focusable.length) {
    event.preventDefault()
    return
  }
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (!panelEl.value?.contains(active)) {
    event.preventDefault()
    const fallback = event.shiftKey ? last : first
    fallback.focus()
  } else if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

// Hide results only when focus leaves the whole search wrapper (input plus the
// result buttons), so keyboard users can Tab into a result.
function onSearchFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  const portaledSelect = (next as Element | null)?.closest?.(
    '[data-radix-popper-content-wrapper], [role="listbox"]',
  )
  if (!next || (!wrapperEl.value?.contains(next) && !portaledSelect)) showResults.value = false
}

// The search shortcut: Command K on a Mac, Ctrl K elsewhere, named as such beside the field.
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const shortcut = mac ? '⌘K' : 'Ctrl K'
function onShortcut(event: KeyboardEvent) {
  if (event.key.toLowerCase() !== 'k' || !(mac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return
  event.preventDefault()
  if (isNarrowSearch.value && !panelOpen.value) void openPanel(null)
  else inputEl.value?.focus()
}

onMounted(() => {
  window.addEventListener('popstate', onPopState)
  window.addEventListener('keydown', onShortcut)
})
onBeforeUnmount(() => {
  window.removeEventListener('popstate', onPopState)
  window.removeEventListener('keydown', onShortcut)
  // Unmounting while open (a route change closes the layout) would otherwise
  // strand the pushed entry and make the next Back a no-op.
  if (ownsHistoryEntry) {
    ownsHistoryEntry = false
    window.history.back()
  }
})

// A generated identifier inside a title keeps its two ends; the words of a title stay whole.
const shortIdentifiers = (title: string) => title.replace(/[a-z0-9]{25,}/gi, (word) => (/\d/.test(word) ? truncateMiddle(word) : word))
</script>

<template>
  <Button
    v-if="isNarrowSearch"
    v-show="!panelOpen"
    data-tour="top-search"
    variant="outline"
    size="icon"
    class="ml-auto h-9 w-9 shrink-0"
    aria-label="Open global search"
    aria-haspopup="dialog"
    :aria-expanded="panelOpen"
    title="Search"
    @click="openPanel"
  >
    <Search class="h-4 w-4" aria-hidden="true" />
  </Button>

  <Teleport to="body" :disabled="!isNarrowSearch">
    <div
      v-if="!isNarrowSearch || panelOpen"
      :class="
        isNarrowSearch
          ? 'fixed inset-0 z-50 bg-background/80 backdrop-blur-sm'
          : 'relative mx-auto min-w-0 max-w-[720px] flex-1'
      "
      @click.self="requestPanelClose()"
    >
      <div
        ref="panelEl"
        :role="isNarrowSearch ? 'dialog' : undefined"
        :aria-modal="isNarrowSearch ? 'true' : undefined"
        :data-state="isNarrowSearch ? 'open' : undefined"
        :aria-label="isNarrowSearch ? 'Global search' : undefined"
        :class="
          isNarrowSearch
            ? 'w-full border-b border-border/80 bg-background/95 shadow-xl backdrop-blur-xl'
            : 'contents'
        "
        @keydown="onPanelKeydown"
      >
        <div
          ref="wrapperEl"
          data-tour="top-search"
          class="relative"
          :class="isNarrowSearch ? 'mx-auto w-full max-w-[1400px] p-3' : ''"
          @focusout="onSearchFocusOut"
        >
          <div class="flex items-center gap-2">
            <div class="relative min-w-0 flex-1">
              <Search
                class="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                ref="inputEl"
                v-model="q"
                aria-label="Search this realm, datasets and groups"
                role="combobox"
                aria-controls="quick-search-results"
                :aria-expanded="showResults && Boolean(items.length || q)"
                :aria-busy="quickPending"
                :aria-activedescendant="activeKey ? 'qs-' + activeKey : undefined"
                class="h-9 w-full rounded-md border border-input bg-field pl-8 pr-8 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:pr-24"
                placeholder="Search data, datasets, groups"
                :title="`Search ${realm.shortName}, data, datasets and runs`"
                @focus="showResults = true"
                @keydown="onInputKeydown"
              />
              <Spinner
                v-if="quickPending"
                label="Searching…"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-primary sm:right-[4.5rem]"
              />
              <kbd
                aria-hidden="true"
                class="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 items-center gap-1 rounded border border-border bg-muted/70 px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline-flex"
              >
                {{ shortcut }}
              </kbd>
            </div>
            <Popover v-if="authToken" align="end">
              <Button
                variant="secondary"
                size="icon"
                class="h-9 w-9 shrink-0 bg-control shadow-[var(--control-shadow)]"
                aria-label="Search settings"
                title="Search settings"
              >
                <Settings2 class="h-4 w-4" aria-hidden="true" />
              </Button>
              <template #content>
                <p class="mb-2 text-xs font-medium text-foreground">File search scope</p>
                <Select
                  v-model="objectSearchMode"
                  :options="objectModeOptions"
                  aria-label="Where files are searched"
                  class="h-8 text-xs"
                />
                <p class="mt-2 text-xs text-muted-foreground">
                  Applies here and on the search page.
                </p>
              </template>
            </Popover>
            <Button
              v-if="isNarrowSearch"
              variant="ghost"
              size="icon"
              class="h-9 w-9 shrink-0"
              aria-label="Close global search"
              @click="requestPanelClose()"
            >
              <X class="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div
            v-if="showResults && (items.length || q)"
            :class="[
              'left-0 right-0 z-40 rounded-xl border border-border bg-popover shadow-xl',
              isNarrowSearch
                ? 'mt-3 max-h-[calc(100dvh-4.75rem)] overflow-y-auto'
                : 'absolute top-11 max-h-[min(82dvh,46rem)] overflow-y-auto',
            ]"
          >
            <p
              v-if="quickSummary"
              class="sr-only"
              role="status"
            >
              {{ quickSummary }}
            </p>
            <!-- Datasets come first; their heading leads to all of them, so it stands above the list of results. -->
            <div v-if="datasetsShown" class="flex items-center justify-between gap-3 px-3 pb-1 pt-3">
              <p class="type-label">{{ QUICK_KIND_LABELS.datasets }}s</p>
              <button type="button" aria-label="All dataset results" class="rounded-sm text-xs font-medium leading-4 text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" @mousedown.prevent @click="openSearchPage">View all</button>
            </div>
            <div
              id="quick-search-results"
              role="listbox"
              :aria-busy="quickPending"
              class="transition-opacity"
              :class="quickStale ? 'opacity-40' : ''"
            >
              <template v-for="(item, index) in items" :key="item.key">
              <!-- The kind stands above its first result, so the icons need no legend. -->
              <p v-if="item.section !== 'datasets' && item.section !== items[index - 1]?.section" role="presentation" class="px-3 pb-1 pt-3 type-label">{{ QUICK_KIND_LABELS[item.section] }}s</p>
              <button
                :id="'qs-' + item.key"
                role="option"
                :aria-selected="activeKey === item.key"
                :class="[
                  'flex w-full items-center gap-3 border-b border-border/70 px-3 py-2.5 text-left text-sm last:border-0 hover:bg-muted',
                  activeKey === item.key ? 'bg-muted' : '',
                ]"
                @mousedown.prevent
                @click="openItem(item)"
              >
                <GroupMark v-if="item.section === 'groups'" :id="item.routeParams.id ?? item.key" :name="item.title" size="sm" />
                <IconTile v-else :icon="KIND_LOOKS[item.section].icon" size="sm" />
                <div class="flex-1 overflow-hidden">
                  <div class="flex min-w-0 items-center gap-2">
                    <div class="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">
                      {{ shortIdentifiers(item.title) }}
                    </div>
                    <span class="sr-only">{{ QUICK_KIND_LABELS[item.section] }}</span>
                  </div>
                  <div v-if="item.subtitle" class="flex flex-wrap gap-x-4 text-xs leading-[18px] text-muted-foreground">
                    <span v-for="part in item.subtitle.split('\u2003')" :key="part" class="max-w-full [overflow-wrap:anywhere]">{{ part }}</span>
                  </div>
                </div>
              </button>
              </template>
            </div>
            <div v-if="quickPending && !items.length" class="px-3 py-2.5 text-xs text-muted-foreground">
              Searching…
            </div>
            <div v-else-if="q && !items.length" class="px-3 py-2.5 text-sm text-muted-foreground">No matches here.</div>
            <!-- Without a dataset among the results the way to the full search stands here. -->
            <div v-if="q" class="border-t border-border bg-muted/30 empty:hidden">
              <div
                v-if="!datasetsShown || (quickCoverageShown && !coverageComplete)"
                class="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-primary hover:bg-muted"
              >
                <button
                  v-if="!datasetsShown"
                  class="min-w-0 flex-1 truncate text-left"
                  @mousedown.prevent
                  @click="openSearchPage"
                >
                  All dataset results <ArrowRight class="inline h-3 w-3 align-[-1px]" aria-hidden="true" />
                </button>
                <div
                  v-if="quickCoverageShown && !coverageComplete"
                  role="status"
                  class="ml-auto flex shrink-0 items-center gap-1"
                >
                  <CoverageIcon compact :complete="coverageComplete" @mousedown.prevent @click="openSearchPage" />
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-8 shrink-0 px-2 text-xs"
                    :disabled="quickPending"
                    @mousedown.prevent
                    @click="retryAll"
                  >
                    Retry
                  </Button>
                </div>
              </div>
              <p v-if="databaseProblem" role="status" class="border-t border-border/70 px-3 py-1.5 text-xs text-muted-foreground">
                {{ databaseProblem }}
              </p>
              <p
                v-if="quickObjectError"
                role="status"
                :title="quickObjectErrorDetail"
                class="truncate border-t border-border/70 px-3 py-1.5 text-xs text-muted-foreground"
              >
                {{ quickObjectErrorDetail }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
