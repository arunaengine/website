<script setup lang="ts">
// One Iceberg table: what its current metadata says (schema, snapshots and their statistics),
// and its first rows, read from the current snapshot, an older snapshot or a release, which
// the Download menu saves as one file.
import { computed, ref, toRef, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Notice from '@/components/ui/Notice.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ResultGrid from '@/components/tables/ResultGrid.vue'
import { EXPORT_CHOICES, useTableDownload } from '@/composables/useTableDownload'
import { useTableDetails, type TableRef } from '@/composables/useTableExplorer'
import type { ExportFormat } from '@/lib/api/tables'
import { formatCount } from '@/lib/formatCount'
import { formatBytes, formatDateTime } from '@/lib/utils'
import { ChevronDown, Table2 } from '@lucide/vue'

const props = defineProps<{ open: boolean; bucket: string; nodeId: string | null; target: TableRef | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const details = useTableDetails(toRef(props, 'bucket'), toRef(props, 'nodeId'), toRef(props, 'target'), toRef(props, 'open'))
const metadata = computed(() => details.loaded.value?.metadata ?? null)
const current = computed(() => metadata.value?.snapshots?.find((snapshot) => snapshot['snapshot-id'] === metadata.value?.['current-snapshot-id']) ?? null)

// Statistics come from the current snapshot's summary; a value it does not name is left out.
const facts = computed(() => {
  const data = metadata.value
  if (!data) return []
  const summary = current.value?.summary ?? {}
  // Summary values are decimal text; a count stays exact text, so no digit is lost.
  const count = (key: string) => (/^\d+$/.test(summary[key] ?? '') ? summary[key] : null)
  const records = count('total-records')
  const files = count('total-data-files')
  const size = count('total-files-size')
  return [
    { label: 'Current snapshot', value: data['current-snapshot-id'] ?? 'None yet', mono: Boolean(data['current-snapshot-id']) },
    ...(data['last-updated-ms'] ? [{ label: 'Last changed', value: formatDateTime(data['last-updated-ms']) }] : []),
    ...(records !== null ? [{ label: 'Rows', value: formatCount(records) }] : []),
    ...(files !== null ? [{ label: 'Data files', value: formatCount(files) }] : []),
    ...(size !== null ? [{ label: 'Size', value: formatBytes(Number(size)) }] : []),
    { label: 'Format version', value: String(data['format-version']) },
    { label: 'Table id', value: data['table-uuid'], mono: true },
    { label: 'Location', value: data.location, mono: true },
  ]
})

const fields = computed(() => {
  const data = metadata.value
  const schema = data?.schemas?.find((entry) => entry['schema-id'] === data['current-schema-id']) ?? data?.schemas?.at(-1)
  return schema?.fields ?? []
})
const fieldPage = ref(1)
const fieldSize = ref(10)
const shownFields = computed(() => fields.value.slice((fieldPage.value - 1) * fieldSize.value, fieldPage.value * fieldSize.value))
const typeText = (type: unknown) => (typeof type === 'string' ? type : JSON.stringify(type))

// Refs name the snapshots their branches and tags point at.
const refsOf = (id: string) =>
  Object.entries(metadata.value?.refs ?? {}).filter(([, ref]) => ref['snapshot-id'] === id).map(([name]) => name).join(', ')
const snapshots = computed(() => [...(metadata.value?.snapshots ?? [])].sort((a, b) => b['timestamp-ms'] - a['timestamp-ms']))
const page = ref(1)
const pageSize = ref(10)
const shownSnapshots = computed(() => snapshots.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

// The sample reads the current snapshot unless another snapshot or a release is picked.
const source = ref<'current' | 'snapshot' | 'release'>('current')
const snapshotId = ref('')
const release = ref('')
const SOURCES = [
  { value: 'current', label: 'Current snapshot' },
  { value: 'snapshot', label: 'Another snapshot' },
  { value: 'release', label: 'A release' },
]
const snapshotOptions = computed(() => snapshots.value.map((snapshot) => ({ value: snapshot['snapshot-id'], label: `${snapshot['snapshot-id']}, ${formatDateTime(snapshot['timestamp-ms'])}` })))
const canSample = computed(() =>
  !details.sampling.value && (source.value === 'current' || (source.value === 'snapshot' ? Boolean(snapshotId.value) : Boolean(release.value.trim()))))

// The download reads what the rows are picked from: the current snapshot, a snapshot or a release.
const download = useTableDownload(toRef(props, 'bucket'), toRef(props, 'nodeId'))
const picked = () => (source.value === 'snapshot' ? { snapshotId: snapshotId.value } : source.value === 'release' ? { release: release.value.trim() } : {})
const canDownload = computed(() => !download.downloading.value && (source.value === 'current' || Boolean(source.value === 'snapshot' ? snapshotId.value : release.value.trim())))
function save(format: ExportFormat) {
  if (props.target && canDownload.value) void download.download(props.target, format, picked())
}

function sample(pickedSnapshot?: string) {
  if (pickedSnapshot) {
    source.value = 'snapshot'
    snapshotId.value = pickedSnapshot
  }
  if (!canSample.value) return
  void details.inspect(picked())
}

// A table opened again is read again, as tools may have committed to it meanwhile; the reads
// follow the open dialog, so a closed one shows no old rows when it opens again.
watch(() => [props.open, props.target], () => {
  page.value = 1
  fieldPage.value = 1
  source.value = 'current'
  snapshotId.value = ''
  release.value = ''
  download.reset()
})
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-4xl">
      <DialogHeader>
        <DialogTitle :icon="Table2" class="font-mono">{{ target ? `${target.namespace}.${target.table}` : '' }}</DialogTitle>
        <DialogDescription>Iceberg table in {{ bucket }}</DialogDescription>
      </DialogHeader>

      <Spinner v-if="!metadata && !details.loadError.value" show-label label="Reading the table…" />
      <RefusalNote v-else-if="details.loadError.value" :message="details.loadError.value" />
      <template v-else>
        <DetailList :items="facts" />

        <section class="min-w-0">
          <h3 class="type-label mb-1.5">Columns</h3>
          <div class="overflow-x-auto rounded-md border border-border">
            <table class="w-full text-left text-xs" aria-label="Columns">
              <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
                <tr><th scope="col" class="px-3 py-2 font-medium">Name</th><th scope="col" class="px-3 py-2 font-medium">Type</th><th scope="col" class="px-3 py-2 font-medium">Required</th></tr>
              </thead>
              <tbody>
                <tr v-for="field in shownFields" :key="field.id" class="border-b border-border-subtle last:border-0">
                  <td class="px-3 py-1.5 font-mono text-foreground">{{ field.name }}</td>
                  <td class="px-3 py-1.5 font-mono">{{ typeText(field.type) }}</td>
                  <td class="px-3 py-1.5">{{ field.required ? 'Yes' : 'No' }}</td>
                </tr>
              </tbody>
            </table>
            <ListPager v-if="fields.length > 10" v-model:page="fieldPage" v-model:page-size="fieldSize" :total="fields.length" class="border-t border-border-subtle" />
          </div>
        </section>

        <section class="min-w-0">
          <h3 class="type-label mb-1.5">Snapshots</h3>
          <p v-if="!snapshots.length" class="text-xs text-muted-foreground">No snapshot yet: the table has no rows.</p>
          <div v-else class="rounded-md border border-border">
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs" aria-label="Snapshots">
                <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
                  <tr>
                    <th scope="col" class="px-3 py-2 font-medium">Snapshot</th>
                    <th scope="col" class="px-3 py-2 font-medium">Committed</th>
                    <th scope="col" class="px-3 py-2 font-medium">Operation</th>
                    <th scope="col" class="px-3 py-2 text-right font-medium">Added rows</th>
                    <th scope="col" class="px-3 py-2 font-medium">Refs</th>
                    <th scope="col" class="px-3 py-2"><span class="sr-only">Sample</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="snapshot in shownSnapshots" :key="snapshot['snapshot-id']" class="border-b border-border-subtle last:border-0">
                    <td class="px-3 py-1.5 font-mono text-foreground">{{ snapshot['snapshot-id'] }}</td>
                    <td class="whitespace-nowrap px-3 py-1.5">{{ formatDateTime(snapshot['timestamp-ms']) }}</td>
                    <td class="px-3 py-1.5">{{ snapshot.summary?.operation ?? '' }}</td>
                    <td class="px-3 py-1.5 text-right tabular-nums">{{ snapshot.summary?.['added-records'] !== undefined ? formatCount(snapshot.summary['added-records']) : '' }}</td>
                    <td class="px-3 py-1.5 font-mono">{{ refsOf(snapshot['snapshot-id']) }}</td>
                    <td class="px-3 py-1.5 text-right">
                      <Button variant="ghost" size="sm" @click="sample(snapshot['snapshot-id'])">Sample</Button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ListPager v-if="snapshots.length > 10" v-model:page="page" v-model:page-size="pageSize" :total="snapshots.length" class="border-t border-border-subtle" />
          </div>
        </section>

        <section class="min-w-0 space-y-2">
          <h3 class="type-label">First rows</h3>
          <div class="flex flex-wrap items-end gap-2">
            <Select v-model="source" :options="SOURCES" aria-label="Rows from" class="w-48" />
            <SearchableSelect v-if="source === 'snapshot'" v-model="snapshotId" :options="snapshotOptions" placeholder="Pick a snapshot" aria-label="Snapshot" class="w-80" />
            <Input v-if="source === 'release'" v-model="release" placeholder="2026-11" aria-label="Release label" class="w-48" @keyup.enter="sample()" />
            <Button variant="outline" :disabled="!canSample" @click="sample()">{{ details.sampling.value ? 'Reading…' : 'Read rows' }}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="outline" :disabled="!canDownload">{{ download.downloading.value ? 'Preparing…' : 'Download' }}<ChevronDown class="h-3.5 w-3.5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem v-for="choice in EXPORT_CHOICES" :key="choice.format" @click="save(choice.format)">{{ choice.label }}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <RefusalNote v-if="download.error.value" :message="download.error.value" />
          <RefusalNote v-if="details.sampleError.value" :message="details.sampleError.value" />
          <template v-if="details.sample.value">
            <p class="text-xs text-muted-foreground">
              {{ formatCount(details.sample.value.row_count) }}&nbsp;rows of
              <span v-if="details.sampledFrom.value?.release">release <span class="font-mono">{{ details.sampledFrom.value.release }}</span></span>
              <span v-else-if="details.sample.value.snapshot_id">snapshot <span class="font-mono">{{ details.sample.value.snapshot_id }}</span></span>
              <span v-else>the current snapshot</span>
            </p>
            <Notice v-if="details.sample.value.truncated" tone="warning">The node cut the answer short.</Notice>
            <ResultGrid :columns="details.sample.value.columns" :rows="details.sample.value.rows" label="First rows" />
          </template>
        </section>
      </template>
    </DialogContent>
  </Dialog>
</template>
