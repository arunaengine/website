<script setup lang="ts">
// Beside the bucket list while no bucket is open: what each bucket of the group stores, largest
// first, and an upload that asks for its bucket next. A size its node did not report stays unknown.
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ListPager from '@/components/ui/ListPager.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useListedUsage } from '@/composables/useBucketUsage'
import type { DataManager } from '@/composables/useDataManager'
import { usePagedList } from '@/composables/usePagedList'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { collectDropFiles } from '@/lib/upload/dropEntries'
import { formatBytes } from '@/lib/utils'
import { Boxes, HardDrive, Package, Table2, Upload } from '@lucide/vue'

// `files`: how many files wait for a bucket; `canUpload`: the person may write in the group.
const props = defineProps<{ manager: DataManager; files: number; canUpload: boolean }>()
const emit = defineEmits<{ (e: 'files', files: File[]): void }>()

const { allBuckets: all, bucketNameFilter, openBucketOn, selectedGroupId, sidebarBuckets } = props.manager
const realmNodes = useRealmNodes()
const tables = useTableBuckets()
const usage = useListedUsage()

interface Row { bucket: string; nodeId: string | null; groupId: string }
const other = (id: string | null | undefined) => (id && !realmNodes.isLocalNode(id) ? id : null)
// The whole list, kept while a name is typed into the search beside it.
const buckets = ref<Row[]>([])
watch([all.hits, sidebarBuckets, all.needsName, bucketNameFilter], () => {
  if (bucketNameFilter.value.trim()) return
  buckets.value = all.needsName.value
    ? sidebarBuckets.value.map((entry) => ({ bucket: entry.bucket, nodeId: other(entry.nodeId), groupId: selectedGroupId.value }))
    : all.hits.value.filter((hit) => hit.group_id === selectedGroupId.value).map((hit) => ({ bucket: hit.bucket, nodeId: other(hit.node_id), groupId: hit.group_id }))
}, { immediate: true })
watch(buckets, (rows) => usage.ensure(rows), { immediate: true })

const rows = computed(() => buckets.value.map((row) => ({
  ...row,
  key: `${row.nodeId ?? ''}/${row.bucket}`,
  table: tables.kindOf(row.bucket, row.groupId, row.nodeId) === 'table',
  stored: usage.storedOf(row.bucket, row.nodeId),
  answered: usage.answered(row.bucket, row.nodeId),
})).sort((a, b) => Number(a.table) - Number(b.table) || (b.stored?.bytes ?? -1) - (a.stored?.bytes ?? -1) || a.bucket.localeCompare(b.bucket)))
const largest = computed(() => Math.max(1, ...rows.value.map((row) => row.stored?.bytes ?? 0)))
const { page, pageSize, shown, total, paged } = usePagedList(rows)

// The sum is the whole only when every bucket is listed and every node counted its own.
const sum = computed(() => {
  if (!rows.value.length || rows.value.some((row) => !row.answered)) return undefined
  const counted = rows.value.filter((row) => !row.table)
  const whole = !all.more.value && !all.failedNodes.value && counted.every((row) => row.stored?.complete)
  const text = formatBytes(counted.reduce((bytes, row) => bytes + (row.stored?.bytes ?? 0), 0))
  return whole ? text : `at least ${text}`
})
const sizeText = (row: (typeof rows.value)[number]) =>
  row.stored ? `${row.stored.complete ? '' : 'at least '}${formatBytes(row.stored.bytes)}` : 'Unknown'

const picker = ref<HTMLInputElement | null>(null)
const over = ref(false)
function picked(event: Event) {
  const input = event.target as HTMLInputElement
  emit('files', [...(input.files ?? [])])
  input.value = ''
}
async function dropped(event: DragEvent) {
  over.value = false
  emit('files', await collectDropFiles(event.dataTransfer))
}
</script>

<template>
  <div class="min-w-0 space-y-6 self-start">
    <section v-if="rows.length" aria-label="Storage">
      <SectionHeading title="Storage" :icon="HardDrive" :count="sum" />
      <div class="surface overflow-hidden py-2">
        <ul>
          <li v-for="row in shown" :key="row.key">
            <button
              type="button"
              class="mx-2 grid w-[calc(100%-1rem)] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-3 py-2.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring xl:grid-cols-[auto_minmax(0,16rem)_minmax(0,1fr)_7rem]"
              :aria-label="`Open ${row.bucket}`"
              @click="openBucketOn(row.bucket, row.nodeId)"
            >
              <component :is="row.table ? Table2 : Package" class="size-4 text-primary" aria-hidden="true" />
              <span class="truncate text-sm font-medium text-foreground" :title="row.bucket">{{ row.bucket }}</span>
              <span class="h-2 overflow-hidden rounded-full max-xl:order-last max-xl:col-span-2 max-xl:col-start-2" :class="row.table ? 'invisible' : 'bg-muted'" aria-hidden="true">
                <span v-if="row.stored?.bytes" class="block h-full min-w-1.5 rounded-full bg-mark-royal" :style="{ width: `${(row.stored.bytes / largest) * 100}%` }" />
              </span>
              <Skeleton v-if="!row.answered && !row.table" class="ml-auto h-3.5 w-14" />
              <span v-else class="text-right text-[13px] tabular-nums text-muted-foreground">{{ row.table ? 'Tables' : sizeText(row) }}</span>
            </button>
          </li>
        </ul>
        <ListPager v-if="paged" v-model:page="page" v-model:page-size="pageSize" :total="total" :partial="all.more.value" class="mt-2 border-t border-border-subtle" />
      </div>
    </section>

    <SectionSkeleton v-else-if="all.loading.value" :lines="4" />
    <EmptyState v-else :icon="Boxes" title="No buckets yet" />

    <section v-if="canUpload && rows.length" aria-label="Upload">
      <div v-if="files" class="surface-guide flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4" role="status">
        <IconTile :icon="Upload" />
        <p class="min-w-0 flex-1 basis-48 text-sm">
          <span class="block font-medium text-foreground">{{ files }} {{ files === 1 ? 'file' : 'files' }} ready</span>
          <span class="text-muted-foreground">Click the bucket to upload to</span>
        </p>
        <Button variant="outline" size="sm" @click="emit('files', [])">Cancel</Button>
      </div>
      <button
        v-else
        type="button"
        class="flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-card/50 px-5 py-6 text-center transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="over ? 'border-primary bg-primary/5' : ''"
        @click="picker?.click()"
        @dragover.prevent="over = true"
        @dragleave="over = false"
        @drop.prevent="dropped"
      >
        <IconTile :icon="Upload" />
        <span class="text-sm font-medium text-foreground">Upload files</span>
        <span class="text-[13px] text-muted-foreground">Drop files or folders, then pick a bucket</span>
      </button>
      <input ref="picker" type="file" multiple class="hidden" aria-hidden="true" tabindex="-1" @change="picked" />
    </section>
  </div>
</template>
