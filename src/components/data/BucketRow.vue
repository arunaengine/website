<script setup lang="ts">
import BucketJobLabel from '@/components/storage/BucketJobLabel.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Popover from '@/components/ui/Popover.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { formatCount } from '@/lib/formatCount'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { BucketJob } from '@/lib/api'
import type { UsageParts } from '@/composables/useBucketUsage'
import { Database, Files, FolderSync, Globe, Package, Pin, Server, Table2, TriangleAlert } from '@lucide/vue'
import { computed, onMounted, ref, watch, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import { splitName } from '@/lib/objectListing'

/** What the columns show: the size against the largest bucket, and whether its node still counts. */
export interface BucketColumns {
  share: number
  reading: boolean
}

// One shared row for every bucket list (the Data view, the bucket search, the databases): the kind
// icon, the name, a description line and the files and size. Where the bucket lives and its syncs
// are small icons at the right: a tooltip on hover and focus, a popover with node links on a click
// or tap. The name button covers the row; the pin stays visible, a long press pins.
const props = withDefaults(
  defineProps<{
    bucket: string
    /** Hosting node; null = the connected node. */
    nodeId?: string | null
    /** Nodes a distributed bucket is stored on; 0 for an ordinary bucket. */
    nodeCount?: number
    /** The nodes of a distributed bucket, named in the chip's popover. */
    nodes?: string[]
    pinned?: boolean
    /** The bucket has sync relationships. */
    synced?: boolean
    /** The nodes it syncs with, named in the sync icon. */
    syncedWith?: string[]
    /** The step running on the bucket, if any. */
    job?: BucketJob | null
    /** Writes to part of the bucket are refused right now. */
    degraded?: boolean
    /** The currently opened bucket. */
    active?: boolean
    /** Keyboard highlight (combobox rows). */
    highlighted?: boolean
    /** Muted second line: a database's description or a hit's group. */
    subtitle?: string | null
    /** Files and size, for example "16 files, 50.2 MB". */
    facts?: string | null
    /** Files and sizes shown with icons on one line; replaces `facts` when set. */
    parts?: UsageParts | null
    /** The bucket is a database; it shows the database icon. */
    database?: boolean
    /** The bucket holds Iceberg tables; it shows the table icon. */
    table?: boolean
    /** How many tables it holds: null when its node did not name them, undefined while it is read. */
    tables?: number | null
    /** Render as a combobox option (role/aria-selected). */
    option?: boolean
    /** Open on mousedown so combobox rows beat the input blur. */
    openOnMousedown?: boolean
    /** Hide the pin toggle (picker dialogs). */
    pinnable?: boolean
    /** The node named on the facts line; its title names kind and id. */
    place?: string | null
    placeTitle?: string | null
    placeNode?: string | null
    /** Desktop: the linked folder's name; null for a bucket without a link. */
    linkedTo?: string | null
    /** A public role lets everyone read the whole bucket. */
    isPublic?: boolean
    /** A row of the full-width list: node, files and size in the columns of the list's grid. */
    columns?: BucketColumns | null
    /** The size against the largest bucket, as a bar under the facts of a narrow list. */
    share?: number
    /** A row of the page's own list on a narrow screen: the tile and insets of every page list. */
    listed?: boolean
    /** A row beside an open bucket: two lines, with the node in the title only. */
    dense?: boolean
  }>(),
  {
    nodeId: null,
    nodeCount: 0,
    nodes: () => [],
    pinned: false,
    synced: false,
    syncedWith: () => [],
    job: null,
    degraded: false,
    active: false,
    highlighted: false,
    subtitle: null,
    facts: null,
    parts: null,
    database: false,
    table: false,
    tables: undefined,
    option: false,
    openOnMousedown: false,
    pinnable: true,
    place: null,
    placeTitle: null,
    placeNode: null,
    isPublic: false,
    columns: null,
    share: 0,
    listed: false,
    dense: false,
  },
)

const emit = defineEmits<{ (e: 'open'): void; (e: 'toggle-pin'): void }>()

const realmNodes = useRealmNodes()

// A page list wraps a long name. Elsewhere the cut falls in the middle, as buckets of one group start
// alike, and the end stays from the start of a word that begins in the last twelve characters.
const nameParts = computed(() => {
  if (props.listed) return [props.bucket, '']
  const [head, tail] = splitName(props.bucket, 12, 16)
  const word = tail.search(/[-_.][^-_.]{3,}/) + 1
  return [head + tail.slice(0, word), tail.slice(word)]
})

// "A", "A and B", "A, B and C".
const names = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : (list[0] ?? ''))

interface Mark {
  id: string
  icon: Component
  tooltip: string
  heading: string
  links: string[]
  /** A line for the popover when there is no node to link. */
  note?: string
}
const marks = computed<Mark[]>(() => {
  const list: Mark[] = []
  if (props.isPublic) list.push({ id: 'public', icon: Globe, tooltip: 'Public', heading: 'Public', links: [], note: 'Everyone can read this bucket' })
  if (props.linkedTo) {
    list.push({ id: 'sync', icon: FolderSync, tooltip: 'Synced with this computer', heading: 'Synced with this computer', links: [], note: `Folder ${props.linkedTo}` })
  } else if (props.synced) {
    const partners = props.syncedWith.map((id) => realmNodes.displayName(id))
    const tooltip = partners.length ? `Synced with ${names(partners)}` : 'Synced with another bucket'
    list.push({ id: 'sync', icon: FolderSync, tooltip, heading: 'Synced with', links: props.syncedWith, note: partners.length ? undefined : 'Another bucket on the same node' })
  }
  if (props.nodes.length) {
    list.push({ id: 'spread', icon: Server, tooltip: `Spread over ${names(props.nodes.map((id) => realmNodes.displayName(id)))}`, heading: 'Spread over', links: props.nodes })
  } else if (props.nodeCount) {
    list.push({ id: 'spread', icon: Server, tooltip: `Spread over ${props.nodeCount} nodes`, heading: 'Spread over', links: [], note: `${props.nodeCount} nodes` })
  }
  return list
})
const kindIcon = computed(() => (props.table ? Table2 : props.database ? Database : Package))
const nodeCell = computed(() => {
  const count = props.nodes.length || props.nodeCount
  return count > 1 ? `${count}\u00a0nodes` : placeName.value ?? (props.nodes[0] ? realmNodes.displayName(props.nodes[0]) : '')
})
// The one node of an ordinary bucket stands on a line of its own.
const placeName = computed(() => (props.nodes.length || props.nodeCount ? null : props.place ?? (props.nodeId ? realmNodes.displayName(props.nodeId) : null)))
const tableCount = computed(() => (props.tables == null ? 'Unknown' : `${formatCount(props.tables)}\u00a0${props.tables === 1 ? 'table' : 'tables'}`))
const fileCount = computed(() => (props.parts ? `${props.parts.files}\u00a0${props.parts.files === '1' ? 'file' : 'files'}` : 'Unknown'))
// Tables live in a catalog, so a table bucket's file count says nothing, and its size is not known.
const line = computed(() => (props.table
  ? [props.tables == null ? 'Table bucket' : tableCount.value, props.listed && 'Size not reported']
  : props.parts
    ? [fileCount.value, props.parts.stored, props.parts.referenced && `${props.parts.referenced} referenced`]
    : []).filter(Boolean))
const linkName = (id: string) => (id === (props.placeNode ?? props.nodeId) && props.place ? props.place : realmNodes.displayName(id))

// The open bucket's row scrolls into view when it is opened or listed.
const rowEl = ref<HTMLElement | null>(null)
const reveal = () => props.active && rowEl.value?.scrollIntoView?.({ block: 'nearest' })
onMounted(reveal)
watch(() => props.active, reveal, { flush: 'post' })

// A press held for half a second pins the row, and the click that follows does not open it.
let pressTimer: ReturnType<typeof setTimeout> | undefined
const pressed = ref(false)
function onPointerdown(event: PointerEvent) {
  if (!props.pinnable || event.pointerType === 'mouse') return
  pressed.value = false
  pressTimer = setTimeout(() => {
    pressed.value = true
    emit('toggle-pin')
  }, 500)
}
function endPress() {
  clearTimeout(pressTimer)
}

function onMousedown(event: MouseEvent) {
  if (!props.openOnMousedown) return
  event.preventDefault()
  emit('open')
}
function onClick() {
  if (pressed.value) return void (pressed.value = false)
  if (!props.openOnMousedown) emit('open')
}
</script>

<template>
  <div
    ref="rowEl"
    class="group relative grid hover:bg-muted/60 has-[:focus-visible]:bg-muted/60"
    :class="[columns ? 'col-span-full grid-cols-subgrid items-center px-5 py-2.5' : listed ? 'grid-cols-[auto_minmax(0,1fr)_auto_auto] items-start gap-x-3 py-3 pl-5 pr-3' : ['mx-1.5 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-start gap-x-2.5 rounded-lg pl-2.5 pr-1.5', dense ? 'py-1.5' : 'py-2.5'], active ? 'bg-chosen ring-1 ring-inset ring-chosen-edge hover:bg-chosen' : '', highlighted && !active ? 'bg-muted/60' : '']"
    @pointerdown="onPointerdown"
    @pointerup="endPress"
    @pointerleave="endPress"
    @pointercancel="endPress"
    @contextmenu="pressed && $event.preventDefault()"
    :title="dense ? placeTitle ?? (placeName ? `Node: ${placeName}` : undefined) : undefined"
  >
    <IconTile v-if="columns || listed" :icon="kindIcon" size="sm" :class="listed ? 'mt-0.5 [grid-row:1/span_2]' : ''" />
    <Table2 v-else-if="table" class="mt-0.5 h-4 w-4 shrink-0 text-tone-neutral" role="img" aria-label="Table bucket" />
    <component :is="database ? Database : Package" v-else class="mt-0.5 h-4 w-4 shrink-0 text-tone-neutral" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 items-center gap-1.5">
        <Tooltip v-if="$slots.tooltip" side="right">
          <button
            type="button"
            :role="option ? 'option' : undefined"
            :aria-selected="option ? highlighted : undefined"
            class="flex min-w-0 text-left leading-5 text-foreground outline-none after:absolute after:inset-0 after:content-['']"
            :class="[columns || listed ? 'text-sm font-medium' : 'text-[13px]', active ? 'font-medium' : '']"
            @mousedown="onMousedown"
            @click="onClick"
          ><span :class="listed ? 'break-words' : 'truncate'">{{ nameParts[0] }}</span><span class="shrink-0 whitespace-nowrap">{{ nameParts[1] }}</span></button>
          <template #content><slot name="tooltip" /></template>
        </Tooltip>
        <button
          v-else
          type="button"
          :role="option ? 'option' : undefined"
          :aria-selected="option ? highlighted : undefined"
          class="flex min-w-0 text-left leading-5 text-foreground outline-none after:absolute after:inset-0 after:content-['']"
          :class="[columns || listed ? 'text-sm font-medium' : 'text-[13px]', active ? 'font-medium' : '']"
          @mousedown="onMousedown"
          @click="onClick"
        ><span :class="listed ? 'break-words' : 'truncate'">{{ nameParts[0] }}</span><span class="shrink-0 whitespace-nowrap">{{ nameParts[1] }}</span></button>
        <span v-if="table && (columns || listed)" class="sr-only">Table bucket</span>
        <BucketJobLabel v-if="job" :job="job" class="relative" />
        <TriangleAlert
          v-if="degraded"
          class="h-3 w-3 shrink-0 text-status-warn"
          aria-label="Degraded: writes to part of this bucket are refused"
        />
      </div>
      <p v-if="subtitle" class="truncate text-xs text-muted-foreground">{{ subtitle }}</p>
      <p v-if="!parts && facts && !columns" class="text-xs tabular-nums text-muted-foreground">{{ facts }}</p>
    </div>
    <div class="relative flex shrink-0 items-center gap-0.5">
      <Popover v-for="mark in marks" :key="mark.id" :tooltip="mark.tooltip" align="end">
        <button
          type="button"
          class="inline-flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted"
          :class="mark.id === 'sync' ? 'text-tone-neutral' : 'text-muted-foreground hover:text-foreground'"
          :aria-label="mark.tooltip"
          @mousedown.prevent
        >
          <component :is="mark.icon" class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <template #content>
          <p class="text-xs font-medium text-foreground">{{ mark.heading }}</p>
          <ul v-if="mark.links.length" class="mt-1 space-y-1 text-sm">
            <li v-for="id in mark.links" :key="id">
              <RouterLink :to="{ name: 'node', params: { nodeId: id } }" class="text-primary hover:underline">{{ linkName(id) }}</RouterLink>
            </li>
          </ul>
          <p v-if="mark.note" class="mt-1 text-sm text-muted-foreground">{{ mark.note }}</p>
        </template>
      </Popover>
    </div>
    <template v-if="columns">
      <span class="truncate text-[13px] text-muted-foreground" :title="placeTitle ?? undefined">{{ nodeCell }}</span>
      <Skeleton v-if="table ? tables === undefined : columns.reading" class="ml-auto h-3.5 w-10" />
      <span v-else class="text-right text-[13px] tabular-nums text-muted-foreground">{{ table ? tableCount : fileCount }}</span>
      <!-- Compares the buckets with each other, so it has no track that would read as a limit. -->
      <span class="pl-8" aria-hidden="true"><span v-if="columns.share > 0 && !table" class="bar-cut block h-1.5 min-w-1.5 bg-mark-royal" :style="{ width: `${columns.share * 100}%` }" /></span>
      <Skeleton v-if="columns.reading && !table" class="ml-auto h-3.5 w-14" />
      <span v-else class="whitespace-nowrap text-right text-[13px] tabular-nums text-muted-foreground">
        {{ table ? 'Not reported' : parts ? parts.stored ?? parts.referenced : 'Unknown' }}
        <span v-if="!table && parts?.referenced" class="block text-xs">{{ parts.stored ? `${parts.referenced} referenced` : 'Referenced' }}</span>
      </span>
    </template>
    <div v-if="$slots.link || $slots.actions || $slots.handle || $slots.menu || pinnable" class="relative flex shrink-0 items-center gap-0.5" :class="columns ? 'justify-end' : listed ? '-my-2.5 gap-0 [&_button]:inline-grid [&_button]:size-10 [&_button]:place-items-center' : ''">
      <slot v-if="!linkedTo" name="link" />
      <slot name="actions" />
      <button
        v-if="pinnable"
        type="button"
        class="rounded p-1 hover:bg-muted"
        :class="pinned ? 'text-primary' : 'text-muted-foreground hover:text-foreground'"
        :title="pinned ? 'Unpin bucket' : 'Pin bucket'"
        :aria-label="pinned ? `Unpin ${bucket}` : `Pin ${bucket}`"
        @mousedown.prevent
        @click="emit('toggle-pin')"
      >
        <Pin class="h-3.5 w-3.5" :fill="pinned ? 'currentColor' : 'none'" />
      </button>
      <slot name="handle" />
      <slot name="menu" />
    </div>
    <!-- Files and size, then the node, both under the name, so nothing runs below the pin. -->
    <div v-if="!columns && (line.length || (placeName && !dense))" class="min-w-0 [grid-column:2] text-xs leading-[18px] tabular-nums text-muted-foreground" :title="placeTitle ?? undefined">
      <p v-if="line.length" class="flex flex-wrap" :class="listed ? 'gap-x-3' : 'gap-x-2'"><span v-for="field in line" :key="String(field)">{{ field }}</span></p>
      <p v-if="placeName && !dense" class="truncate">Node: {{ placeName }}</p>
    </div>
    <span v-if="!columns && share > 0 && !table" class="mt-1.5 max-w-32 [grid-column:2/-1]" aria-hidden="true"><span class="bar-cut block h-1.5 min-w-1.5 bg-mark-royal" :style="{ width: `${share * 100}%` }" /></span>
  </div>
</template>
