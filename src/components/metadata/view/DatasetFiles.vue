<script setup lang="ts">
// The data entities a dataset references as a folder tree, plus the datasets that reference one
// file, looked up across the Realm on its content identity. A row opens its entity for the rest.
// A linked bucket or folder also shows what the realm knows: its node, counts and top entries.
// A run record leads with the folders of its inputs and its results, and a filter for each.
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ReferencedBy from '@/components/data/ReferencedBy.vue'
import VersionActions from '@/components/metadata/view/VersionActions.vue'
import NodeChips from '@/components/nodes/NodeChips.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import ListPager from '@/components/ui/ListPager.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAruna } from '@/composables/useAruna'
import { useBacklinks } from '@/composables/useBacklinks'
import { useLinkedParts, usePartFolders, type PartEntry } from '@/composables/useLinkedParts'
import { PAGE_MIN, usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3 } from '@/composables/useS3'
import type { DatasetViewState } from '@/composables/useDatasetView'
import { bucketLayout, declaredFiles } from '@/lib/bucketLayout'
import { folderRoute, objectRoute, parseDataIdentity } from '@/lib/crate/dataIdentity'
import { crateGraph, dataEntityTreeOf, formatContentSize, type DataEntity, type DataEntityNode } from '@/lib/dataEntities'
import { formatCount } from '@/lib/formatCount'
import { looksLikePart } from '@/lib/linkedPart'
import { termNameFromUri } from '@/lib/profiles/uri'
import type { RunCrateModel } from '@/lib/runCrate'
import { fileNotes, folderNote, rowsOfRole, runFileTree, runRoles, type RunRole, type RunRow } from '@/lib/runFiles'
import { drsDownloadHref, drsObjectHref, isDrsReference } from '@/lib/tes'
import { formatBinary, isHttpUrl, truncateMiddle, urlSegments } from '@/lib/utils'
import { ChevronDown, ChevronRight, Download, Ellipsis, Eye, File as FileIcon, Files, Folder, FolderOpen, Info } from '@lucide/vue'

interface PreviewTarget {
  bucket: string
  key: string
  name: string
  size?: number
  contentType?: string
}

const props = defineProps<{ state: DatasetViewState; run?: RunCrateModel | null }>()
const emit = defineEmits<{
  (e: 'preview', target: PreviewTarget): void
  (e: 'info', entityId: string): void
}>()
const { detailId, currentCrate, subcrateIris, loadingCrate, crateNotReady, crateError } = props.state
const { fetchCrate } = props.state

const s3 = useS3()
const { currentUser, apiBaseUrl } = useAruna()
const { endpoint: s3Endpoint } = s3
const { isLocalNode, nodes: realmNodes } = useRealmNodes()

// The depth-first hasPart tree (a sub-dataset's parts render indented under
// it), excluding the root, the metadata descriptor and subcrate links.
const listedEntities = computed<DataEntityNode[]>(() =>
  dataEntityTreeOf(currentCrate.value).filter((row) => !subcrateIris.value.has(row.id)),
)

// A run's own files stand first, in the folders they were read from and saved to.
const role = ref<'all' | RunRole>('all')
const roles = computed(() => (props.run ? runRoles(props.run) : new Map<string, Set<RunRole>>()))
const allRows = computed<RunRow[]>(() => (props.run ? runFileTree(listedEntities.value, props.run, s3Endpoint.value) : listedEntities.value))
const dataEntities = computed<RunRow[]>(() => (role.value === 'all' ? allRows.value : rowsOfRole(allRows.value, roles.value, role.value)))
const roleOptions = computed(() => [
  { value: 'all', label: 'All', count: fileCount.value },
  { value: 'inputs', label: 'Inputs', count: props.run?.inputs.length },
  { value: 'results', label: 'Results', count: props.run?.outputs.length },
])
const deviceName = (nodeId: string) => realmNodes.value.find((node) => node.nodeId === nodeId)?.given ?? ''
const notesOf = (row: RunRow) => fileNotes(row.file, deviceName)
// The folder of a run's inputs or results in Data, on the node that holds it; results show only this run's files.
function folderPlace(row: RunRow) {
  const group = row.folder?.group
  if (!group?.bucket) return null
  const node = group.nodeId && !isLocalNode(group.nodeId) ? group.nodeId : null
  const route = folderRoute(group.bucket, group.folder, null, node)
  const run = row.folder!.role === 'results' ? props.run?.runId : undefined
  return { label: `${group.bucket}/${group.folder}`, to: { ...route, query: { ...route.query, ...(run ? { run } : {}) } } }
}
// A file known only by its content opens at the node's own address for it.
function contentHref(row: RunRow): string | null {
  const url = row.file?.contentUrl ?? row.file?.id
  return url && !dataRoute(row) && isDrsReference(url) && !/^drs:\/\//i.test(url) ? url : null
}

// A Dataset-typed part that names a bucket or a folder: its files are always the current ones.
function linkedPart(row: DataEntity): boolean {
  return row.types.some((type) => termNameFromUri(type) === 'Dataset') && looksLikePart(row.id)
}

// The tree: top folders open, deeper and crowded ones closed; a closed folder hides everything below it.
const byId = computed(() => new Map(dataEntities.value.map((row) => [row.id, row])))
const toggled = ref(new Set<string>())
watch(detailId, () => (role.value = 'all'))
watch([detailId, role], () => {
  toggled.value = new Set()
  page.value = 1
})
function isOpen(row: RunRow): boolean {
  const open = role.value !== 'all' || (row.depth === 0 && (row.folder?.group.files.length ?? 0) <= PAGE_MIN)
  return open !== toggled.value.has(row.id)
}
function toggle(row: DataEntityNode) {
  const next = new Set(toggled.value)
  if (next.has(row.id)) next.delete(row.id)
  else next.add(row.id)
  toggled.value = next
}
const visibleRows = computed(() =>
  dataEntities.value.filter((row) => {
    for (let parent = byId.value.get(row.parentId); parent; parent = byId.value.get(parent.parentId)) {
      if (!isOpen(parent)) return false
    }
    return true
  }),
)
const { page, pageSize, shown, total, paged } = usePagedList(visibleRows)

// A folder's files, bytes and formats, summed over everything listed below it.
function folderTotals(row: DataEntityNode): { files: number; bytes: number; formats: Set<string> } {
  let files = 0
  let bytes = 0
  const formats = new Set<string>()
  const walk = (ids: string[]) => {
    for (const id of ids) {
      const child = byId.value.get(id)
      if (!child) continue
      if (child.directory) walk(child.childIds)
      else {
        files++
        const size = Number(child.contentSize)
        if (Number.isFinite(size)) bytes += size
        const format = rowFormat(child)
        if (format) formats.add(format)
      }
    }
  }
  walk(row.childIds)
  return { files, bytes, formats }
}
// A folder may declare more files than the dataset lists, such as a whole bucket.
const rawById = computed(() => new Map(crateGraph(currentCrate.value).map((entity) => [String(entity['@id']), entity])))
function notListed(row: DataEntityNode): number {
  const declared = row.directory ? declaredFiles(rawById.value.get(row.id)) : null
  return declared === null ? 0 : Math.max(0, declared - folderTotals(row).files)
}
// A top folder adds what it declares beyond its listed files, or what its bucket's node counts.
const fileCount = computed(() =>
  allRows.value.reduce((sum, row) => {
    if (!row.directory) return sum + 1
    if (row.depth) return sum
    const counted = (partOf(row)?.usage?.objects ?? 0) - folderTotals(row).files
    return sum + Math.max(notListed(row), counted)
  }, 0),
)
const layout = computed(() => bucketLayout(currentCrate.value))
// The filter helps only where the run names files.
const filtered = computed(() => roles.value.size > 0)

// The linked parts on this page; their top entries are asked for only when nothing else lists them.
const partIds = computed(() => shown.value.filter(linkedPart).map((row) => row.id))
const parts = useLinkedParts(partIds, detailId, (id) => !byId.value.get(id)?.childIds.length && !layout.value.rows.length)
const partOf = (row: DataEntityNode) => parts.value.get(row.id)
const entriesOf = (row: DataEntityNode) => partOf(row)?.entries?.list ?? []

// Signed out, a visitor opens the folders below a part in place, as Data needs a session.
const { folders, keyOf, toggle: toggleFolder, more: moreFolder } = usePartFolders(detailId)
type EntryRow =
  | { kind: 'entry'; key: string; entry: PartEntry; depth: number; open: boolean; loading: boolean }
  | { kind: 'more'; key: string; prefix: string; depth: number; shown: number; loading: boolean }
  | { kind: 'error'; key: string; message: string; depth: number }
function entryRows(row: DataEntityNode): EntryRow[] {
  const part = partOf(row)
  if (!part?.target) return []
  const rows: EntryRow[] = []
  const walk = (prefix: string, list: PartEntry[], more: boolean, depth: number, loading = false, error?: string | null) => {
    for (const entry of list) {
      const opened = entry.prefix ? folders.value.get(keyOf(part, entry.prefix)) : undefined
      rows.push({ kind: 'entry', key: `${prefix}${entry.name}`, entry, depth, open: Boolean(opened), loading: Boolean(opened?.loading) })
      if (opened && entry.prefix) walk(entry.prefix, opened.list, opened.more, depth + 1, opened.loading, opened.error)
    }
    if (error) rows.push({ kind: 'error', key: `${prefix}\nerror`, message: error, depth })
    if (more && !currentUser.value) rows.push({ kind: 'more', key: `${prefix}\n`, prefix, depth, shown: list.length, loading })
  }
  const root = folders.value.get(keyOf(part, part.target.prefix))
  walk(part.target.prefix, root?.list ?? entriesOf(row), root ? root.more : Boolean(part.entries?.more), row.depth + 1, root?.loading, root?.error)
  return rows
}

// A folder's file count: what the dataset lists and declares, or the bucket's own larger count.
function filesOf(row: DataEntityNode): string {
  if (!row.directory) return ''
  const listed = folderTotals(row).files + notListed(row)
  const usage = partOf(row)?.usage
  if (usage && usage.objects > listed) return `${usage.complete ? '' : 'at least '}${formatCount(usage.objects)}`
  return listed ? formatCount(listed) : ''
}
function sizeOf(row: RunRow): string {
  // A run's folder names a size only when every file has one.
  if (row.folder) return row.folder.group.bytes.complete ? formatBinary(row.folder.group.bytes.total) : ''
  if (!row.directory) return row.contentSize ? formatContentSize(row.contentSize) : ''
  const bytes = folderTotals(row).bytes
  if (bytes) return formatBinary(bytes)
  if (row.contentSize) return formatContentSize(row.contentSize)
  // The current files' size where the node reports it, else every stored version and reference.
  const usage = partOf(row)?.usage
  const counted = usage ? usage.current_bytes ?? usage.logical_bytes + (usage.referenced_bytes ?? 0) : 0
  return counted ? `${usage!.complete ? '' : 'at least '}${formatBinary(counted)}` : ''
}
// The row's own format, else those of the files below it, else those the bucket layout names.
function formatsOf(row: DataEntityNode): string {
  if (row.encodingFormat || !row.directory) return row.encodingFormat ?? ''
  const formats = folderTotals(row).formats
  if (!formats.size && linkedPart(row)) layout.value.rows.forEach((entry) => entry.format && formats.add(entry.format))
  return [...formats].join(', ')
}
// "text/tab-separated-values" is a word for programs; people know it as TSV.
const FORMAT_WORDS: Record<string, string> = { 'text/tab-separated-values': 'TSV', 'text/csv': 'CSV', 'text/plain': 'Text', 'application/json': 'JSON', 'application/ld+json': 'JSON-LD', 'application/pdf': 'PDF', 'application/gzip': 'GZIP', 'application/zip': 'ZIP', 'application/vnd.apache.parquet': 'Parquet', 'text/html': 'HTML', 'text/markdown': 'Markdown' }
const formatWords = (formats: string) => formats.split(', ').map((format) => FORMAT_WORDS[format] ?? (/^image\/(\w+)$/.exec(format)?.[1]?.toUpperCase() ?? format)).join(', ')
// Sequence files are stored as plain text; their extension says what they hold.
const SEQUENCE_WORDS: Record<string, string> = { fastq: 'FASTQ', fq: 'FASTQ', fasta: 'FASTA', fa: 'FASTA', fna: 'FASTA', faa: 'FASTA', sam: 'SAM', bam: 'BAM', vcf: 'VCF', gff: 'GFF', gff3: 'GFF3', gtf: 'GTF', bed: 'BED' }
const rowFormat = (row: DataEntityNode) => (!row.directory && SEQUENCE_WORDS[/\.([a-z0-9]+)(?:\.gz)?$/i.exec(row.name ?? row.id)?.[1]?.toLowerCase() ?? '']) || formatWords(formatsOf(row))
const storedOn = (row: RunRow) => partOf(row)?.nodes ?? (row.folder?.group.nodeId ? [row.folder.group.nodeId] : [])
// The format stands in a column only where some file's ending does not say it already.
const ENDINGS: Record<string, string> = { txt: 'Text', md: 'Markdown', htm: 'HTML', gz: 'GZIP', jpg: 'JPEG' }
const formatShown = computed(() => shown.value.some((row) => {
  const format = row.directory ? '' : rowFormat(row)
  if (!format || format === 'application/octet-stream') return false
  const ending = /\.([a-z0-9]+)(?:\.gz)?$/i.exec(row.name ?? row.id)?.[1]?.toLowerCase() ?? ''
  return ![ending.toUpperCase(), SEQUENCE_WORDS[ending], ENDINGS[ending]].includes(format) && format.toLowerCase() !== ending
}))
// A flat list of files has no folder whose files could be counted.
const foldersShown = computed(() => !dataEntities.value.length || dataEntities.value.some((row) => row.directory))
// Without a folder no row needs room for an arrow.
const flat = computed(() => dataEntities.value.length > 0 && !foldersShown.value)
const columns = computed(() => 3 + Number(foldersShown.value) + Number(formatShown.value))

// Where the text of a row starts, so a line below its name keeps the same edge.
const textInset = (row: DataEntityNode) => `${(flat.value ? 1.25 : 2.5) + row.depth * 1.5 + 1.625}rem`
// On a phone a second line holds the facts, and the icon stands in the middle of both.
const lowered = (row: RunRow) => (sizeOf(row) || filesOf(row) || storedOn(row).length ? 'max-sm:relative max-sm:top-2' : '')
// DOI links read as "DOI 10.5281/...", other links by their address.
function linkLabel(href: string): string {
  const doi = /^https?:\/\/(?:dx\.)?doi\.org\/(.+)$/i.exec(href)
  return doi ? `DOI ${doi[1]}` : href.replace(/^https?:\/\//, '')
}

function identityOf(row: DataEntity) {
  return parseDataIdentity(row, s3Endpoint.value)
}

function contentW3id(row: DataEntity): string | null {
  return identityOf(row).contentId
}

const selectedBacklinkId = ref('')
const {
  result: backlinkResult,
  error: backlinkError,
  busy: backlinkLoading,
  load: loadBacklinkLookup,
  reset: resetBacklinks,
} = useBacklinks()

function loadBacklinks(row: DataEntity) {
  const identity = contentW3id(row)
  if (!identity || !currentUser.value) return
  selectedBacklinkId.value = row.id
  void loadBacklinkLookup(
    { target: { kind: 'content_w3ids', content_w3ids: [identity] } },
    apiBaseUrl.value,
  )
}

function retryBacklinks() {
  const row = dataEntities.value.find((entry) => entry.id === selectedBacklinkId.value)
  if (row) loadBacklinks(row)
}

watch(detailId, () => {
  selectedBacklinkId.value = ''
  resetBacklinks()
})

// A version of a bucket stored on more nodes: its id is no web page, so it is never opened as a link.
function globalVersion(row: DataEntity): string | null {
  return identityOf(row).global?.versionId ?? null
}

function entityLink(row: DataEntity): string | undefined {
  if (globalVersion(row)) return undefined
  const target = row.contentUrl ?? (contentW3id(row) ? '' : row.id)
  return target.startsWith('http') ? target : undefined
}

// A file kept at its source, such as another realm: its identity is a web address there.
function externalHost(row: DataEntityNode): string | null {
  if (row.directory || !isHttpUrl(row.id) || identityOf(row).s3 || contentW3id(row) || globalVersion(row)) return null
  return new URL(row.id).host
}

function previewRef(row: DataEntity): { bucket: string; key: string } | null {
  return identityOf(row).s3
}

// The file's folder on the node that holds it, with the file open.
function browserRoute(row: DataEntity) {
  const { s3, arn } = identityOf(row)
  // A run may name a file by its path in the run's own bucket.
  const path = /^workspace\/(.+)$/.exec(row.contentUrl ?? row.id)?.[1]
  const target = s3 ?? (props.run?.workspaceBucket && path ? { bucket: props.run.workspaceBucket, key: path } : null)
  if (!target) return undefined
  const route = objectRoute(target.bucket, target.key)
  return arn && !isLocalNode(arn.nodeId) ? { ...route, query: { ...route.query, node: arn.nodeId } } : route
}

// Where a row opens in Data: a folder (also a whole bucket) as a folder, a file as its object.
function dataRoute(row: DataEntityNode) {
  const part = partOf(row)?.route
  if (part) return part
  if (!row.directory) return browserRoute(row)
  const s3 = identityOf(row).s3
  if (s3) return folderRoute(s3.bucket, s3.key)
  const bucket = (row.contentUrl ?? row.id).match(/^s3:\/\/([^/?]+)\/?$/)?.[1]
  return bucket ? folderRoute(bucket, '') : undefined
}

function canPreview(row: DataEntity): boolean {
  return Boolean(s3.hasActiveKey.value && s3.endpoint.value && previewRef(row))
}

function openPreview(row: DataEntity) {
  const parsed = previewRef(row)
  if (!parsed) return
  const bytes = Number(row.contentSize)
  emit('preview', {
    bucket: parsed.bucket,
    key: parsed.key,
    name: row.name,
    size: row.contentSize && Number.isFinite(bytes) ? bytes : undefined,
    contentType: row.encodingFormat,
  })
}
</script>

<template>
  <section v-if="loadingCrate || crateNotReady || crateError || run || dataEntities.length || layout.rows.length" aria-labelledby="files-heading">
    <SectionHeading id="files-heading" title="Files" :icon="Files" :count="fileCount && !filtered ? formatCount(fileCount) : undefined">
      <template v-if="filtered" #actions>
        <OptionToggle :model-value="role" :options="roleOptions" aria-label="Show files" class="flex-nowrap" @update:model-value="(value: string) => (role = value as typeof role)" />
      </template>
    </SectionHeading>
    <div class="surface overflow-hidden">
      <EmptyState v-if="run && !loadingCrate && !crateNotReady && !dataEntities.length" compact bare :icon="Files" :title="role === 'inputs' ? 'No inputs recorded' : role === 'results' ? 'No results recorded' : 'No files recorded'" />
      <table v-if="loadingCrate || dataEntities.length" class="w-full text-sm">
        <thead class="border-b border-border-subtle text-xs text-muted-foreground max-sm:hidden">
          <tr>
            <th class="w-full py-2 pr-3 text-left font-medium" :class="flat ? 'pl-5' : 'pl-[3.25rem]'">Name</th>
            <th v-if="formatShown" class="min-w-40 px-3 py-2 text-left font-medium max-sm:hidden">Format</th>
            <th v-if="foldersShown" class="min-w-24 px-3 py-2 text-right font-medium max-sm:hidden">Files</th>
            <th class="min-w-32 px-3 py-2 text-right font-medium max-sm:hidden">Size</th>
            <th class="w-px px-3 py-2"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loadingCrate && !dataEntities.length">
            <tr v-for="n in 3" :key="n" class="border-t border-border-subtle">
              <td class="py-2 pl-5 pr-3"><Skeleton class="h-4 w-40" /></td>
              <td v-if="formatShown" class="px-3 py-2 max-sm:hidden"><Skeleton class="h-4 w-16" /></td>
              <td class="px-3 py-2 max-sm:hidden"><Skeleton class="ml-auto h-4 w-10" /></td>
              <td class="px-3 py-2 max-sm:hidden"><Skeleton class="ml-auto h-4 w-12" /></td>
              <td class="px-3 py-2"></td>
            </tr>
          </template>
          <template v-else>
            <template v-for="row in shown" :key="row.id">
              <tr class="border-t border-border-subtle first:border-t-0">
                <td class="w-full max-w-0 py-1.5 pr-3" :title="row.folder ? undefined : row.id">
                  <span class="flex min-w-0 items-center gap-2" :style="{ paddingLeft: `${(flat ? 1.25 : 0.5) + row.depth * 1.5}rem` }">
                    <span v-if="!flat" class="flex w-6 shrink-0 justify-center" :class="lowered(row)">
                      <IconButton
                        v-if="row.directory && (row.childIds.length || entriesOf(row).length)"
                        :label="isOpen(row) ? `Close ${row.name}` : `Open ${row.name}`"
                        class="h-6 w-6"
                        :aria-expanded="isOpen(row)"
                        @click="toggle(row)"
                      >
                        <component :is="isOpen(row) ? ChevronDown : ChevronRight" class="size-3.5" />
                      </IconButton>
                    </span>
                    <ObjectIcon :name="row.name" :folder="row.directory" class="size-[18px]" :class="lowered(row)" />
                    <span v-if="row.folder" class="flex min-w-0 flex-wrap items-baseline gap-x-3 py-1.5">
                      <button type="button" class="font-medium hover:text-primary" :aria-expanded="isOpen(row)" @click="toggle(row)">{{ row.name }}</button>
                      <span v-if="folderNote(row.folder.group).name">{{ folderNote(row.folder.group).name }}</span>
                      <RouterLink v-if="folderPlace(row)" :to="folderPlace(row)!.to" class="min-w-0 truncate font-mono text-xs text-primary hover:underline max-sm:whitespace-normal" :title="folderPlace(row)!.label"><span class="[overflow-wrap:anywhere] sm:hidden"><template v-for="(part, index) in urlSegments(folderPlace(row)!.label)" :key="index"><wbr v-if="index" />{{ part }}</template></span><span class="max-sm:hidden">{{ truncateMiddle(folderPlace(row)!.label, 26, 18) }}</span></RouterLink>
                      <span v-if="folderNote(row.folder.group).release" class="text-xs text-muted-foreground">{{ folderNote(row.folder.group).release }}</span>
                      <ExternalLink v-for="link in folderNote(row.folder.group).links.filter(isHttpUrl)" :key="link" :href="link" :label="linkLabel(link)" :show-icon="false" class="text-xs" />
                    </span>
                    <RouterLink
                      v-else-if="partOf(row)?.route && currentUser"
                      :to="partOf(row)!.route!"
                      class="min-w-0 truncate hover:text-primary hover:underline"
                      :title="`Open ${row.name} in Data`"
                    >{{ row.name }}</RouterLink>
                    <button
                      v-else
                      type="button"
                      class="min-w-0 truncate text-left hover:text-primary hover:underline"
                      @click="emit('info', row.id)"
                    >{{ row.name }}</button>
                    <NodeChips v-if="storedOn(row).length" :nodes="storedOn(row)" class="shrink-0 max-sm:hidden" />
                    <span v-if="externalHost(row)" :title="`Kept at ${externalHost(row)}`" class="text-xs font-normal text-muted-foreground">External</span>
                  </span>
                  <span v-if="notesOf(row).length" class="flex flex-wrap gap-x-3 text-xs text-muted-foreground" :style="{ paddingLeft: textInset(row) }"><span v-for="note in notesOf(row)" :key="note">{{ note }}</span></span>
                  <span v-if="sizeOf(row) || filesOf(row) || storedOn(row).length" class="flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground sm:hidden" :style="{ paddingLeft: textInset(row) }">
                    <span v-if="filesOf(row)">{{ filesOf(row) }} {{ filesOf(row) === '1' ? 'file' : 'files' }}</span><span v-if="sizeOf(row)">{{ sizeOf(row) }}</span><NodeChips v-if="storedOn(row).length" :nodes="storedOn(row)" />
                  </span>
                  <span v-if="partOf(row)?.problem" class="block text-xs text-muted-foreground" :style="{ paddingLeft: textInset(row) }">{{ partOf(row)!.problem }}</span>
                </td>
                <td v-if="formatShown" class="truncate px-3 py-1.5 text-left text-xs text-muted-foreground max-sm:hidden" :title="formatsOf(row)">{{ rowFormat(row) }}</td>
                <td v-if="foldersShown" class="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted-foreground max-sm:hidden">{{ filesOf(row) }}</td>
                <td class="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted-foreground max-sm:hidden">{{ sizeOf(row) }}</td>
                <td class="px-3 py-1.5">
                  <div v-if="!row.folder" class="flex items-center justify-end gap-1">
                    <VersionActions
                      v-if="identityOf(row).global && !row.directory && !linkedPart(row)"
                      :realm-id="identityOf(row).global!.realmId"
                      :version-id="identityOf(row).global!.versionId"
                      :name="row.name"
                      :size="row.contentSize && Number.isFinite(Number(row.contentSize)) ? Number(row.contentSize) : undefined"
                      :content-type="row.encodingFormat"
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger as-child>
                        <Button variant="ghost" size="icon-sm" :aria-label="`More for ${row.name}`" :title="`More for ${row.name}`"><Ellipsis class="size-3.5" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" class="w-56">
                        <DropdownMenuItem @click="emit('info', row.id)"><Info class="h-3.5 w-3.5" /> Show metadata</DropdownMenuItem>
                        <DropdownMenuItem v-if="canPreview(row)" @click="openPreview(row)"><Eye class="h-3.5 w-3.5" /> Preview</DropdownMenuItem>
                        <DropdownMenuItem v-if="dataRoute(row)" as-child>
                          <RouterLink :to="dataRoute(row)!">Open in Data</RouterLink>
                        </DropdownMenuItem>
                        <template v-if="contentHref(row)">
                          <DropdownMenuItem as-child><a :href="drsObjectHref(apiBaseUrl, contentHref(row)!)" target="_blank" rel="noopener noreferrer">Open the file</a></DropdownMenuItem>
                          <DropdownMenuItem as-child><a :href="drsDownloadHref(apiBaseUrl, contentHref(row)!)" target="_blank" rel="noopener noreferrer"><Download class="h-3.5 w-3.5" /> Download</a></DropdownMenuItem>
                        </template>
                        <DropdownMenuItem v-if="entityLink(row)" as-child>
                          <a :href="entityLink(row)" target="_blank" rel="noopener noreferrer">Open the location</a>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          v-if="contentW3id(row) && !row.directory"
                          :disabled="!currentUser || (backlinkLoading && selectedBacklinkId === row.id)"
                          :title="currentUser ? 'Show the datasets that reference this file' : 'Sign in to see which datasets reference this file'"
                          @click.stop="loadBacklinks(row)"
                        >Referenced by</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>
              <template v-if="isOpen(row)">
                <template v-for="item in entryRows(row)" :key="`${row.id}:${item.key}`">
                  <tr v-if="item.kind === 'entry'" class="border-t border-border-subtle">
                    <td class="w-full max-w-0 py-1.5 pr-3">
                      <span class="flex min-w-0 items-center gap-2" :style="{ paddingLeft: `${2.5 + item.depth * 1.5}rem` }">
                        <ObjectIcon :name="item.entry.name" :folder="item.entry.folder" class="size-[18px]" />
                        <a v-if="item.entry.download" :href="item.entry.download" download class="min-w-0 truncate hover:text-primary hover:underline" :title="`Download ${item.entry.name}`">{{ item.entry.name }}</a>
                        <button
                          v-else-if="!currentUser && item.entry.prefix"
                          type="button"
                          class="min-w-0 truncate text-left hover:text-primary hover:underline"
                          :aria-expanded="item.open"
                          :title="item.open ? `Close ${item.entry.name}` : `Open ${item.entry.name}`"
                          @click="toggleFolder(partOf(row)!, item.entry.prefix)"
                        >{{ item.entry.name }}</button>
                        <RouterLink v-else :to="item.entry.route" class="min-w-0 truncate hover:text-primary hover:underline" :title="item.entry.name">{{ item.entry.name }}</RouterLink>
                      </span>
                    </td>
                    <td v-if="formatShown" class="max-sm:hidden"></td>
                    <td class="max-sm:hidden"></td>
                    <td class="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted-foreground max-sm:hidden">{{ item.entry.size !== null ? formatBinary(item.entry.size) : '' }}</td>
                    <td></td>
                  </tr>
                  <tr v-else-if="item.kind === 'error'" class="border-t border-border-subtle">
                    <td :colspan="columns" class="py-1.5 pr-3 text-xs text-destructive" :style="{ paddingLeft: `${2.5 + item.depth * 1.5}rem` }">
                      The files could not be listed: {{ item.message }}
                    </td>
                  </tr>
                  <tr v-else class="border-t border-border-subtle">
                    <td :colspan="columns" class="py-1.5 pr-3" :style="{ paddingLeft: `${2.5 + item.depth * 1.5}rem` }">
                      <button type="button" class="text-xs text-primary hover:underline disabled:opacity-60" :disabled="item.loading" @click="moreFolder(partOf(row)!, item.prefix)">Show more</button>
                    </td>
                  </tr>
                </template>
                <tr v-if="partOf(row)?.entries?.more && dataRoute(row) && currentUser" class="border-t border-border-subtle">
                  <td :colspan="columns" class="py-1.5 pr-3" :style="{ paddingLeft: `${2.5 + (row.depth + 1) * 1.5}rem` }">
                    <RouterLink :to="dataRoute(row)!" class="text-xs text-primary hover:underline">More in Data</RouterLink>
                  </td>
                </tr>
              </template>
              <tr v-if="partOf(row)?.listError" class="border-t border-border-subtle">
                <td :colspan="columns" class="py-1.5 pr-3 text-xs text-destructive" :style="{ paddingLeft: `${3.75 + row.depth * 1.5}rem` }">
                  The files could not be listed: {{ partOf(row)!.listError }}
                </td>
              </tr>
              <tr v-if="notListed(row) && !entriesOf(row).length && (isOpen(row) || !row.childIds.length)" class="border-t border-border-subtle">
                <td :colspan="columns" class="py-1.5 pr-3">
                  <span class="flex min-w-0 items-center gap-2" :style="{ paddingLeft: `${2 + row.depth * 1.5}rem` }">
                    <Files class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span class="text-muted-foreground">{{ formatCount(notListed(row)) }} {{ notListed(row) === 1 ? 'file' : 'files' }} not listed in this dataset</span>
                    <RouterLink v-if="dataRoute(row)" :to="dataRoute(row)!" class="shrink-0 text-xs text-primary hover:underline">Open in Data</RouterLink>
                  </span>
                </td>
              </tr>
              <tr v-if="partOf(row)?.others.length" class="border-t border-border-subtle">
                <td :colspan="columns" class="py-1.5 pr-3 text-xs" :style="{ paddingLeft: `${3.75 + row.depth * 1.5}rem` }">
                  <span class="text-muted-foreground">Also linked by</span>
                  <template v-for="(other, index) in partOf(row)!.others" :key="other.document_id">
                    <RouterLink :to="{ name: 'dataset', params: { id: other.document_id } }" class="ml-1.5 hover:text-primary hover:underline">{{ other.title || other.document_path }}</RouterLink><template v-if="index < partOf(row)!.others.length - 1">,</template>
                  </template>
                </td>
              </tr>
              <tr v-if="selectedBacklinkId === row.id" class="border-t border-border-subtle bg-muted/15">
                <td :colspan="columns" class="px-5 py-3">
                  <ReferencedBy
                    :preflight="backlinkResult"
                    :busy="backlinkLoading"
                    :error="backlinkError"
                    @retry="retryBacklinks"
                  />
                </td>
              </tr>
            </template>
          </template>
        </tbody>
      </table>
      <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" class="border-t border-border-subtle" />

      <div v-if="layout.rows.length" class="space-y-2 border-t border-border-subtle p-4">
        <p class="text-sm font-medium">Layout <span class="font-normal tabular-nums text-muted-foreground">{{ layout.rows.length }}</span></p>
        <table class="w-full text-sm">
          <thead class="border-b border-border-subtle text-xs text-muted-foreground">
            <tr>
              <th class="py-1.5 pr-3 text-left font-medium">Template</th>
              <th class="px-3 py-1.5 text-left font-medium max-sm:hidden">Format</th>
              <th class="px-3 py-1.5 text-right font-medium max-sm:hidden">Count</th>
              <th class="py-1.5 pl-3 text-right font-medium">Size</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in layout.rows" :key="entry.id" class="border-b border-border-subtle last:border-0">
              <td class="max-w-0 py-1.5 pr-3">
                <span class="flex min-w-0 items-center gap-2.5">
                  <ObjectIcon :name="entry.template" :folder="entry.folder" class="size-[18px]" />
                  <span class="min-w-0">
                    <button type="button" class="block max-w-full truncate text-left font-mono text-xs hover:text-primary hover:underline" @click="emit('info', entry.id)">{{ entry.template }}</button>
                    <span v-if="entry.description" class="block truncate text-xs text-muted-foreground">{{ entry.description }}</span>
                  </span>
                </span>
              </td>
              <td class="truncate px-3 py-1.5 text-xs text-muted-foreground max-sm:hidden">{{ entry.folder ? 'Folder' : entry.format }}</td>
              <td class="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted-foreground max-sm:hidden">
                <template v-if="entry.count !== null">{{ formatCount(entry.count) }} {{ entry.folder ? (entry.count === 1 ? 'folder' : 'folders') : entry.count === 1 ? 'file' : 'files' }}</template>
              </td>
              <td class="whitespace-nowrap py-1.5 pl-3 text-right text-xs tabular-nums text-muted-foreground">{{ entry.size !== null ? formatBinary(entry.size) : '' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="layout.variables.length" class="text-xs text-muted-foreground">
          <template v-for="(variable, index) in layout.variables" :key="variable.name">
            <code class="font-mono text-foreground">{{ '{' + variable.name + '}' }}</code> {{ variable.description }}<template v-if="variable.example">, for example <code class="font-mono">{{ variable.example }}</code></template><template v-if="index < layout.variables.length - 1">; </template>
          </template>
        </p>
      </div>

      <EmptyState v-if="crateNotReady" compact title="This dataset is still being prepared.">
        <Button variant="outline" size="sm" @click="fetchCrate(detailId)">Retry</Button>
      </EmptyState>
      <EmptyState v-else-if="crateError && !dataEntities.length" compact :title="crateError">
        <Button variant="outline" size="sm" @click="fetchCrate(detailId)">Retry</Button>
      </EmptyState>
    </div>
  </section>
</template>
