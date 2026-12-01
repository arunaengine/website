<script setup lang="ts">
// Which version a whole-file permanent delete acts on. It is the Versions tab
// listing reduced to a choice, and it defaults to the current version.
import Badge from '@/components/ui/Badge.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import ListPager from '@/components/ui/ListPager.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { usePagedList } from '@/composables/usePagedList'
import { s3ErrorMessage, useS3, type ObjectVersionList, type VersionCursor } from '@/composables/useS3'
import { versionStateLabel, type ObjectVersionEntry } from '@/lib/objectVersions'
import { stateVariant } from '@/lib/stateBadge'
import { formatBytes, relativeTime, truncateMiddle } from '@/lib/utils'
import { ref, watch } from 'vue'

const props = defineProps<{
  bucket: string
  objectKey: string
  nodeId: string | null
  selected: string | null
  disabled?: boolean
}>()
const emit = defineEmits<{ (e: 'select', entry: ObjectVersionEntry | null): void }>()

const s3 = useS3()
const versions = ref<ObjectVersionEntry[]>([])
// Where the next part of a long history starts; `unreachable` when more exist that no cursor reaches.
const next = ref<VersionCursor | null>(null)
const unreachable = ref(false)
const loading = ref(false)
const reading = ref(false)
const loadError = ref<string | null>(null)
const partError = ref<string | null>(null)
let loadSeq = 0
let followed = new Set<string>()
const { page, pageSize, total, pageCount, shown, paged } = usePagedList(versions)

// A cursor the node names a second time would read the same part again, so it ends the history.
function keepCursor(listed: ObjectVersionList) {
  const key = listed.next ? `${listed.next.keyMarker ?? ''}\n${listed.next.versionMarker ?? ''}` : null
  next.value = key && !followed.has(key) ? listed.next : null
  if (key) followed.add(key)
  unreachable.value = listed.truncated && !next.value
}

async function load() {
  const seq = ++loadSeq
  loading.value = true
  reading.value = false
  loadError.value = null
  partError.value = null
  followed = new Set()
  page.value = 1
  try {
    const listed = await s3.listObjectVersions(props.bucket, props.objectKey, props.nodeId)
    if (seq !== loadSeq) return
    versions.value = listed.versions
    keepCursor(listed)
    emit('select', listed.versions.find((entry) => entry.isLatest) ?? listed.versions[0] ?? null)
  } catch (caught) {
    if (seq !== loadSeq) return
    versions.value = []
    next.value = null
    unreachable.value = false
    loadError.value = s3ErrorMessage(caught)
    emit('select', null)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

// The next part is read once the person pages to the last version read so far.
async function readNext() {
  const from = next.value
  if (!from || reading.value) return
  const seq = loadSeq
  reading.value = true
  partError.value = null
  try {
    const listed = await s3.listObjectVersions(props.bucket, props.objectKey, props.nodeId, from)
    if (seq !== loadSeq) return
    versions.value = [...versions.value, ...listed.versions]
    keepCursor(listed)
  } catch (caught) {
    if (seq !== loadSeq) return
    partError.value = s3ErrorMessage(caught)
  } finally {
    if (seq === loadSeq) reading.value = false
  }
}
watch([page, pageCount, next], () => {
  if (page.value >= pageCount.value && next.value && !partError.value) void readNext()
})

watch(
  () => [props.bucket, props.objectKey, props.nodeId],
  () => void load(),
  { immediate: true },
)
</script>

<template>
  <div class="space-y-2 rounded-md border border-border px-3 py-2">
    <p class="font-medium text-foreground">Which version</p>
    <Spinner v-if="loading" show-label label="Loading versions…" class="py-2" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <p v-else-if="!versions.length" class="text-muted-foreground">
      This node holds no version of this file.
    </p>
    <fieldset v-else class="space-y-1" :disabled="props.disabled">
      <label
        v-for="entry in shown"
        :key="entry.versionId"
        class="flex cursor-pointer flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5"
      >
        <input
          type="radio"
          class="accent-primary"
          name="deletion-version"
          :value="entry.versionId"
          :checked="props.selected === entry.versionId"
          @change="emit('select', entry)"
        />
        <Badge :variant="stateVariant(versionStateLabel(entry))" size="sm">
          {{ versionStateLabel(entry) }}
        </Badge>
        <span class="hash" :title="entry.versionId">{{ truncateMiddle(entry.versionId, 8, 6) }}</span>
        <span class="text-muted-foreground">
          {{ entry.lastModified ? relativeTime(entry.lastModified.toISOString()) : 'unknown date' }}
        </span>
        <span class="font-mono text-muted-foreground">
          {{ entry.deleteMarker || entry.size === undefined ? '-' : formatBytes(entry.size) }}
        </span>
      </label>
    </fieldset>
    <ListPager v-if="paged && !loading && !loadError" v-model:page="page" v-model:page-size="pageSize" :total="total" :partial="Boolean(next)" />
    <Spinner v-if="reading" show-label label="Loading versions…" class="py-2" />
    <ErrorPanel v-if="partError" :message="partError" @retry="readNext" />
    <p v-if="unreachable" class="text-muted-foreground">
      More versions exist, but the node did not say where they continue.
    </p>
  </div>
</template>
