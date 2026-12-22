<script setup lang="ts">
// The tables of a table bucket, read through the Iceberg catalog of the node that holds it.
// A table opens its details; its menu downloads it or starts the maintenance steps the node can
// take. Import creates a table from a file or an empty one; Connect explains other tools.
import { computed, ref, toRef, watch, type Component } from 'vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import IconTile from '@/components/ui/IconTile.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Spinner from '@/components/ui/Spinner.vue'
import CatalogDialog from '@/components/tables/CatalogDialog.vue'
import SqlQueryDialog from '@/components/tables/SqlQueryDialog.vue'
import TableActionDialog from '@/components/tables/TableActionDialog.vue'
import TableDetailsDialog from '@/components/tables/TableDetailsDialog.vue'
import TableImportDialog from '@/components/tables/TableImportDialog.vue'
import { featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { PAGE_MIN, usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3 } from '@/composables/useS3'
import type { SqlSeed } from '@/composables/useSqlQuery'
import { useTableFacts } from '@/components/tables/useTableFacts'
import { EXPORT_CHOICES, useTableDownload } from '@/composables/useTableDownload'
import { useTableExplorer, type TableActionKind, type TableRef } from '@/composables/useTableExplorer'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { dropNamespace, dropTable, loadTable } from '@/lib/api/tables'
import { ApiError, failureText } from '@/lib/api/client'
import { formatCount } from '@/lib/formatCount'
import { allowedSteps } from '@/lib/tableSteps'
import { formatBinary, relativeTime } from '@/lib/utils'
import { Cable, Download, Ellipsis, Eraser, FileInput, Shrink, SquareTerminal, Table2, Tag, Trash2 } from '@lucide/vue'

// `revision`: counted up by the refresh of the page, which reads the tables again too.
const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null; revision?: number }>()

const realmNodes = useRealmNodes()
const explorer = useTableExplorer(toRef(props, 'bucket'), toRef(props, 'nodeId'))
const { state, error, namespaces, tables, partial } = explorer
watch(() => props.revision, () => void explorer.reload())

const nameOf = (table: TableRef) => `${table.namespace}.${table.table}`
// A list longer than one page can be searched by name.
const find = ref('')
const found = computed(() => {
  const words = tables.value.length > PAGE_MIN ? find.value.trim().toLowerCase() : ''
  return tables.value.filter((table) => nameOf(table).toLowerCase().includes(words))
})
const { page, pageSize, shown } = usePagedList(found)
watch(() => [props.bucket, props.nodeId], () => {
  page.value = 1
  find.value = ''
})
const factsOf = useTableFacts(toRef(props, 'bucket'), toRef(props, 'nodeId'), shown)
// Rows, size and last change as people read them; nothing until the node answered.
function shownFacts(table: TableRef) {
  const facts = factsOf(table)
  return facts && {
    rows: facts.rows === null ? 'Unknown' : formatCount(facts.rows),
    size: facts.bytes === null ? 'Unknown' : formatBinary(facts.bytes),
    changed: facts.changedMs === null ? 'Unknown' : relativeTime(new Date(facts.changedMs).toISOString()),
  }
}
const emptyNamespaces = computed(() => namespaces.value.filter((entry) => entry.tables?.length === 0).map((entry) => entry.name))
const unread = computed(() => namespaces.value.filter((entry) => entry.tables === null).map((entry) => `${entry.name}: ${entry.error ?? 'not read'}`))
const count = computed(() => (state.value === 'ready' && !partial.value ? formatCount(tables.value.length) : undefined))

// A step shows only when the session may write what it changes. Ingest and compact also need
// runs in effect for the group and an executor on the table's node; the node checks again.
const s3 = useS3()
watch(() => [props.groupId, props.nodeId], () => {
  if (props.groupId) void loadFeatures(props.groupId, props.nodeId)
}, { immediate: true })
const runs = computed(() => featureInEffect('runs', props.groupId, props.nodeId) === 'on')
const executor = computed(() => (realmNodes.nodeById(props.nodeId ?? realmNodes.localNodeId.value)?.executorKinds.length ?? 0) > 0)
const ACTIONS: Record<TableActionKind, { label: string; icon: Component }> = {
  ingest: { label: 'Ingest files', icon: FileInput },
  compact: { label: 'Compact', icon: Shrink },
  release: { label: 'Publish a release', icon: Tag },
  collect: { label: 'Collect unreferenced files', icon: Eraser },
}
function actionsFor(table: TableRef) {
  const writeTable = s3.canWrite(props.bucket, `_tables/${table.namespace}/${table.table}`, props.nodeId)
  const writeRelease = s3.canWrite(props.bucket, `_releases/${table.namespace}/${table.table}/`, props.nodeId)
  const groupWrite = s3.canWriteGroup(props.groupId, props.nodeId)
  return allowedSteps({ writeTable, writeRelease, groupWrite, runs: runs.value, executor: executor.value }).map((kind) => ({ kind, ...ACTIONS[kind] }))
}

const catalogOpen = ref(false)
const detailsOpen = ref(false)
const actionOpen = ref(false)
const actionKind = ref<TableActionKind>('ingest')
const target = ref<TableRef | null>(null)
const download = useTableDownload(toRef(props, 'bucket'), toRef(props, 'nodeId'))

// Importing writes below the catalog folder; a session that may not write there is not offered it.
const canImport = computed(() => s3.canWrite(props.bucket, '_tables/', props.nodeId))
const importOpen = ref(false)
const importMode = ref<'file' | 'empty'>('file')
const namespaceNames = computed(() => namespaces.value.map((entry) => entry.name))
function openImport(mode: 'file' | 'empty') {
  importMode.value = mode
  importOpen.value = true
}

// Another bucket, node or group closes every dialog, so none acts on a bucket no longer open.
watch(() => [props.bucket, props.nodeId, props.groupId], () => {
  catalogOpen.value = detailsOpen.value = actionOpen.value = queryOpen.value = importOpen.value = false
  target.value = null
  dropping.value = null
  seed.value = null
})

function openDetails(table: TableRef) {
  target.value = table
  detailsOpen.value = true
}
// A query opened for one table names it by its own name; the heading's query starts empty.
const queryOpen = ref(false)
const seed = ref<SqlSeed | null>(null)
function openQuery(table: TableRef | null) {
  seed.value = table ? { alias: /^[A-Za-z_][A-Za-z0-9_]*$/.test(table.table) ? table.table : 't1', source: { table: nameOf(table) } } : null
  queryOpen.value = true
}
function openAction(table: TableRef, kind: TableActionKind) {
  target.value = table
  actionKind.value = kind
  actionOpen.value = true
}

// Dropping a table or an empty namespace, sent once to the bucket's node after a confirmation.
const canDropTable = (table: TableRef) => s3.canWrite(props.bucket, `_tables/${table.namespace}/${table.table}`, props.nodeId)
const canDropNamespace = (name: string) => s3.canWrite(props.bucket, `_tables/${name}`, props.nodeId)
const dropping = ref<{ kind: 'table'; table: TableRef } | { kind: 'namespace'; name: string } | null>(null)
const dropBusy = ref(false)
const dropError = ref<string | null>(null)
const dropTitle = computed(() => (dropping.value?.kind === 'table' ? `Drop table ${nameOf(dropping.value.table)}` : `Drop namespace ${dropping.value?.name ?? ''}`))
const dropText = computed(() => (dropping.value?.kind === 'table'
  ? 'The table leaves the catalog. Its files are kept until the grace period ends; a release keeps the files it pins.'
  : 'The empty namespace leaves the catalog. The node refuses it while it holds a table.'))
function askDrop(next: NonNullable<typeof dropping.value>) {
  dropError.value = null
  dropping.value = next
  void readTableId()
}
const dropScope = () => `${props.bucket}|${props.nodeId ?? ''}|${sessionEpoch.value}`

// The table the drop names, read when it is asked: a table replaced since is refused, not dropped.
const tableId = ref<string | null>(null)
const tableIdBusy = ref(false)
const tableIdError = ref<string | null>(null)
let tableIdRun = 0
async function readTableId() {
  const asked = dropping.value
  const run = ++tableIdRun
  const scope = dropScope()
  const current = () => run === tableIdRun && dropping.value === asked && scope === dropScope()
  tableId.value = null
  tableIdError.value = null
  tableIdBusy.value = asked?.kind === 'table'
  if (asked?.kind !== 'table') return
  try {
    const client = await nodeClientReady(props.nodeId)
    if (!current()) return
    const id = (await loadTable(props.bucket, asked.table.namespace, asked.table.table, client)).metadata['table-uuid']
    if (!current()) return
    if (typeof id !== 'string' || !id) throw new Error('The catalog named no table id, so the table cannot be dropped safely.')
    tableId.value = id
  } catch (cause) {
    if (current()) tableIdError.value = failureText(cause)
  } finally {
    if (run === tableIdRun) tableIdBusy.value = false
  }
}

async function confirmDrop() {
  const asked = dropping.value
  const expected = tableId.value
  if (!asked || dropBusy.value || (asked.kind === 'table' && !expected)) return
  const scope = dropScope()
  const current = () => dropping.value === asked && scope === dropScope()
  dropBusy.value = true
  dropError.value = null
  try {
    const client = await nodeClientReady(props.nodeId)
    if (!current()) return
    if (asked.kind === 'table') await dropTable(props.bucket, asked.table.namespace, asked.table.table, client, expected!)
    else await dropNamespace(props.bucket, asked.name, client)
    if (!current()) return
    dropping.value = null
    void explorer.reload()
  } catch (cause) {
    if (!current()) return
    const replaced = asked.kind === 'table' && cause instanceof ApiError && cause.status === 409
    if (replaced) tableId.value = null
    dropError.value = replaced
      ? 'The table changed after you opened this, so it was not dropped. Close this and choose Drop again to check it.'
      : failureText(cause)
  } finally {
    dropBusy.value = false
  }
}
</script>

<template>
  <section aria-label="Tables">
    <SectionHeading title="Tables" :icon="Table2" :count="count || undefined">
      <template #actions>
        <Button v-if="canImport" size="sm" @click="openImport('file')"><FileInput class="size-4" /> Import</Button>
        <Button variant="outline" size="sm" class="max-sm:hidden" @click="openQuery(null)"><SquareTerminal class="size-4" /> Query</Button>
        <Button variant="outline" size="sm" class="max-sm:hidden" @click="catalogOpen = true"><Cable class="size-4" /> Connect</Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="icon-sm" class="sm:hidden" title="More actions" aria-label="More actions"><Ellipsis class="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem @click="openQuery(null)"><SquareTerminal class="size-4" /> Query</DropdownMenuItem>
            <DropdownMenuItem @click="catalogOpen = true"><Cable class="size-4" /> Connect</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </SectionHeading>

    <div class="surface overflow-hidden">
    <div v-if="tables.length > PAGE_MIN" class="border-b border-border-subtle px-5 py-2.5">
      <Input v-model="find" type="search" class="h-8 w-full sm:w-72" placeholder="Find a table" aria-label="Find a table" />
    </div>
    <Spinner v-if="state === 'loading' || state === 'idle'" show-label label="Reading the tables…" class="p-5" />
    <RefusalNote v-else-if="state === 'failed' && error" :message="error" class="m-5" />
    <template v-else>
      <EmptyState v-if="!tables.length && !partial" compact bare :icon="Table2" title="No tables">
        <Button v-if="canImport" variant="outline" size="sm" @click="openImport('empty')">New empty table</Button>
      </EmptyState>
      <div v-else-if="tables.length">
        <p class="type-label flex h-9 items-center gap-1 border-b border-border-subtle pl-5 pr-3 @max-[1100px]:hidden" aria-hidden="true">
          <span class="min-w-0 flex-1">Name</span><span class="w-24 text-right">Rows</span><span class="w-24 text-right">Size</span><span class="w-36 pl-6">Modified</span><span class="w-[68px]" />
        </p>
        <p v-if="!found.length" class="px-5 py-4 text-[13px] text-muted-foreground">No table matches {{ find.trim() }}</p>
        <ul class="divide-y divide-border-subtle">
          <li v-for="table in shown" :key="nameOf(table)" class="flex items-center gap-1 py-2.5 pl-5 pr-3 hover:bg-muted/40">
            <IconTile :icon="Table2" size="sm" class="mr-2" />
            <span class="min-w-0 flex-1">
              <button type="button" class="block max-w-full truncate text-left font-mono text-sm text-foreground hover:text-primary" :title="nameOf(table)" @click="openDetails(table)">
                {{ nameOf(table) }}
              </button>
              <span v-if="shownFacts(table)" class="hidden flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground @max-[1100px]:flex">
                <span>Rows {{ shownFacts(table)!.rows }}</span><span>Size {{ shownFacts(table)!.size }}</span><span>Modified {{ shownFacts(table)!.changed }}</span>
              </span>
            </span>
            <span class="flex shrink-0 gap-1 whitespace-nowrap text-[13px] tabular-nums text-muted-foreground @max-[1100px]:hidden">
              <span class="w-24 text-right">{{ shownFacts(table)?.rows }}</span>
              <span class="w-24 text-right">{{ shownFacts(table)?.size }}</span>
              <span class="w-36 pl-6">{{ shownFacts(table)?.changed }}</span>
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="outline" size="icon" class="h-8 w-8" :title="`Download ${nameOf(table)}`" :aria-label="`Download ${nameOf(table)}`" data-download>
                  <Download class="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Download as</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem v-for="choice in EXPORT_CHOICES" :key="choice.format" @click="download.download(table, choice.format)">{{ choice.label }}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="outline" size="icon" class="h-8 w-8" :title="`Actions for ${nameOf(table)}`" :aria-label="`Actions for ${nameOf(table)}`">
                  <Ellipsis class="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel class="max-w-[14rem] truncate font-mono">{{ nameOf(table) }}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem @click="openQuery(table)"><SquareTerminal class="h-4 w-4" /> Query</DropdownMenuItem>
                <DropdownMenuItem
                  v-for="action in actionsFor(table)"
                  :key="action.kind"
                  :class="action.kind === 'collect' ? 'text-destructive focus:text-destructive' : undefined"
                  @click="openAction(table, action.kind)"
                >
                  <component :is="action.icon" class="h-4 w-4" /> {{ action.label }}
                </DropdownMenuItem>
                <DropdownMenuItem v-if="canDropTable(table)" class="text-destructive focus:text-destructive" @click="askDrop({ kind: 'table', table })">
                  <Trash2 class="h-4 w-4" /> Drop table
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        </ul>
        <ListPager v-if="found.length > PAGE_MIN" v-model:page="page" v-model:page-size="pageSize" :total="found.length" :partial="partial" class="border-t border-border-subtle" />
      </div>
      <div v-if="emptyNamespaces.length" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle px-5 py-3 text-xs text-muted-foreground">
        <span>Namespaces without tables:</span>
        <span v-for="name in emptyNamespaces" :key="name" class="inline-flex items-center gap-1">
          <span class="font-mono text-foreground">{{ name }}</span>
          <Button v-if="canDropNamespace(name)" variant="ghost" size="sm" class="h-7 px-2 text-destructive" :aria-label="`Drop namespace ${name}`" @click="askDrop({ kind: 'namespace', name })">Drop</Button>
        </span>
      </div>
      <Notice v-if="unread.length" tone="warning" class="mx-5 my-3" title="Some namespaces unavailable. Tables may be missing." :lines="unread" />
      <Spinner v-if="download.downloading.value" show-label :label="`Preparing ${download.downloading.value} for download…`" class="mx-5 my-3" />
      <RefusalNote v-if="download.error.value" :message="download.error.value" class="mx-5 my-3" />
    </template>
    </div>
  </section>

  <ConfirmDialog
    :open="Boolean(dropping)"
    :title="dropTitle"
    :description="dropText"
    confirm-label="Drop"
    :busy="dropBusy"
    :blocked="dropping?.kind === 'table' && !tableId"
    :error="dropError"
    @update:open="(open: boolean) => { if (!open && !dropBusy) dropping = null }"
    @confirm="confirmDrop"
  >
    <Spinner v-if="tableIdBusy" show-label label="Reading the table…" />
    <div v-else-if="tableIdError" class="flex flex-wrap items-center gap-2">
      <Notice tone="error" class="min-w-0 flex-1">{{ tableIdError }}</Notice>
      <Button variant="outline" size="sm" @click="readTableId">Try again</Button>
    </div>
  </ConfirmDialog>
  <CatalogDialog v-model:open="catalogOpen" :bucket="bucket" :node-id="nodeId" />
  <SqlQueryDialog v-model:open="queryOpen" :bucket="bucket" :node-id="nodeId" :group-id="groupId" table-bucket :tables="tables" :seed="seed" />
  <TableImportDialog v-model:open="importOpen" :mode="importMode" :bucket="bucket" :node-id="nodeId" :namespaces="namespaceNames" :tables="tables" @done="explorer.reload()" />
  <TableDetailsDialog v-model:open="detailsOpen" :bucket="bucket" :node-id="nodeId" :target="target" />
  <TableActionDialog
    v-model:open="actionOpen"
    :kind="actionKind"
    :bucket="bucket"
    :node-id="nodeId"
    :group-id="groupId"
    :target="target"
    @done="explorer.reload()"
  />
</template>
