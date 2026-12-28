<script setup lang="ts">
// Every version and delete marker of one file, newest first. Versioning is
// always on, so this is the only place where a single version can be restored,
// promoted or removed; the object row itself only ever writes a delete marker.
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import IconButton from '@/components/ui/IconButton.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { S3ContextMismatchError, S3SessionUnavailableError, useS3, s3ErrorMessage, type VersionCursor } from '@/composables/useS3'
import { isReleaseCrate, type BucketKind } from '@/lib/api/tables'
import { deletionOptions, type DeletionOptionId } from '@/lib/deletion/options'
import type { DeleteRequest } from '@/lib/deletion/request'
import { versionStateLabel, type ObjectVersionEntry } from '@/lib/objectVersions'
import { stateVariant } from '@/lib/stateBadge'
import { formatBytes, relativeTime, truncateMiddle } from '@/lib/utils'
import { computed, ref, watch } from 'vue'
import { Download, Eye, Trash2, Undo2 } from '@lucide/vue'

const props = defineProps<{
  active: boolean
  bucket: string
  objectKey: string
  nodeId?: string | null
  /** Bumped by the parent after a deletion so the list reloads. */
  revision?: number
  /** The bucket's kind where the caller knows it; null while its node has not named it. */
  bucketKind?: BucketKind | null
  /** The bucket is known to be stored on several nodes. */
  distributed?: boolean
}>()
const emit = defineEmits<{
  (e: 'delete', request: DeleteRequest): void
  (e: 'preview', versionId: string, size?: number): void
  (e: 'changed'): void
}>()

const s3 = useS3()
const versions = ref<ObjectVersionEntry[]>([])
const truncated = ref(false)
// A long history is read in parts: starts[i] is where part i begins, part 0 at the newest version.
const starts = ref<VersionCursor[]>([{}])
const part = ref(0)
const nextStart = ref<VersionCursor | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
const actionError = ref<string | null>(null)
const restoringId = ref<string | null>(null)
let loadSeq = 0
// A deep link may ask before the session of the bucket's node is open: it spins while an
// activation runs, shows the error otherwise, and asks again once a context opens.
let sessionMissing = false
let waitingSession = false

// Versions list through the bucket's node; only purging needs the owner node itself.
const remote = computed(() => Boolean(props.nodeId))
const canWrite = computed(() => s3.canWrite(props.bucket, props.objectKey, props.nodeId ?? null))
const headIsMarker = computed(() => versions.value.find((entry) => entry.isLatest)?.deleteMarker ?? false)

async function load(index = part.value) {
  if (!props.objectKey) return
  const seq = ++loadSeq
  loading.value = true
  loadError.value = null
  sessionMissing = false
  waitingSession = false
  try {
    const page = await s3.listObjectVersions(props.bucket, props.objectKey, props.nodeId ?? null, starts.value[index])
    if (seq !== loadSeq) return
    versions.value = page.versions
    truncated.value = page.truncated
    nextStart.value = page.next
    part.value = index
  } catch (err) {
    if (seq !== loadSeq) return
    versions.value = []
    sessionMissing = err instanceof S3ContextMismatchError || err instanceof S3SessionUnavailableError
    waitingSession = sessionMissing && s3.activations.value > 0
    if (!waitingSession) loadError.value = s3ErrorMessage(err)
  } finally {
    if (seq === loadSeq && !waitingSession) loading.value = false
  }
}
watch(() => s3.activeContext.value, () => {
  if (sessionMissing && props.active) void load()
})
// An activation that ended without a new context leaves the error to show.
watch(() => s3.activations.value, (count) => {
  if (!count && waitingSession && props.active) void load()
})

watch(
  () => [props.active, props.bucket, props.objectKey, props.nodeId, props.revision],
  () => {
    starts.value = [{}]
    nextStart.value = null
    if (props.active) void load(0)
  },
  { immediate: true },
)

function target(entry: ObjectVersionEntry, option: DeletionOptionId): DeleteRequest {
  return {
    option,
    kind: entry.deleteMarker ? 'marker' : 'version',
    bucket: props.bucket,
    nodeId: props.nodeId ?? null,
    key: props.objectKey,
    versionId: entry.versionId,
    isCurrent: entry.isLatest,
    headState: headIsMarker.value ? 'marker' : 'live',
    bytes: entry.size,
    ...(props.bucketKind === 'table' ? { tableBucket: true } : {}),
  }
}

// A table bucket's files change only through its catalog; its node deletes a release crate by
// exact version and nothing else. A bucket of no known kind offers no change at all.
function rowOptions(entry: ObjectVersionEntry) {
  if (props.bucketKind === null) return []
  const options = deletionOptions({
    kind: entry.deleteMarker ? 'marker' : 'version',
    isCurrent: entry.isLatest,
    bytes: entry.size,
    permissions: { canWrite: canWrite.value, canPurge: null },
    remote: remote.value,
    distributed: props.distributed,
  })
  if (props.bucketKind !== 'table') return options
  return !entry.deleteMarker && isReleaseCrate(props.objectKey) ? options.filter((option) => option.id === 'delete-version') : []
}

function option(entry: ObjectVersionEntry, id: string) {
  return rowOptions(entry).find((candidate) => candidate.id === id) ?? null
}

async function download(entry: ObjectVersionEntry) {
  actionError.value = null
  try {
    const name = props.objectKey.split('/').pop() || props.objectKey
    const url = await s3.downloadUrl(
      props.bucket,
      props.objectKey,
      props.nodeId ?? null,
      entry.versionId,
      name,
    )
    // Clicked inside the document: a detached anchor is ignored by some
    // browsers, and the name travels in the response's Content-Disposition.
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.rel = 'noopener'
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
  } catch (err) {
    actionError.value = s3ErrorMessage(err)
  }
}

// Restoring is one call: deleting the delete marker moves the head back to the
// newest stored version, so it needs no confirmation.
function older() {
  if (!nextStart.value || loading.value) return
  starts.value = [...starts.value.slice(0, part.value + 1), nextStart.value]
  void load(part.value + 1)
}

async function restore(entry: ObjectVersionEntry) {
  if (!canWrite.value) return
  restoringId.value = entry.versionId
  actionError.value = null
  try {
    await s3.deleteObjectVersion(props.bucket, props.objectKey, entry.versionId, props.nodeId ?? null)
    await load()
    emit('changed')
  } catch (err) {
    actionError.value = s3ErrorMessage(err)
  } finally {
    restoringId.value = null
  }
}
</script>

<template>
  <div class="space-y-3">
    <p class="text-xs text-muted-foreground">
      Every write keeps the previous version.
      <template v-if="!props.distributed">A delete marker is the version a plain Delete writes: removing it makes the file current again.</template>
    </p>

    <Spinner v-if="loading && !versions.length" show-label label="Loading versions…" class="py-6" />
    <ErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <EmptyState v-else-if="!versions.length" compact title="This node holds no version of this file." />

    <ul v-else class="space-y-1">
      <li
        v-for="entry in versions"
        :key="entry.versionId"
        class="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-xs"
      >
        <Badge :variant="stateVariant(versionStateLabel(entry))" size="sm">{{ versionStateLabel(entry) }}</Badge>
        <span class="hash" :title="entry.versionId">{{ truncateMiddle(entry.versionId, 8, 6) }}</span>
        <CopyButton :value="entry.versionId" label="Copy version id" />
        <span class="text-muted-foreground">
          {{ entry.lastModified ? relativeTime(entry.lastModified.toISOString()) : 'unknown date' }}
        </span>
        <span class="font-mono text-muted-foreground">
          {{ entry.deleteMarker || entry.size === undefined ? '-' : formatBytes(entry.size) }}
        </span>
        <span class="flex flex-1 items-center justify-end gap-1">
          <template v-if="!entry.deleteMarker">
            <IconButton label="Preview this version" @click="emit('preview', entry.versionId, entry.size)">
              <Eye class="size-3.5" />
            </IconButton>
            <IconButton label="Download this version" @click="download(entry)">
              <Download class="size-3.5" />
            </IconButton>
          </template>
          <Spinner v-if="restoringId === entry.versionId" label="Restoring the file" />
          <Button
            v-if="option(entry, 'restore')"
            variant="outline"
            size="sm"
            :disabled="Boolean(option(entry, 'restore')?.disabledReason) || restoringId !== null"
            :title="option(entry, 'restore')?.disabledReason ?? option(entry, 'restore')?.description"
            @click="restore(entry)"
          >
            <Undo2 class="size-3.5" /> Restore
          </Button>
          <Button
            v-if="option(entry, 'make-current')"
            variant="outline"
            size="sm"
            :disabled="Boolean(option(entry, 'make-current')?.disabledReason)"
            :title="option(entry, 'make-current')?.description"
            @click="emit('delete', target(entry, 'make-current'))"
          >
            Make current
          </Button>
          <IconButton
            v-if="option(entry, 'delete-version')"
            label="Delete this version…"
            class="text-destructive hover:text-destructive"
            :disabled-reason="option(entry, 'delete-version')?.disabledReason ?? null"
            @click="emit('delete', target(entry, 'delete-version'))"
          >
            <Trash2 class="size-3.5" />
          </IconButton>
        </span>
      </li>
    </ul>

    <div v-if="truncated || part > 0" class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-version-pages>
      <span v-if="truncated && !nextStart">More versions exist, but the node did not say where they continue.</span>
      <span v-else>Versions, part {{ part + 1 }}</span>
      <Button v-if="part > 0" variant="outline" size="sm" :disabled="loading" @click="load(part - 1)">Newer versions</Button>
      <Button v-if="nextStart" variant="outline" size="sm" :disabled="loading" @click="older">Older versions</Button>
    </div>
    <Notice v-if="actionError" tone="error">{{ actionError }}</Notice>
    <p v-if="!canWrite" class="text-xs text-muted-foreground">
      This session is read-only for this file, so its versions cannot be changed.
    </p>
  </div>
</template>
