<script setup lang="ts">
// The one delete dialog. It names the target, asks lib/deletion/options which
// outcomes apply, shows what each one touches, and performs exactly the call
// the chosen outcome names. Nothing else in the Data views deletes.
import { Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import RefusalNote from '@/components/ui/RefusalNote.vue'
import DeletionImpact from '@/components/data/deletion/DeletionImpact.vue'
import DeletionOutcome from '@/components/data/deletion/DeletionOutcome.vue'
import PermanentDeleteImpact from '@/components/data/deletion/PermanentDeleteImpact.vue'
import PurgeProgress from '@/components/data/deletion/PurgeProgress.vue'
import JobProgress from '@/components/storage/JobProgress.vue'
import VersionPicker from '@/components/data/deletion/VersionPicker.vue'
import { useDeletionPreflight } from '@/components/data/deletion/useDeletionPreflight'
import { usePurgeJob } from '@/components/data/deletion/usePurgeJob'
import {
  MAX_SELECTION_PURGE,
  prefixDeleteFailure,
  useSelectionDelete,
} from '@/components/data/deletion/useSelectionDelete'
import { removeBucket } from '@/components/groups/bucketRemoval'
import { ApiError, failureText, getBucketDistribution, getDeleteImpact, type DeleteImpact, type DeleteScope } from '@/lib/api'
import { organizeError, type ProgressJob } from '@/lib/organize'
import { nodeApiBase } from '@/composables/s3/endpoints'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { isUnsupportedEndpoint, useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useTableBuckets } from '@/composables/useTableBuckets'
import { useStagingReferences } from '@/composables/useStagingReferences'
import { s3ErrorMessage, useS3 } from '@/composables/useS3'
import { deletionOptions, type DeletionOption } from '@/lib/deletion/options'
import { isReleaseCrate, listNamespaces } from '@/lib/api/tables'
import {
  requestLabel,
  requestName,
  requestNoun,
  requestScope,
  selectionIds,
  type DeleteRequest,
  type DeletionResult,
} from '@/lib/deletion/request'
import {
  createStoragePurgeOperation,
  getStorageDeletionPreflight,
  isStorageDeletionNotFound,
  isTerminalStoragePurgeJob,
  storageDeletionErrorMessage,
  type StorageDeletionPreflight,
  type StoragePurgeOperation,
} from '@/lib/storageDeletion'
import { versionStateLabel, type ObjectVersionEntry } from '@/lib/objectVersions'
import { formatBinary, relativeTime } from '@/lib/utils'
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

const props = defineProps<{ request: DeleteRequest | null; syncApplies?: boolean; distributed?: boolean }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'completed', result: DeletionResult): void
}>()

const s3 = useS3()
const { writesDisabled } = useConnectivity()
const { apiBaseUrl, authToken, sessionEpoch } = useAruna()
const realmNodes = useRealmNodes()
const preflightState = useDeletionPreflight()
const purge = usePurgeJob()
const selection = useSelectionDelete()

const preflight = ref<StorageDeletionPreflight | null>(null)
const preflightBusy = ref(false)
// Why the preflight could not be read; the permanent delete then says so instead of "Checking".
const preflightError = ref<string | null>(null)
// What a permanent delete removes in storage too; null when the node cannot say.
const impact = ref<DeleteImpact | null>(null)
const impactScope = ref<DeleteScope | null>(null)
// pending: asked; failed: could not be read; missing: this node has no storage deletion.
const impactState = ref<'idle' | 'pending' | 'failed' | 'missing' | 'ready'>('idle')
// The node's own sentence for a failed check; a live table namespace also links to Tables.
const impactError = ref<string | null>(null)
const impactTables = ref(false)
const remaining = ref<StorageDeletionPreflight | null>(null)
const remainingBusy = ref(false)
const remainingMissing = ref(false)
const remainingError = ref<string | null>(null)
const selectedId = ref<string | null>(null)
const typedName = ref('')
const busy = ref(false)
const finished = ref(false)
const error = ref<string | null>(null)
const pickedVersion = ref<ObjectVersionEntry | null>(null)
// A deletion whose end is not known. A retry asks for it again under its key, so a file uploaded since stays.
let uncertain: { plan: string; operation: StoragePurgeOperation } | null = null
let requestId = 0

const request = computed(() => props.request)
const scope = computed(() => (request.value ? requestScope(request.value) : null))
const keys = computed(() => request.value?.keys ?? [])
const prefixes = computed(() => request.value?.prefixes ?? [])
// Objects first, then folder prefixes: one id list for the whole selection.
const ids = computed(() => (request.value ? selectionIds(request.value) : []))
const isSelection = computed(() => request.value?.kind === 'selection')
// A bucket on another node is deleted through that node's API, which decides.
const remoteBucket = computed(() => request.value?.kind === 'bucket' && request.value.nodeId !== null)
// A table bucket, or one this S3 session may not delete whole, goes through the node's purge job,
// which also drops the empty bucket; the node's preflight decides who may run it.
const restBucket = computed(() => {
  const current = request.value
  if (current?.kind !== 'bucket' || remoteBucket.value) return false
  return isTableBucket.value || !s3.canDeletePrefix(current.bucket, '', current.nodeId)
})

const sourceBucket = computed(() => request.value?.bucket ?? '')
const sourceEnabled = computed(() => Boolean(request.value) && request.value?.nodeId === null)
const sourceReferences = useStagingReferences(sourceBucket, sourceEnabled)
const sourceCount = computed(() => {
  const current = request.value
  if (!current) return 0
  return sourceReferences.entries.value.filter((entry) => {
    if (!entry.referenced) return false
    if (current.kind === 'folder') return entry.key.startsWith(current.key ?? '')
    if (current.kind === 'selection') {
      return (
        keys.value.includes(entry.key) ||
        prefixes.value.some((prefix) => entry.key.startsWith(prefix))
      )
    }
    if (current.kind === 'bucket') return true
    return entry.key === current.key
  }).length
})

const canWrite = computed(() => {
  const current = request.value
  if (!current) return false
  if (current.kind === 'folder') return s3.canDeletePrefix(current.bucket, current.key ?? '', current.nodeId)
  if (current.kind === 'bucket') {
    if (remoteBucket.value) return true
    return restBucket.value ? apiClient() !== null : s3.canDeletePrefix(current.bucket, '', current.nodeId)
  }
  if (current.kind === 'selection') {
    return (
      keys.value.every((key) => s3.canWrite(current.bucket, key, current.nodeId)) &&
      prefixes.value.every((prefix) => s3.canDeletePrefix(current.bucket, prefix, current.nodeId))
    )
  }
  return s3.canWrite(current.bucket, current.key ?? '', current.nodeId)
})

// One job runs per selected entry, so a very large selection is better deleted as a folder.
const tooMany = computed(() => isSelection.value && ids.value.length > MAX_SELECTION_PURGE)

const canPurge = computed<boolean | null>(() => {
  if (isSelection.value) {
    if (tooMany.value) return false
    if (selectedId.value !== 'delete-permanently') return null
    if (selection.scopesBusy.value || !selection.scopes.value.length) return null
    return selection.purgeReady(ids.value)
  }
  if (preflightBusy.value) return null
  return preflight.value ? preflight.value.permissions.purge : null
})

const counts = computed(() =>
  preflight.value
    ? {
        currentHeads: preflight.value.counts.current_heads,
        noncurrentVersions: preflight.value.counts.noncurrent_versions,
        deleteMarkers: preflight.value.counts.delete_markers,
        openMultipartUploads: preflight.value.counts.open_multipart_uploads,
        complete: preflight.value.counts.complete,
      }
    : null,
)

// Inside a table bucket its node takes only the delete of a release crate's exact version.
const tableDeleteAllowed = (current: DeleteRequest, option: DeletionOption | null) =>
  current.kind === 'bucket' || !current.tableBucket || (option?.id === 'delete-version' && Boolean(current.versionId) && isReleaseCrate(current.key ?? ''))

const nodeName = computed(() =>
  request.value?.nodeId ? realmNodes.displayName(request.value.nodeId) : realmNodes.displayName(realmNodes.localNodeId.value),
)
const options = computed<DeletionOption[]>(() => {
  const current = request.value
  if (!current) return []
  return deletionOptions({
    kind: current.kind,
    headState: current.headState,
    isCurrent: current.isCurrent,
    bytes: current.bytes,
    // A remote or REST bucket always confirms a full purge; its node does not refuse new data.
    counts: remoteBucket.value || restBucket.value ? null : counts.value,
    permissions: { canWrite: canWrite.value, canPurge: canPurge.value, purgeError: isSelection.value ? null : preflightError.value },
    // The open session of the bucket's node names its API, which runs the purge there.
    remote: current.nodeId !== null && !remoteBucket.value && !apiClient(),
    distributed: props.distributed,
    selectionCount: ids.value.length,
  }).filter((option) => tableDeleteAllowed(current, option)).map((option) =>
    // The namespaces also explain a preflight that is still out or was refused.
    current.kind === 'bucket' && liveNamespaces.value.length && (!option.disabledReason || (canWrite.value && canPurge.value === null && Boolean(apiClient())))
      ? { ...option, disabledReason: `The bucket still holds the table namespaces ${liveNamespaces.value.join(', ')}. Drop them under Tables first.` }
      : option)
})

// Namespaces a table bucket still holds; see the read below.
const liveNamespaces = ref<string[]>([])

// Permanent deletion is left out once the node said this session may not run it and another outcome is open.
const offered = computed(() => {
  const open = options.value.filter((option) => !option.disabledReason)
  return canPurge.value === false && open.length ? open : options.value
})

const selected = computed(
  () => options.value.find((option) => option.id === selectedId.value) ?? options.value[0] ?? null,
)

// The heading follows the chosen outcome: not every outcome is a delete.
const title = computed(() => {
  const current = request.value
  if (!current) return 'Delete'
  if (selected.value?.id === 'make-current') return 'Make this version current'
  if (selected.value?.id === 'restore') return 'Restore this file'
  return `Delete ${requestNoun(current)}`
})
// A selection has no single name, so the bucket name is the one to type.
const typedTarget = computed(() =>
  request.value ? (isSelection.value ? request.value.bucket : requestName(request.value)) : '',
)
const typedOk = computed(
  () => selected.value?.tier !== 'typed-name' || typedName.value.trim() === typedTarget.value,
)
// A deleted file still takes its space, which the reversible choice says below its name.
const quotaNote = computed(() => {
  const bytes = request.value?.bytes
  return bytes === undefined
    ? 'Keeps its part of the quota'
    : `Still uses ${formatBinary(bytes)} of the quota`
})
// Red is for what nothing brings back; a file that can be restored is moved with an ordinary button.
const danger = computed(() => selected.value?.irreversible ?? true)
// A whole file names no version, so this outcome asks for one before it runs.
const picksVersion = computed(
  () => selected.value?.id === 'delete-version' && !request.value?.versionId,
)
const targetVersionId = computed(
  () => request.value?.versionId ?? (picksVersion.value ? pickedVersion.value?.versionId : null) ?? null,
)
const versionDetails = computed(() => {
  const current = request.value
  if (!current) return []
  if (current.kind === 'version' || current.kind === 'marker') {
    return [
      { label: 'Version', value: current.versionId ?? '' },
      {
        label: 'State',
        value:
          current.kind === 'marker' ? 'Delete marker' : current.isCurrent ? 'Current' : 'Older',
      },
      ...(current.bytes === undefined ? [] : [{ label: 'Size', value: formatBinary(current.bytes) }]),
    ]
  }
  const picked = picksVersion.value ? pickedVersion.value : null
  if (!picked) return []
  return [
    { label: 'Version', value: picked.versionId },
    { label: 'State', value: versionStateLabel(picked) },
    ...(picked.size === undefined ? [] : [{ label: 'Size', value: formatBinary(picked.size) }]),
    ...(picked.lastModified
      ? [{ label: 'Written', value: relativeTime(picked.lastModified.toISOString()) }]
      : []),
  ]
})
// What removing exactly this version does to the head pointer.
const versionConsequence = computed(() => {
  const current = request.value
  if (!current || selected.value?.id !== 'delete-version') return null
  const picked = picksVersion.value ? pickedVersion.value : null
  if (picksVersion.value && !picked) return null
  const marker = picked ? picked.deleteMarker : current.kind === 'marker'
  const head = picked ? picked.isLatest : Boolean(current.isCurrent)
  if (marker && head) {
    return 'Removing this mark restores the version below it.'
  }
  if (head) return 'The version before it becomes current, or the file is gone.'
  return 'Removing this older version leaves the current one unchanged.'
})

function apiClient() {
  const nodeId = request.value?.nodeId ?? null
  const base = remoteBucket.value && nodeId
    ? nodeApiBase(nodeId)
    : preflightState.permanentDeleteApiBase(nodeId) ?? (request.value?.kind === 'bucket' ? apiBaseUrl.value || null : null)
  return base ? { baseUrl: base, token: authToken.value || undefined } : null
}

function reset() {
  ++requestId
  preflight.value = null
  impact.value = null
  impactScope.value = null
  impactState.value = 'idle'
  impactError.value = null
  impactTables.value = false
  preflightBusy.value = false
  preflightError.value = null
  remaining.value = null
  remainingBusy.value = false
  remainingMissing.value = false
  remainingError.value = null
  selectedId.value = null
  typedName.value = ''
  pickedVersion.value = null
  busy.value = false
  controlling.value = false
  finished.value = false
  error.value = null
  uncertain = null
  purge.reset()
  selection.reset()
  preflightState.resetBacklinkPreflightState()
}

function close() {
  if (busy.value) return
  reset()
  emit('close')
}

async function loadPreflight() {
  const target = scope.value
  const client = apiClient()
  // A remote node's API is not reachable from here; the options say so.
  if (!target || !client) return
  const id = requestId
  preflightBusy.value = true
  try {
    const response = await getStorageDeletionPreflight(target, client)
    if (id !== requestId) return
    preflight.value = response
  } catch (caught) {
    if (id !== requestId) return
    preflightError.value = storageDeletionErrorMessage(caught)
  } finally {
    if (id === requestId) preflightBusy.value = false
  }
}

// The running delete as the shared progress box shows it, with Pause and Abort.
const purgeJob = computed<ProgressJob | null>(() => {
  const status = purge.status.value
  if (!status || isTerminalStoragePurgeJob(status.state)) return null
  const total = purge.progress.value?.total
  return {
    kind: 'purge',
    state: purge.paused.value || status.state === 'paused' ? 'paused' : 'running',
    done: purge.progress.value?.current ?? 0,
    total: total ?? 0,
    counted: total !== undefined,
    skipped: 0,
    failed: 0,
    controls: true,
  }
})

// One bar for the whole selection: every finished entry counts, whatever its result.
const selectionJob = computed<ProgressJob | null>(() => {
  if (!busy.value || !isSelection.value || selected.value?.id !== 'delete-permanently') return null
  const result = selection.outcome.value
  const finishedCount = result ? result.committed.length + result.failed.length + result.unknown.length : 0
  return {
    kind: 'purge',
    state: selection.paused.value ? 'paused' : 'running',
    done: finishedCount,
    total: ids.value.length,
    counted: true,
    skipped: 0,
    failed: result?.failed.length ?? 0,
    controls: !selection.starting.value,
  }
})

// A Pause, Resume or Abort of the running delete is on its way.
const controlling = ref(false)

async function controlPurge(action: 'pause' | 'resume' | 'abort') {
  const client = apiClient()
  if (!client || writesDisabled.value || controlling.value) return
  const id = requestId
  controlling.value = true
  try {
    if (isSelection.value) await selection.controlAll(action, client)
    else await purge.control(action, client)
  } catch (caught) {
    if (id === requestId) error.value = organizeError(caught)
  } finally {
    if (id === requestId) controlling.value = false
  }
}

// The answer counts only for the outcome that asked: another outcome clears it.
async function loadImpact() {
  const target = scope.value
  const client = apiClient()
  if (!target || !client) {
    impactState.value = 'missing'
    return
  }
  const id = requestId
  const key = outcomeKey.value
  impact.value = null
  impactState.value = 'pending'
  impactError.value = null
  impactTables.value = false
  const kind = target.kind === 'prefix' ? 'folder' : target.kind
  const path = target.kind === 'file' ? target.key : target.kind === 'prefix' ? target.prefix : ''
  const asked = { kind, bucket: target.bucket, key: path } as const
  try {
    const found = await getDeleteImpact(asked, client)
    if (id !== requestId || key !== outcomeKey.value) return
    impactScope.value = asked
    impact.value = found
    impactState.value = 'ready'
  } catch (caught) {
    if (id !== requestId || key !== outcomeKey.value) return
    impactState.value = isUnsupportedEndpoint(caught) ? 'missing' : 'failed'
    impactError.value = failureText(caught)
    impactTables.value = caught instanceof ApiError && caught.status === 409 && caught.code === 'table_bucket'
  }
}

function loadBacklinks(operation: 'latest_version_tombstone' | 'all_versions_purge') {
  const current = request.value
  if (!current) return
  if (current.kind === 'selection') {
    void preflightState.loadBulkBacklinkPreflight(
      {
        bucket: current.bucket,
        nodeId: current.nodeId,
        keys: keys.value,
        prefixes: prefixes.value,
      },
      operation,
    )
    return
  }
  const target = scope.value
  if (target) {
    void preflightState.loadBacklinkPreflight(target, operation, current.nodeId, apiClient()?.baseUrl)
  }
}

watch(
  request,
  (current) => {
    reset()
    if (!current) return
    selectedId.value = current.option ?? null
    void loadPreflight()
  },
  { immediate: true },
)

// A table bucket with a namespace refuses a whole-bucket delete; the dialog asks first and says
// so. An ordinary bucket has no catalog, so its namespaces are never asked for.
const tableBuckets = useTableBuckets()
const bucketGroup = (current: DeleteRequest) => current.groupId ?? activeGroupId.value
const isTableBucket = computed(() => {
  const current = request.value
  if (current?.kind !== 'bucket') return false
  return Boolean(current.tableBucket) || tableBuckets.kindOf(current.bucket, bucketGroup(current), current.nodeId) === 'table'
})
watch(request, (current) => {
  if (current?.kind === 'bucket') tableBuckets.ensureBucket(current.bucket, bucketGroup(current), current.nodeId)
}, { immediate: true })
watch([request, isTableBucket], ([current, table]) => {
  liveNamespaces.value = []
  if (current?.kind !== 'bucket' || !table) return
  const client = apiClient() ?? {}
  void listNamespaces(current.bucket, client).then((names) => {
    if (request.value === current && isTableBucket.value) liveNamespaces.value = names
  }, () => {})
}, { immediate: true })

// One stable key per target and chosen outcome: the reference question follows
// the outcome, and a selection purge needs its per-key preflights first.
const outcomeKey = computed(() => {
  const current = request.value
  if (!current) return ''
  return [
    current.kind,
    current.bucket,
    current.key ?? '',
    current.versionId ?? '',
    ids.value.length,
    selected.value?.id ?? '',
  ].join('\n')
})

watch(
  outcomeKey,
  (key) => {
    const current = request.value
    const id = selected.value?.id
    if (!key || !current || !id || finished.value) return
    loadBacklinks(
      id === 'delete-permanently' || id === 'delete-bucket'
        ? 'all_versions_purge'
        : 'latest_version_tombstone',
    )
    if (id !== 'delete-permanently') impactState.value = 'idle'
    else if (!isSelection.value) void loadImpact()
    if (id === 'delete-permanently' && isSelection.value && !tooMany.value) {
      void selection.loadScopes(
        current.bucket,
        { keys: keys.value, prefixes: prefixes.value },
        apiClient(),
      )
    }
  },
  { immediate: true },
)

async function refreshRemaining(client: ReturnType<typeof apiClient>) {
  const target = scope.value
  if (!target || !client) return
  const id = requestId
  remainingBusy.value = true
  remaining.value = null
  remainingMissing.value = false
  remainingError.value = null
  try {
    const response = await getStorageDeletionPreflight(target, client)
    if (id !== requestId) return
    remaining.value = response
  } catch (caught) {
    if (id !== requestId) return
    if (isStorageDeletionNotFound(caught)) remainingMissing.value = true
    else remainingError.value = storageDeletionErrorMessage(caught)
  } finally {
    if (id === requestId) remainingBusy.value = false
  }
}

async function runPurge(current: DeleteRequest): Promise<string[]> {
  const client = apiClient()
  if (!client) throw new Error('The node API endpoint for this storage location is unavailable.')
  // A reset dialog may already show another target; its inventory stays untouched.
  const id = requestId
  if (current.kind === 'selection') {
    const pending = selection.pendingKeys(ids.value)
    await selection.purgeKeys(pending, client, ids.value)
    return selection.outcome.value?.committed ?? []
  }
  const target = scope.value
  if (!target) throw new Error('This target has no permanent deletion scope.')
  // A node without the storage preview has no storage deletion either, so it gets the plain job.
  const storage =
    impactState.value === 'missing'
      ? undefined
      : { deleteStorageFiles: true, confirm: target.kind === 'bucket' ? target.bucket : undefined }
  const plan = JSON.stringify([target, storage])
  if (uncertain?.plan !== plan) uncertain = { plan, operation: createStoragePurgeOperation(target, undefined, storage) }
  if (remoteBucket.value && current.nodeId) {
    try {
      await removeBucket(current.nodeId, current.bucket, purge, uncertain.operation)
    } finally {
      if (id === requestId && purge.status.value && isTerminalStoragePurgeJob(purge.status.value.state)) uncertain = null
    }
    if (id !== requestId) return []
    // The bucket is gone, so a preflight would only answer 404.
    remainingMissing.value = true
    return [current.bucket]
  }
  const status = await purge.run(uncertain.operation, client)
  if (id !== requestId) return []
  if (status) uncertain = null
  // A finished delete leaves nothing to count; only a failed or canceled one is read again.
  if (status?.state === 'succeeded') remainingMissing.value = true
  else await refreshRemaining(client)
  if (status?.state === 'failed') throw new Error(status.error?.message ?? 'The deletion failed.')
  if (status?.state === 'cancelled') throw new Error('The deletion was canceled.')
  // The purge of a whole bucket also drops the bucket itself.
  if (current.kind === 'bucket') return status?.state === 'succeeded' ? [current.bucket] : []
  return current.key ? [current.key] : []
}

async function runOption(current: DeleteRequest, option: DeletionOption): Promise<string[]> {
  switch (option.call.operation) {
    case 'write-marker':
      await s3.deleteObject(current.bucket, current.key ?? '', current.nodeId)
      return [current.key ?? '']
    case 'write-markers': {
      if (current.kind === 'selection') {
        const asked = requestId
        const all = ids.value
        const pending = new Set(selection.pendingKeys(all))
        await selection.deleteMarkers(
          current.bucket,
          current.nodeId,
          keys.value.filter((key) => pending.has(key)),
          all,
        )
        // The session may have changed while the files went; the folders must not follow it.
        if (asked !== requestId) return []
        await selection.deletePrefixes(
          current.bucket,
          current.nodeId,
          prefixes.value.filter((prefix) => pending.has(prefix)),
          all,
        )
        return selection.outcome.value?.committed ?? []
      }
      const failure = prefixDeleteFailure(
        await s3.deletePrefix(current.bucket, current.key ?? '', current.nodeId),
      )
      if (failure) throw new Error(failure)
      return [current.key ?? '']
    }
    case 'delete-version':
      await s3.deleteObjectVersion(
        current.bucket,
        current.key ?? '',
        targetVersionId.value ?? '',
        current.nodeId,
      )
      return [current.key ?? '']
    case 'copy-version':
      await s3.copyObjectVersion(current.bucket, current.key ?? '', current.versionId ?? '', current.nodeId)
      return [current.key ?? '']
    case 'purge':
      return runPurge(current)
    case 'delete-bucket': {
      // On a bucket of several nodes this call would drop only the part on this node.
      const asked = requestId
      const shared = await getBucketDistribution(current.bucket, apiClient() ?? {}).then(
        () => true,
        (cause: unknown) => (cause instanceof ApiError && cause.status === 404 ? false : Promise.reject(cause)),
      )
      if (asked !== requestId) return []
      if (shared) throw new Error('On several nodes. Delete it in the bucket settings.')
      await s3.deleteBucket(current.bucket, current.nodeId)
      return [current.bucket]
    }
  }
}

// A purge and a selection keep their result on screen; everything else closes
// as soon as it succeeded.
const staysOpen = computed(() => isSelection.value || selected.value?.call.operation === 'purge')
const unresolved = computed(() => {
  const result = selection.outcome.value
  return result ? result.failed.length + result.unknown.length : 0
})
const retrying = computed(() => finished.value || Boolean(error.value))
const showConfirm = computed(
  () => Boolean(selected.value) && (!finished.value || unresolved.value > 0 || Boolean(error.value)),
)

// The storage part of a permanent delete is never started unseen: wait for it, or say it failed.
const physicalDelete = computed(() => selected.value?.id === 'delete-permanently' && !isSelection.value)
const impactBlocked = computed(
  () => physicalDelete.value && (impactState.value === 'pending' || impactState.value === 'failed'),
)

// Every outcome that removes one version needs to know which one.
const confirmBlocked = computed(
  () =>
    Boolean(selected.value?.disabledReason)
    || writesDisabled.value
    || impactBlocked.value
    || !typedOk.value
    || (selected.value?.call.operation === 'delete-version' && !targetVersionId.value),
)

async function confirm() {
  const current = request.value
  const option = selected.value
  if (!current || !option || confirmBlocked.value || busy.value) return
  if (!tableDeleteAllowed(current, option)) return
  busy.value = true
  error.value = null
  const id = requestId
  try {
    const committed = await runOption(current, option)
    if (id !== requestId) return
    emit('completed', { request: current, option, committed })
    if (staysOpen.value) finished.value = true
    else {
      // close() refuses to act while the dialog is busy, and this is the
      // success path: a second click would write a second deletion.
      busy.value = false
      close()
    }
  } catch (caught) {
    if (id !== requestId) return
    error.value = s3ErrorMessage(caught)
    emit('completed', { request: current, option, committed: selection.outcome.value?.committed ?? [] })
  } finally {
    if (id === requestId) busy.value = false
  }
}

// Another account or connection drops the dialog and any running result.
watch(sessionEpoch, () => {
  if (!request.value) return
  reset()
  emit('close')
})

onUnmounted(() => {
  ++requestId
  preflightState.resetBacklinkPreflightState()
})
</script>

<template>
  <Dialog :open="request !== null" @update:open="(v: boolean) => { if (!v) close() }">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Trash2" danger>{{ title }}</DialogTitle>
        <DialogDescription v-if="request">
          <span class="flex flex-wrap items-baseline gap-x-3"><span class="break-all font-mono text-xs">{{ request.bucket }}<template v-if="request.kind !== 'bucket'">/{{ requestLabel(request) }}</template></span><span>Node: {{ nodeName }}</span></span>
        </DialogDescription>
      </DialogHeader>

      <div v-if="request" class="scrollbar-thin max-h-[60dvh] space-y-3 overflow-y-auto text-xs">
        <dl v-if="versionDetails.length" class="space-y-1 rounded-md border border-border px-3 py-2">
          <div v-for="detail in versionDetails" :key="detail.label" class="flex items-baseline justify-between gap-3">
            <dt class="text-muted-foreground">{{ detail.label }}</dt>
            <dd class="break-all font-mono text-foreground">{{ detail.value }}</dd>
          </div>
        </dl>

        <ul v-if="request.kind === 'selection'" class="space-y-1 rounded-md border border-border px-3 py-2">
          <li class="font-medium text-foreground">Selected files and folders</li>
          <li class="max-h-28 overflow-y-auto">
            <ul class="space-y-1 pl-4 font-mono text-xs text-muted-foreground">
              <li v-for="id in ids" :key="id" class="list-disc break-all">{{ id }}</li>
            </ul>
          </li>
        </ul>

        <fieldset class="space-y-2" :disabled="busy || finished">
          <legend class="sr-only">What to delete</legend>
          <label
            v-for="option in offered"
            :key="option.id"
            class="flex cursor-pointer gap-3 rounded-lg border px-4 py-3"
            :class="option.disabledReason ? 'border-border bg-muted/40' : selected?.id === option.id ? 'border-chosen-edge bg-chosen' : 'border-border bg-card hover:bg-muted/40'"
          >
            <input
              type="radio"
              class="mt-0.5 accent-primary"
              name="deletion-outcome"
              :value="option.id"
              :checked="selected?.id === option.id"
              @change="selectedId = option.id"
            />
            <span class="min-w-0">
              <span class="block text-sm font-medium text-foreground">{{ option.label }}</span>
              <span class="flex flex-wrap gap-x-4 text-[13px] leading-[18px] text-muted-foreground"><span><template v-for="(part, index) in option.description.split(/(Cannot be undone)/)" :key="index"><span v-if="index % 2" class="font-medium text-status-warn">{{ part }}</span><template v-else>{{ part }}</template></template></span><span v-if="option.id === 'delete'">{{ quotaNote }}</span></span>
              <span v-if="option.disabledReason" class="mt-0.5 block text-destructive">{{ option.disabledReason }}</span>
            </span>
          </label>
        </fieldset>

        <VersionPicker
          v-if="picksVersion && request.key"
          :bucket="request.bucket"
          :object-key="request.key"
          :node-id="request.nodeId"
          :selected="targetVersionId"
          :disabled="busy || finished"
          @select="(entry) => (pickedVersion = entry)"
        />
        <p v-if="versionConsequence" class="text-muted-foreground">{{ versionConsequence }}</p>

        <template v-if="selected?.id === 'delete-permanently' && !finished">
          <PermanentDeleteImpact
            v-if="impactState === 'ready' && impact && impactScope"
            :impact="impact"
            :scope="impactScope"
            :client="apiClient()!"
            :label="`${requestNoun(request)} ${typedTarget}`"
          />
          <p v-else-if="impactState === 'pending'" class="text-muted-foreground">
            Checking what is deleted in your storage…
          </p>
          <!-- A table bucket is refused for good until its tables and namespace are gone. -->
          <div v-else-if="impactState === 'failed' && impactTables" class="flex flex-wrap items-center gap-2 text-destructive" data-testid="table-bucket-refusal">
            <span>This bucket holds tables and cannot be deleted. Drop its tables and its namespace first.</span>
            <RouterLink
              :to="{ name: 'bucket', params: { bucketId: request.bucket }, query: request.nodeId ? { node: request.nodeId } : {} }"
              class="font-medium text-primary hover:underline"
              @click="close"
            >
              Open Tables
            </RouterLink>
          </div>
          <div v-else-if="impactState === 'failed'" class="flex flex-wrap items-center gap-2 text-destructive">
            <span>Could not check what is deleted in your storage. Nothing is deleted yet.</span>
            <span v-if="impactError" data-testid="impact-error">{{ impactError }}</span>
            <Button variant="outline" size="sm" @click="loadImpact">Try again</Button>
          </div>
          <div
            v-else-if="isSelection"
            class="space-y-1 rounded-md border border-status-failed-edge bg-status-failed-ground px-3.5 py-3 text-xs"
            data-testid="selection-storage-note"
          >
            <p class="text-sm font-semibold text-destructive">Delete the selection permanently</p>
            <p class="text-foreground">
              This also deletes the files these entries hold in your storage. Files that other links or files
              still use stay.
            </p>
            <p class="font-medium text-destructive">This cannot be undone.</p>
          </div>
        </template>

        <DeletionImpact
          :preflight="preflight"
          :preflight-busy="preflightBusy"
          :show-sync-removal="request.kind === 'bucket'"
          :sync-applies="Boolean(props.syncApplies)"
          :source-status="sourceReferences.status.value"
          :source-error="sourceReferences.error.value"
          :source-count="sourceCount"
          :backlink-preflight="preflightState.backlinkPreflight.value"
          :backlink-busy="preflightState.backlinkPreflightBusy.value"
          :backlink-error="preflightState.backlinkPreflightError.value"
          :selection="request.kind === 'selection'"
          :single="request.kind === 'object'"
        />

        <section v-if="request.kind === 'selection' && selected?.id === 'delete-permanently'" class="space-y-1 border-t border-border-subtle pt-3">
          <h4 class="font-medium text-foreground">What the selection holds</h4>
          <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground">
            <dt>Files</dt>
            <dd class="text-right font-mono text-foreground">{{ selection.inventory.value.current_heads }}</dd>
            <dt>Older versions</dt>
            <dd class="text-right font-mono text-foreground">{{ selection.inventory.value.noncurrent_versions }}</dd>
            <dt>Deletion marks</dt>
            <dd class="text-right font-mono text-foreground">{{ selection.inventory.value.delete_markers }}</dd>
            <dt>Unfinished uploads</dt>
            <dd class="text-right font-mono text-foreground">{{ selection.inventory.value.open_multipart_uploads }}</dd>
          </dl>
          <p v-if="!selection.inventory.value.complete" class="text-status-warn">
            Not every entry could be counted. There may be more than shown.
          </p>
          <p v-if="tooMany" class="text-destructive">
            That is more than {{ MAX_SELECTION_PURGE }} entries. Delete the folder instead, or select fewer.
          </p>
          <div v-if="selection.deniedKeys.value.length" class="text-destructive">
            <p class="font-medium">Permanent deletion is not allowed for these entries</p>
            <ul class="space-y-1 pl-4 font-mono text-xs">
              <li v-for="key in selection.deniedKeys.value" :key="key" class="list-disc break-all">{{ key }}</li>
            </ul>
          </div>
          <div v-if="selection.scopeErrors.value.length" class="text-destructive">
            <p class="font-medium">These could not be checked</p>
            <ul class="space-y-1 pl-4">
              <li v-for="failure in selection.scopeErrors.value" :key="failure.key" class="list-disc break-all">
                <span class="font-mono">{{ failure.key }}</span>: {{ failure.message }}
              </li>
            </ul>
          </div>
        </section>

        <JobProgress
          v-if="purgeJob ?? selectionJob"
          :job="(purgeJob ?? selectionJob)!"
          :busy="controlling"
          :disabled="writesDisabled"
          @control="controlPurge"
        />
        <p v-if="isSelection && selection.starting.value && busy" class="text-muted-foreground">Starting…</p>
        <p v-if="isSelection && selection.controlError.value" class="text-destructive">{{ selection.controlError.value }}</p>
        <p v-if="isSelection && selection.pollError.value" class="text-destructive">
          {{ selection.pollError.value }} The deletions keep running. Trying again.
        </p>
        <p v-if="!isSelection && purge.pollError.value" class="text-destructive" data-purge-poll-error>
          {{ purge.pollError.value }} The deletion keeps running. Trying again.
        </p>

        <PurgeProgress
          :submission="purge.submission.value"
          :status="purge.status.value"
          :progress="purge.progress.value"
          :remaining="remaining"
          :remaining-busy="remainingBusy"
          :remaining-missing="remainingMissing"
          :remaining-error="remainingError"
        />

        <DeletionOutcome v-if="selection.outcome.value" :outcome="selection.outcome.value" />

        <div v-if="selected?.tier === 'typed-name'" class="space-y-1">
          <label class="block font-medium text-foreground" for="deletion-typed-name">
            Type <span class="font-mono">{{ typedTarget }}</span> to confirm
          </label>
          <Input
            id="deletion-typed-name"
            v-model="typedName"
            class="font-mono text-xs"
            :placeholder="typedTarget"
            autocomplete="off"
          />
          <p v-if="!typedOk" class="text-muted-foreground">
            The confirm button stays disabled until the name matches exactly.
          </p>
        </div>
      </div>

      <!-- The sentence is the headline; the node's own wording follows it. -->
      <RefusalNote v-if="error" :message="error" />

      <DialogFooter class="border-t border-border-subtle pt-4">
        <Button variant="outline" :disabled="busy" @click="close">{{ finished ? 'Close' : 'Cancel' }}</Button>
        <Button
          v-if="showConfirm && selected"
          :variant="danger ? 'destructive' : 'default'"
          :disabled="busy || confirmBlocked"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="confirm"
        >
          {{ busy ? 'Working…' : retrying ? 'Try again' : selected.label }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
