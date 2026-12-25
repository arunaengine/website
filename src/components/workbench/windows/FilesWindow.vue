<script setup lang="ts">
// The Files window: My files with its collections, folders that open inside the window, a preview in
// a centered dialog, Upload where the person may write, and the selection that the Start window reads.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, FolderPlus, Folders, Pin, Package, Plus, RefreshCw } from '@lucide/vue'
import PreviewPane from '@/components/preview/PreviewPane.vue'
import Button from '@/components/ui/Button.vue'
import EmptyHint from '@/components/ui/EmptyHint.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAllBuckets } from '@/composables/useAllBuckets'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { s3ErrorMessage, useS3 } from '@/composables/useS3'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { formatCount } from '@/lib/formatCount'
import { onWake } from '@/lib/poll'
import { truncateMiddle } from '@/lib/utils'
import AddDialog from '../files/AddDialog.vue'
import { useBranches, useFolder, useLinkStates } from '../files/reads'
import { folderRows, leafOf, linkRows, noteOf, parentOf, pickOf, selectedRefs, selectionLine, treeEntries, type Branch, type Picked, type Row, type TreeEntry } from '../files/rows'
import UploadDialog, { type UploadTarget } from '../files/UploadDialog.vue'
import { useDeskWindow } from '../frame'
import { naturalHeight } from '../measure'
import { linkId, useMyFiles, type FileLink } from '../myfiles'
import { useDeskSelection } from '../selection'

/** Where the window stands, kept in its settings: a collection, and a folder below a linked one. */
interface Place {
  c?: string
  n?: string
  b?: string
  k?: string
  /** The key of the linked folder the walk started from; Back stops there. */
  r?: string
}

const win = useDeskWindow()
const files = useMyFiles()
const selection = useDeskSelection()
const s3 = useS3()
const { userInfo } = useAruna()
const { displayName } = useRealmNodes()
const { states, reload } = useLinkStates(files.links, win.groupId)

const place = computed<Place>(() => {
  const at = win.spec.value.settings.at
  return typeof at === 'object' && at !== null ? (at as Place) : {}
})
// The linked folder or bucket the open folder lies in; gone once the link is removed.
const root = computed<FileLink | null>(() => {
  const at = place.value
  if (!at.b || !at.n || at.r === undefined) return null
  return files.links.value.find((link) => link.nodeId === at.n && link.bucket === at.b && link.key === at.r) ?? null
})
const inFolder = computed(() => Boolean(root.value && place.value.k !== undefined))
const inside = computed(() => (place.value.c && files.collections.value.includes(place.value.c) ? place.value.c : null))
const folderAt = computed(() => (inFolder.value && root.value ? { nodeId: root.value.nodeId, bucket: root.value.bucket, prefix: place.value.k! } : null))
const folder = useFolder(folderAt, win.groupId)

function go(next: Place) {
  find.value = ''
  marked.value = null
  page.value = 1
  opened.value = new Set()
  win.setSettings({ at: next })
}

// Rows opened in place, by id: a collection shows its links, a bucket or folder what its node lists.
const opened = ref(new Set<string>())
const tree = useBranches(win.groupId)
watch(() => win.groupId.value, () => (opened.value = new Set()))
const placeOfRow = (row: Row) => ({ nodeId: row.refs[0]!.nodeId, bucket: row.refs[0]!.bucket, prefix: row.refs[0]!.key })
// The link the rows of an opened folder lie under: the row's own link, or the one it lies under.
const underOf = (row: Row): FileLink | null => row.link ?? row.under ?? (inFolder.value ? root.value : null)

function branchOf(row: Row): Branch | null {
  if (row.kind === 'collection') return { state: 'ready', rows: linkRows(files.links.value, files.collections.value, states.value, row.name, displayName), more: false }
  const read = tree.branches.value.get(row.id)
  if (!read || read.state === 'loading') return read ?? null
  if (read.state === 'failed') return { state: 'failed', text: noteOf(read.reason, displayName(row.nodeId ?? '')) ?? 'Folder unavailable' }
  const at = placeOfRow(row)
  const under = underOf(row)
  return { state: 'ready', rows: folderRows(at.nodeId, at.bucket, read.folders, read.files).map((child) => ({ ...child, under })), more: Boolean(read.cursor) }
}
function toggleOpen(row: Row) {
  const next = new Set(opened.value)
  if (next.has(row.id)) next.delete(row.id)
  else {
    next.add(row.id)
    const known = tree.branches.value.get(row.id)
    if (row.kind !== 'collection' && (!known || known.state === 'failed')) void tree.read(row.id, placeOfRow(row))
  }
  opened.value = next
}
const moreOf = (row: Row) => void tree.read(row.id, placeOfRow(row), true)
const reading = (row: Row) => {
  const read = tree.branches.value.get(row.id)
  return read?.state === 'ready' && read.reading
}
const openOf = (entry: TreeEntry) => (entry.type === 'row' ? entry.open : null)

const find = ref('')
const marked = ref<string | null>(null)
const rows = computed<Row[]>(() => {
  const all = inFolder.value && folderAt.value
    ? folder.listing.value ? folderRows(folderAt.value.nodeId, folderAt.value.bucket, folder.listing.value.folders, folder.listing.value.files) : []
    : linkRows(files.links.value, files.collections.value, states.value, inside.value, displayName)
  const term = find.value.trim().toLowerCase()
  const found = term ? all.filter((row) => row.name.toLowerCase().includes(term)) : all
  // A file just uploaded comes first, so a small window shows it.
  const mark = found.findIndex((row) => row.id === marked.value)
  return mark > 0 ? [found[mark]!, ...found.slice(0, mark), ...found.slice(mark + 1)] : found
})

// The rows with what each opened one holds below it.
const entries = computed(() => treeEntries(rows.value, opened.value, branchOf))
// Lists above ten rows get the pager; the rows of a page scroll in a window too small for them.
const page = ref(1)
const pageSize = ref(10)
const pageRows = computed(() => (entries.value.length > 10 ? entries.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) : entries.value))
watch(find, () => (page.value = 1))

const count = (n: number) => (n === 1 ? '1 item' : `${formatCount(n)} items`)
// The count names every row of the tree, also those of an opened folder.
watch(
  [() => entries.value.length, inFolder, () => files.ready.value],
  () => {
    const lead = inFolder.value || inside.value ? '' : 'My files, '
    win.subtitle.value = !files.ready.value || !entries.value.length ? null : `${lead}${count(entries.value.length)}`
  },
  { immediate: true },
)

const box = ref<HTMLElement | null>(null)
const narrow = ref(false)
let observer: ResizeObserver | null = null

function measure() {
  if (box.value) narrow.value = box.value.clientWidth < 520
}
onMounted(() => {
  observer = new ResizeObserver(() => measure())
  if (box.value?.parentElement) observer.observe(box.value.parentElement)
  void nextTick(measure)
})

// The selection: the rows ticked here, handed to the Desk as files and folders.
const picked = shallowRef(new Map<string, Picked>())
function toggle(row: Row, on: boolean) {
  const next = new Map(picked.value)
  if (on) next.set(row.id, pickOf(row, states.value, files.links.value))
  else next.delete(row.id)
  picked.value = next
  selection.set(selectedRefs([...next.values()]))
}
function clear() {
  picked.value = new Map()
  selection.clear()
}
// The Desk empties the selection when the session or the group changes; the ticks go with it.
watch(selection.files, (list) => {
  if (!list.length && picked.value.size) picked.value = new Map()
})
const pickedLine = computed(() => selectionLine([...picked.value.values()]))
// Links and collections ticked at the top of My files or in a collection, which may be moved or removed.
const pickedLinks = computed(() => {
  if (inFolder.value) return { ids: [] as string[], collections: [] as string[] }
  const ids = [...picked.value.keys()]
  return {
    ids: ids.filter((id) => files.links.value.some((link) => linkId(link) === id)),
    collections: ids.filter((id) => id.startsWith('collection:')).map((id) => id.slice('collection:'.length)),
  }
})
const said = ref<string | null>(null)

function removePicked() {
  const { ids, collections } = pickedLinks.value
  files.remove(ids, collections)
  const total = ids.length + collections.length
  said.value = `${total === 1 ? '1 entry was' : `${total} entries were`} removed from My files. The files stay where they are.`
  clear()
}
function movePicked(collection: string | null) {
  failure.value = files.move(pickedLinks.value.ids, collection)
  if (!failure.value) clear()
}

// Opening: a collection or folder opens inside the window, a file in the preview dialog.
const previewing = ref<{ bucket: string; key: string; name: string; size?: number; nodeId: string } | null>(null)
const previewOpen = ref(false)
const failure = ref<string | null>(null)
const memberOf = (groupId: string) => userInfo.value?.groups.find((group) => group.group_id === groupId) ?? null

// The node's S3 session for a file is of the bucket's group, or of the top bar's group for a shared bucket.
const sessionGroup = (groupId: string) => (memberOf(groupId) ? groupId : win.groupId.value)

async function open(row: Row) {
  if (!row.opens) return
  failure.value = null
  if (row.kind === 'collection') return go({ c: row.name })
  const link = row.link ?? row.under ?? root.value
  const ref = row.refs[0]
  if (!link || !ref) return
  if (row.kind !== 'file') return go({ c: inside.value ?? undefined, n: link.nodeId, b: link.bucket, k: ref.key, r: row.link || row.under ? link.key : place.value.r })
  const group = sessionGroup(link.groupId)
  if (!group) return
  try {
    await s3.activateContext(link.nodeId, group)
    previewing.value = { bucket: ref.bucket, key: ref.key, name: row.name, size: row.bytes ?? undefined, nodeId: link.nodeId }
    previewOpen.value = true
  } catch (err) {
    failure.value = `${row.name} cannot be shown: ${s3ErrorMessage(err).replace(/\.?$/, '.')}`
  }
}

function back() {
  const at = place.value
  if (inFolder.value && at.k && at.r !== undefined && at.k !== at.r) return go({ ...at, k: parentOf(at.k) })
  if (inFolder.value || at.b) return go(inside.value ? { c: inside.value } : {})
  go({})
}
const backLabel = computed(() => {
  const at = place.value
  if (inFolder.value && at.k && at.k !== at.r) return `Back to ${leafOf(parentOf(at.k)) || at.b}`
  return inside.value && inFolder.value ? `Back to ${inside.value}` : 'Back to My files'
})
const placeLine = computed(() => {
  if (inFolder.value && root.value) return `${root.value.bucket}/${place.value.k ?? ''}`
  return inside.value ? `${inside.value}, in My files` : ''
})

// Upload: into the open folder, or into a linked folder, where the person's roles let them write.
const realmId = computed(() => userInfo.value?.realm.realm_id ?? '')
function writable(link: Pick<FileLink, 'nodeId' | 'groupId' | 'bucket'>, prefix: string) {
  const group = memberOf(link.groupId)
  const path = `/${realmId.value}/g/${link.groupId}/data/${link.nodeId}/${link.bucket}${prefix ? `/${prefix.replace(/\/$/, '')}` : ''}`
  // A file goes below the folder, which is where a grant on `folder/**` begins.
  return Boolean(group && realmId.value && ownRolesWrite(group.roles, `${path}/`))
}
const targets = computed<UploadTarget[]>(() => {
  const label = (bucket: string, prefix: string, nodeId: string) => `${truncateMiddle(`${bucket}/${prefix}`, 28, 24)} on ${displayName(nodeId)}`
  if (inFolder.value && root.value && folderAt.value) {
    const { nodeId, bucket, prefix } = folderAt.value
    return writable(root.value, prefix) ? [{ nodeId, groupId: root.value.groupId, bucket, prefix, label: label(bucket, prefix, nodeId) }] : []
  }
  return files.links.value
    .filter((link) => (!link.key || link.key.endsWith('/')) && link.collection === inside.value)
    .filter((link) => ['folder', 'empty', 'bucket'].includes(states.value.get(linkId(link))?.state ?? '') && writable(link, link.key))
    .map((link) => ({ nodeId: link.nodeId, groupId: link.groupId, bucket: link.bucket, prefix: link.key, label: label(link.bucket, link.key, link.nodeId) }))
})
const uploading = ref(false)

function uploaded(target: UploadTarget, keys: string[]) {
  const link = files.links.value.find((entry) => entry.nodeId === target.nodeId && entry.bucket === target.bucket && target.prefix.startsWith(entry.key) && (!entry.key || entry.key.endsWith('/')))
  marked.value = keys[0] ? `${target.nodeId}|${target.bucket}|${keys[0]}` : null
  if (link) reload([linkId(link)])
  if (inFolder.value && folderAt.value?.prefix === target.prefix && folderAt.value.bucket === target.bucket) void folder.load()
  else if (link) go({ c: link.collection ?? undefined, n: link.nodeId, b: link.bucket, k: target.prefix, r: link.key })
}

// Collections: made from the menu or from "Put in", with the ticked links moved into a new one.
const naming = ref(false)
const collectionName = ref('')
const namingError = ref<string | null>(null)
function makeCollection() {
  const name = collectionName.value.trim()
  const refused = files.createCollection(name)
  if (refused) {
    namingError.value = refused
    return
  }
  if (pickedLinks.value.ids.length) movePicked(name)
  naming.value = false
}
function startNaming() {
  collectionName.value = ''
  namingError.value = null
  naming.value = true
}

const adding = ref(false)
const status = files.status
const holds = computed(() => files.links.value.length > 0 || files.collections.value.length > 0)
// Before anything is linked the window offers the buckets of the group, to open or to link whole.
const unlinked = computed(() => files.ready.value && !holds.value && !inFolder.value)
const buckets = useAllBuckets(ref(''), computed(() => win.groupId.value ?? ''), computed(() => unlinked.value && Boolean(win.groupId.value)), { groupOnly: true })
const offered = computed(() => (unlinked.value ? buckets.hits.value.slice(0, narrow.value ? 3 : 5) : []))
const mayLink = computed(() => Boolean(win.groupId.value) && !files.unreadable.value)
// Until a person links files the window lists the group's buckets, and is named and marked for them.
watch(() => offered.value.length > 0, (lists) => {
  win.fallback.value = lists ? 'Buckets' : null
  win.icon.value = lists ? Package : null
}, { immediate: true })
function linkBucket(hit: (typeof offered.value)[number]) {
  const result = files.add([{ nodeId: hit.node_id, groupId: hit.group_id, bucket: hit.bucket, key: '' }], null)
  failure.value = 'refused' in result ? result.refused : null
}
// The empty window with no bucket to offer has the button in its middle instead.
watch([holds, () => offered.value.length, mayLink], ([some, count, may]) => (win.header.value = some || (count && may) ? [{ label: 'Add files', icon: Plus, run: () => (adding.value = true) }] : []), { immediate: true })
win.menu.value = [
  { label: 'Make a collection', icon: FolderPlus, run: startNaming },
  {
    label: 'Refresh',
    icon: RefreshCw,
    run: () => {
      reload()
      tree.reset()
      opened.value = new Set()
      if (inFolder.value) void folder.load()
    },
  },
]

const stopWake = onWake(() => void files.refresh())
onBeforeUnmount(() => {
  stopWake()
  observer?.disconnect()
})
// As high as its rows until a person sizes it.
watch(
  [pageRows, offered, buckets.loading, buckets.error, narrow, failure, said, placeLine, () => picked.value.size, () => status.value.state, files.ready, () => targets.value.length],
  async () => {
    await nextTick()
    if (!win.focused.value) win.natural.value = naturalHeight(box.value)
  },
  { immediate: true, flush: 'post' },
)
const icons = { collection: Folders, bucket: Package, folder: Folder, file: FileText }
// Long paths and names shorten in the middle and wrap after a slash, so nothing is cut at its end.
const pieces = (text: string) => truncateMiddle(text, 24, 24).split(/(?<=\/)/)
</script>

<template>
  <div ref="box" class="flex h-full min-w-0 flex-col" data-files>
    <Notice v-if="files.unreadable.value" tone="warning" class="m-3 mb-0">Update portal to view My files</Notice>
    <Notice v-else-if="status.state === 'failed'" tone="error" class="m-3 mb-0 flex flex-wrap items-center gap-2" data-files-save>
      <span class="flex-1">{{ status.message }}</span>
      <Button variant="outline" size="sm" @click="files.save()">Save again</Button>
    </Notice>
    <Notice v-else-if="status.state === 'too-large'" tone="error" class="m-3 mb-0" data-files-save>{{ status.message }}</Notice>
    <Notice v-else-if="status.state === 'conflict'" tone="warning" class="m-3 mb-0 flex flex-wrap items-center gap-2" data-files-save>
      <span class="flex-1">{{ status.message }}</span>
      <Button variant="outline" size="sm" @click="files.takeTheirs()">Show the other version</Button>
      <Button variant="outline" size="sm" @click="files.keepMine()">Keep mine</Button>
    </Notice>

    <div v-if="!files.ready.value" class="px-4 py-6"><Spinner label="Loading My files" show-label /></div>
    <template v-else>
      <div v-if="files.links.value.length || files.collections.value.length || inFolder" class="flex items-center gap-2 px-3 pt-3">
        <Input v-model="find" class="h-9 min-w-0 flex-1" :placeholder="inFolder ? 'Find in this folder' : inside ? 'Find in this collection' : 'Find in my files'" :aria-label="inFolder ? 'Find in this folder' : inside ? 'Find in this collection' : 'Find in my files'" data-files-find @keydown.enter="folder.listing.value?.more && (folder.starts.value = find.trim(), folder.load())" />
        <Button v-if="targets.length" variant="outline" size="sm" class="h-9 shrink-0" data-files-upload-open @click="uploading = true">Upload</Button>
      </div>
      <div v-if="placeLine" class="flex min-w-0 items-center gap-2 px-3 pt-2">
        <IconButton :label="backLabel" data-files-back @click="back"><ArrowLeft class="size-4" /></IconButton>
        <span class="min-w-0 text-xs"><span class="font-mono [overflow-wrap:anywhere]" :title="placeLine" data-files-place-line><template v-for="(piece, index) in pieces(placeLine)" :key="index">{{ piece }}<wbr /></template></span><span v-if="inFolder && root" class="text-muted-foreground"> on {{ displayName(root.nodeId) }}</span></span>
      </div>
      <Notice v-if="failure" tone="error" class="mx-3 mt-2">{{ failure }}</Notice>
      <Notice v-if="said" tone="success" role="status" class="mx-3 mt-2" data-files-said>{{ said }}</Notice>

      <div v-if="offered.length" class="min-h-0 flex-1" data-scroll data-files-offered>
        <ul class="pt-1">
          <li v-for="hit in offered" :key="`${hit.node_id}/${hit.bucket}`" class="flex items-center gap-3 border-b border-border-subtle px-4 py-2 last:border-0" :data-files-offer="hit.bucket">
            <IconTile :icon="Package" size="sm" />
            <span class="min-w-0 flex-1">
              <RouterLink :to="{ name: 'bucket', params: { bucketId: hit.bucket }, query: { node: hit.node_id } }" class="text-sm font-medium text-foreground [overflow-wrap:anywhere] hover:underline">{{ hit.bucket }}</RouterLink>
              <span class="block text-xs text-muted-foreground">Node: {{ displayName(hit.node_id) }}</span>
            </span>
            <IconButton v-if="mayLink" :label="`Pin ${hit.bucket} to My files`" class="text-muted-foreground" @click="linkBucket(hit)"><Pin class="size-4" /></IconButton>
          </li>
        </ul>
      </div>
      <div v-else-if="unlinked && buckets.loading.value" class="px-4 py-4"><Spinner label="Loading buckets" show-label /></div>
      <div v-else-if="unlinked" data-files-empty>
        <EmptyHint :icon="FolderPlus" :title="buckets.error.value ? 'Buckets unavailable' : 'No linked files'">
          <Button v-if="mayLink" variant="outline" size="sm" data-files-add-first @click="adding = true"><Plus class="size-4" aria-hidden="true" />Add files</Button>
          <p v-else-if="!win.groupId.value" class="text-xs text-muted-foreground">Choose a group above</p>
        </EmptyHint>
      </div>
      <div v-else-if="inFolder && folder.state.value.state === 'loading'" class="px-4 py-4"><Spinner label="Loading the folder" show-label /></div>
      <p v-else-if="inFolder && !folder.listing.value" class="px-4 py-3 text-sm" data-files-folder-failed>
        {{ folder.state.value.state === 'denied' ? 'Folder access denied' : folder.state.value.state === 'gone' ? 'Bucket deleted' : folder.state.value.state === 'offline' ? `${root ? displayName(root.nodeId) : 'The node'} did not answer.` : 'Folder unavailable' }}
      </p>
      <p v-else-if="!rows.length" class="px-4 py-3 text-sm font-medium" data-files-none>{{ find ? 'No matches' : inside ? 'Empty collection' : 'Empty folder' }}</p>
      <div v-else class="mt-2 min-h-0 flex-1 overflow-y-auto" data-scroll data-files-list>
        <table class="w-full table-fixed text-sm">
          <thead>
            <tr class="border-b text-left text-xs text-muted-foreground">
              <th class="w-10 py-2 pl-4"><span class="sr-only">Select</span></th>
              <th class="w-7 py-2"><span class="sr-only">Kind</span></th>
              <th class="py-2 pr-3 font-medium">Name</th>
              <th class="w-28 py-2 pr-3 text-right font-medium">Size</th>
              <th v-if="!inFolder && !narrow" class="w-[38%] py-2 pr-4 font-medium">Stored in</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="entry in pageRows" :key="entry.id">
            <tr v-for="row in entry.type === 'row' ? [entry.row] : []" :key="row.id" class="border-b border-border-subtle last:border-0" :class="marked === row.id ? 'bg-chosen outline outline-1 -outline-offset-1 outline-chosen-edge' : ''" :data-files-row="row.name" :data-files-depth="entry.depth">
              <td class="py-1.5 pl-4 align-top"><input type="checkbox" class="mt-1" :checked="picked.has(row.id)" :aria-label="`Select ${row.name}`" @change="toggle(row, ($event.target as HTMLInputElement).checked)" /></td>
              <td class="py-1.5 align-top"><component :is="icons[row.kind]" class="mt-0.5 size-4" :class="row.kind === 'file' ? 'text-tone-neutral' : 'text-tone-neutral'" aria-hidden="true" /></td>
              <td class="min-w-0 py-1.5 pr-3 align-top">
                <div class="flex min-w-0 items-start gap-1" :style="{ paddingLeft: `${entry.depth}rem` }">
                  <button
                    v-if="openOf(entry) !== null"
                    type="button"
                    class="mt-px grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :aria-expanded="openOf(entry) === true"
                    :aria-label="`${openOf(entry) ? 'Collapse' : 'Expand'} ${row.name}`"
                    data-files-expand
                    @click="toggleOpen(row)"
                  >
                    <ChevronDown v-if="openOf(entry)" class="size-3.5" aria-hidden="true" />
                    <ChevronRight v-else class="size-3.5" aria-hidden="true" />
                  </button>
                  <span v-else class="size-4 shrink-0" aria-hidden="true" />
                  <div class="min-w-0">
                    <button v-if="row.opens" type="button" class="max-w-full text-left font-mono text-xs [overflow-wrap:anywhere] hover:underline" :title="row.name" data-files-open @click="open(row)"><template v-for="(piece, index) in pieces(row.name)" :key="index">{{ piece }}<wbr /></template></button>
                    <span v-else class="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]" :title="row.name"><template v-for="(piece, index) in pieces(row.name)" :key="index">{{ piece }}<wbr /></template></span>
                    <span v-if="row.note" class="block text-xs" :class="row.opens ? 'text-muted-foreground' : 'text-destructive'" data-files-note>{{ row.note }}</span>
                    <span v-if="narrow && row.where !== null" class="block text-xs text-muted-foreground [overflow-wrap:anywhere]"><template v-if="row.kind === 'collection'">{{ row.where }}</template><template v-else><template v-for="(piece, index) in pieces(row.where)" :key="index">{{ piece }}<wbr /></template>{{ row.nodeId ? `, ${displayName(row.nodeId)}` : '' }}</template></span>
                  </div>
                </div>
              </td>
              <td class="whitespace-nowrap py-1.5 pr-3 text-right align-top tabular-nums" data-files-size>
                <Spinner v-if="row.loading" class="ml-auto size-3.5" label="Reading" />
                <template v-else>{{ row.size }}</template>
              </td>
              <td v-if="!inFolder && !narrow" class="min-w-0 py-1.5 pr-4 align-top text-xs">
                <span v-if="row.kind === 'collection'" class="text-muted-foreground">{{ row.where }}</span>
                <template v-else>
                  <span v-if="row.where" class="block font-mono [overflow-wrap:anywhere]" :title="row.where"><template v-for="(piece, index) in pieces(row.where)" :key="index">{{ piece }}<wbr /></template></span>
                  <span v-if="row.nodeId" class="block text-muted-foreground [overflow-wrap:anywhere]">Node: {{ displayName(row.nodeId) }}</span>
                </template>
              </td>
            </tr>
            <tr v-if="entry.type === 'note'" class="border-b border-border-subtle last:border-0" :data-files-branch="entry.state">
              <td class="py-1.5 pl-4" />
              <td />
              <td :colspan="!inFolder && !narrow ? 3 : 2" class="py-1.5 pr-3 text-xs" :class="entry.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'">
                <div :style="{ paddingLeft: `${entry.depth + 1.25}rem` }">
                  <Spinner v-if="entry.state === 'loading'" class="size-3.5" label="Reading the folder" show-label />
                  <Button v-else-if="entry.state === 'more'" variant="outline" size="sm" class="h-7" :disabled="reading(entry.owner)" data-files-more @click="moreOf(entry.owner)">Load more</Button>
                  <template v-else>{{ entry.text }}</template>
                </div>
              </td>
            </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div v-if="offered.length" class="border-t border-border-subtle px-4 py-2 text-xs"><RouterLink :to="{ name: 'buckets' }" class="text-primary hover:underline">All buckets</RouterLink></div>
      <ListPager v-if="entries.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="entries.length" />
      <div v-if="inFolder && folder.listing.value?.cursor" class="flex flex-wrap items-center gap-2 px-4 pt-2 text-xs text-muted-foreground">
        <Button variant="outline" size="sm" class="h-7" data-files-folder-more @click="folder.load(true)">Load more</Button>
      </div>

      <div v-if="picked.size" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2 text-xs" data-files-foot>
          <span class="font-medium" data-files-picked>{{ pickedLine }}</span>
          <button type="button" class="text-primary hover:underline" data-files-clear @click="clear">Clear</button>
          <DropdownMenu v-if="pickedLinks.ids.length && !files.unreadable.value">
            <DropdownMenuTrigger as-child><button type="button" class="text-primary hover:underline" data-files-put>Add to collection</button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" class="w-56 p-1.5">
              <DropdownMenuItem v-if="inside" class="cursor-pointer" @click="movePicked(null)">My files</DropdownMenuItem>
              <DropdownMenuItem v-for="name in files.collections.value.filter((entry) => entry !== inside)" :key="name" class="cursor-pointer" @click="movePicked(name)">{{ name }}</DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer" @click="startNaming">New collection</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button v-if="(pickedLinks.ids.length || pickedLinks.collections.length) && !files.unreadable.value" type="button" class="text-destructive hover:underline" data-files-remove @click="removePicked">Remove from My files</button>
      </div>
    </template>
  </div>

  <AddDialog v-model:open="adding" :group-id="win.groupId.value" :collection="inside" />
  <UploadDialog v-model:open="uploading" :targets="targets" @uploaded="uploaded" />
  <PreviewPane v-if="previewing" v-model:open="previewOpen" :bucket="previewing.bucket" :object-key="previewing.key" :name="previewing.name" :size="previewing.size" :node-id="previewing.nodeId" />
  <Dialog v-model:open="naming">
    <DialogContent class="max-w-md" data-files-naming>
      <DialogHeader><DialogTitle :icon="FolderPlus">Make a collection</DialogTitle></DialogHeader>
      <label class="grid gap-1.5 text-xs font-medium text-muted-foreground">
        Name
        <Input v-model="collectionName" maxlength="60" data-files-collection-name @keydown.enter="makeCollection" />
      </label>
      <p v-if="pickedLinks.ids.length" class="text-xs text-muted-foreground">The {{ pickedLinks.ids.length === 1 ? 'selected link goes' : `${pickedLinks.ids.length} selected links go` }} into it.</p>
      <p v-if="namingError" class="text-xs text-destructive">{{ namingError }}</p>
      <DialogFooter>
        <Button variant="outline" @click="naming = false">Cancel</Button>
        <Button data-files-make @click="makeCollection">Make the collection</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
