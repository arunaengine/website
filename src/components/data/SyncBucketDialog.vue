<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Select from '@/components/ui/Select.vue'
import Switch from '@/components/ui/Switch.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import StorageFeatureLink from '@/components/distributed/StorageFeatureLink.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import BucketSearchBox from '@/components/data/BucketSearchBox.vue'
import { useAruna } from '@/composables/useAruna'
import { encryptsWrites, useEncryptedSource } from '@/composables/useEncryptedSource'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { copyRefusal, holdsEncrypted } from '@/lib/bucketEncryption'
import { ApiError, type BucketEncryptionResponse, type BucketSearchHit, type CreateSyncRelationshipRequest, type SyncMode, type SyncReferenceHandling, type SyncRelationship } from '@/lib/api'
import { isWorkspaceBucket } from '@/lib/workspaces'
import { errorMessage } from '@/lib/utils'
import { computed, ref, watch } from 'vue'
import { ArrowRight, FolderSync } from '@lucide/vue'

// Creates a sync relationship for one bucket (optionally narrowed to a key
// prefix). Two directions share the dialog:
//  - push (sourceNodeId null): the browsed bucket on the connected node is the
//    source; the user picks a target node + bucket.
//  - pull (sourceNodeId set): a remote bucket (e.g. a federated search hit) is
//    the source and the connected node is the target. The create request POSTs
//    to the remote node's API base, because a relationship's source is always
//    the node that receives the request.
const props = defineProps<{
  open: boolean
  sourceBucket: string
  /** Key prefix under the source bucket, e.g. the current breadcrumb prefix ("a/b/"). */
  sourcePrefix?: string
  /** Node hosting the source bucket; null/absent = the connected node. */
  sourceNodeId?: string | null
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'created', relationship: SyncRelationship): void
}>()

const { apiBaseUrl, createSyncRelationship, runSyncRelationship } = useAruna()
const realmNodes = useRealmNodes()

const pullMode = computed(() => Boolean(props.sourceNodeId))
const sourceNode = computed(() => (props.sourceNodeId ? realmNodes.nodeById(props.sourceNodeId) : null))
// Pull mode POSTs to the source node's API; without a published URL the
// relationship must be created from that node's own portal.
const sourceApiBase = computed(() => sourceNode.value?.apiBase ?? null)
const sourceUnreachable = computed(() => pullMode.value && !sourceApiBase.value)
const targetUnreachable = computed(
  () => Boolean(targetNodeId.value) && realmNodes.nodeById(targetNodeId.value)?.reachable === false,
)
// The sync back is created on the target node: in push mode that node must
// publish an API URL, in pull mode the connected node creates it itself.
const reverseBaseUrl = computed(() => {
  if (pullMode.value) return null
  const node = realmNodes.nodeById(targetNodeId.value)
  return node?.isLocal ? null : (node?.apiBase ?? null)
})
const reverseUnavailable = computed(() => {
  if (pullMode.value || !targetNodeId.value) return false
  const node = realmNodes.nodeById(targetNodeId.value)
  return !node?.isLocal && !node?.apiBase
})
const syncBack = computed(() => bothDirections.value && !reverseUnavailable.value)

const sourcePrefix = ref('')
const targetNodeId = ref('')
const targetBucket = ref('')
const targetPrefix = ref('')
const mode = ref<SyncMode>('once')
const referenceHandling = ref<SyncReferenceHandling>('materialize')
const replicateDeletes = ref(false)
const bothDirections = ref(false)
const plaintext = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
// The syncs of an attempt that did not get through; a resubmit of the same request goes on from them.
interface Made { relationship: SyncRelationship; copying: boolean }
const created = ref<{ key: string; there?: Made; back?: Made } | null>(null)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    sourcePrefix.value = props.sourcePrefix ?? ''
    targetNodeId.value = pullMode.value ? (realmNodes.localNodeId.value ?? '') : ''
    targetBucket.value = props.sourceBucket
    targetPrefix.value = ''
    mode.value = 'once'
    referenceHandling.value = 'materialize'
    replicateDeletes.value = false
    bothDirections.value = false
    plaintext.value = false
    busy.value = false
    error.value = null
    created.value = null
  },
)

const sourcePending = ref(false)
const sourceStatus = ref<BucketEncryptionResponse | null>(null)
const sourceEncrypted = useEncryptedSource(
  computed(() => props.sourceBucket),
  computed(() => (pullMode.value ? sourceApiBase.value : apiBaseUrl.value)),
  computed(() => props.open),
  undefined,
  sourcePending,
  sourceStatus,
)
// A bucket that is being decrypted still holds encrypted files, but takes new ones plain.
const sourceSeals = computed(() => (sourceStatus.value ? encryptsWrites(sourceStatus.value) : sourceEncrypted.value))
const sameNode = computed(() => Boolean(targetNodeId.value) && targetNodeId.value === (props.sourceNodeId ?? realmNodes.localNodeId.value))
// A reference copies no data, but on one node Aruna asks for the same consent when the target does not encrypt.
const localReference = computed(() => mode.value === 'reference' && sameNode.value)
// Only a reference between two nodes copies no data; the sync back copies it into the source bucket.
const copies = computed(() => mode.value !== 'reference' || sameNode.value)
const backCopies = computed(() => syncBack.value && copies.value)
const targetPending = ref(false)
const targetStatus = ref<BucketEncryptionResponse | null>(null)
const targetEncrypts = useEncryptedSource(
  computed(() => targetBucket.value.trim()),
  computed(() => reverseBaseUrl.value ?? apiBaseUrl.value),
  computed(() => props.open && !reverseUnavailable.value && ((copies.value && sourceEncrypted.value === true) || (backCopies.value && sourceSeals.value === false))),
  // A way back sends what the target holds, also while that bucket is being decrypted.
  (status) => (sourceEncrypted.value ? encryptsWrites : holdsEncrypted)(status),
  targetPending,
  targetStatus,
)
const targetHolds = computed(() => (targetStatus.value ? holdsEncrypted(targetStatus.value) : targetEncrypts.value))
const offerPlaintext = computed(() =>
  sourceEncrypted.value === true && (mode.value !== 'reference' || (localReference.value && targetEncrypts.value !== true)))
const offerBackPlaintext = computed(() =>
  backCopies.value && sourceSeals.value === false && targetHolds.value === true)
// Beside a way back that needs the consent, the way there needs it only for a target that takes files plain.
const forwardPlaintext = computed(() => offerPlaintext.value && (!offerBackPlaintext.value || targetEncrypts.value === false))
// A consent is given for one target and for the directions that the dialog names.
watch([forwardPlaintext, offerBackPlaintext, targetNodeId, targetBucket], () => (plaintext.value = false))
const consentMissing = computed(() =>
  (offerBackPlaintext.value || (copies.value && sourceEncrypted.value === true && targetEncrypts.value === false))
  && !plaintext.value,
)

// Only places of the realm (and this computer in the desktop app) hold a synced copy.
const nodeOptions = computed(() =>
  realmNodes.targets.value.map((node) => ({
    value: node.nodeId,
    label: `${node.label}${node.isLocal ? ' (this node)' : ''}${node.reachable ? '' : ' (unreachable)'}`,
  })),
)

const targetNodeLabel = computed(() => realmNodes.displayName(targetNodeId.value || null))
const sourceNodeLabel = computed(() =>
  pullMode.value ? realmNodes.displayName(props.sourceNodeId ?? null) : 'this node',
)

interface ModeOption {
  value: SyncMode
  label: string
  description: string
}
const MODE_OPTIONS: ModeOption[] = [
  { value: 'once', label: 'Once', description: 'Copies everything under the source now; it can be run again later.' },
  { value: 'continuous', label: 'Keep in sync', description: 'Copies what is there, then follows every new version.' },
  { value: 'reference', label: 'Reference', description: 'The target gets pointers to the source, not the data.' },
]
const REFERENCE_HANDLING_OPTIONS: Array<{ value: SyncReferenceHandling; label: string; description: string }> = [
  { value: 'materialize', label: 'Fetch the data and send it', description: 'The sender downloads that data first.' },
  { value: 'preserve', label: 'Send the pointer unchanged', description: 'The target points at the original data.' },
  { value: 'skip', label: 'Leave those files out', description: 'Only files holding their own data are synced.' },
]

// One selectable card per option, in the shape of the placement editor's controls.
function optionClass(selected: boolean): string[] {
  return [
    'rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    selected ? 'border-chosen-edge bg-chosen' : 'border-border hover:bg-muted/50',
  ]
}

function pickSuggestion(hit: BucketSearchHit) {
  targetBucket.value = hit.bucket
  if (!pullMode.value) targetNodeId.value = hit.node_id
}

const bucketInvalid = computed(() => {
  const name = targetBucket.value.trim()
  if (!name) return null
  if (name.includes('/')) return "The bucket name cannot contain '/'."
  if (isWorkspaceBucket(name)) return 'Workspace buckets (ws-…) cannot be synchronized.'
  return null
})

// The node takes every key that starts with the prefix, so a folder needs its slash: raw is not raw-old.
function folderPrefix(typed: string): string {
  const folder = typed.trim()
  return folder && !folder.endsWith('/') ? `${folder}/` : folder
}

const sameEndpoint = computed(() => {
  const sourceNodeKey = props.sourceNodeId ?? realmNodes.localNodeId.value ?? ''
  const targetNodeKey = targetNodeId.value
  return (
    Boolean(targetNodeKey) &&
    sourceNodeKey === targetNodeKey &&
    props.sourceBucket === targetBucket.value.trim() &&
    folderPrefix(sourcePrefix.value) === folderPrefix(targetPrefix.value)
  )
})

const canSubmit = computed(
  () =>
    !busy.value &&
    Boolean(targetNodeId.value) &&
    Boolean(targetBucket.value.trim()) &&
    !bucketInvalid.value &&
    !sameEndpoint.value &&
    !consentMissing.value &&
    !((syncBack.value || copies.value) && sourcePending.value) &&
    !targetPending.value &&
    !(pullMode.value && !sourceApiBase.value),
)

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = null
  const source: CreateSyncRelationshipRequest['source'] = { bucket: props.sourceBucket }
  const srcPrefix = folderPrefix(sourcePrefix.value)
  if (srcPrefix) source.prefix = srcPrefix
  const target: CreateSyncRelationshipRequest['target'] = {
    node_id: targetNodeId.value,
    bucket: targetBucket.value.trim(),
  }
  const tgtPrefix = folderPrefix(targetPrefix.value)
  if (tgtPrefix) target.prefix = tgtPrefix
  const request: CreateSyncRelationshipRequest = {
    source,
    target,
    mode: mode.value,
    reference_handling: mode.value === 'reference' ? 'preserve' : referenceHandling.value,
    replicate_deletes: replicateDeletes.value,
  }
  const unencrypted = forwardPlaintext.value && plaintext.value
  const forward = unencrypted ? { ...request, plaintext: true } : request
  const forwardOptions = pullMode.value && sourceApiBase.value ? { baseUrl: sourceApiBase.value } : {}
  const key = JSON.stringify([forward, forwardOptions])
  // Fixed before the first request, as the form can change while that runs.
  const targetName = targetNodeLabel.value
  const backUnencrypted = offerBackPlaintext.value && plaintext.value
  const back = syncBack.value
    ? {
        request: backUnencrypted ? { ...reverseRequest(request), plaintext: true } : reverseRequest(request),
        options: reverseBaseUrl.value ? { baseUrl: reverseBaseUrl.value } : {},
      }
    : null
  try {
    if (created.value?.key !== key) created.value = { key }
    // The list shows the forward sync at once, also when the sync back fails below.
    const problems = [await ensureSync('there', forward, forwardOptions, `The sync to ${targetName}`)]
    if (back) {
      try {
        problems.push(await ensureSync('back', back.request, back.options, 'The sync back'))
      } catch (err) {
        problems.push(`The sync to ${targetName} was created, but the sync back failed: ${describeError(err)}`)
      }
    }
    error.value = problems.filter(Boolean).join(' ') || null
    if (!error.value) emit('update:open', false)
  } catch (err) {
    error.value = describeError(err)
  } finally {
    busy.value = false
  }
}

// Creates one direction and starts its first copy, each unless an earlier attempt did. The node copies
// what is there by itself for every mode but continuous. Answers why the copy did not start, if so.
async function ensureSync(way: 'there' | 'back', request: CreateSyncRelationshipRequest, options: { baseUrl?: string }, name: string): Promise<string | null> {
  const attempt = created.value!
  let made = attempt[way]
  if (!made) {
    const relationship = await createSyncRelationship(request, options)
    made = attempt[way] = { relationship, copying: request.mode !== 'continuous' }
    emit('created', relationship)
  }
  if (made.copying) return null
  try {
    await runSyncRelationship(made.relationship.id, options)
    made.copying = true
    return null
  } catch (err) {
    return `${name} was created, but its first copy did not start: ${copyRefusal(err) ?? errorMessage(err)}`
  }
}

// The sync back swaps the endpoints; its source node is the node it is posted to.
function reverseRequest(request: CreateSyncRelationshipRequest): CreateSyncRelationshipRequest {
  const source: CreateSyncRelationshipRequest['source'] = { bucket: request.target.bucket }
  if (request.target.prefix) source.prefix = request.target.prefix
  return {
    ...request,
    source,
    target: { node_id: props.sourceNodeId ?? realmNodes.localNodeId.value ?? '', ...request.source },
  }
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return `The target bucket does not exist on ${targetNodeLabel.value}.`
    if (err.status === 409 && err.message.includes('already exists')) return 'This sync relationship already exists.'
    if (err.status === 502) return 'The target node is unreachable right now, the relationship was not created.'
    if (err.status === 401 || err.status === 403) {
      return copyRefusal(err) ?? 'You need read access on the source bucket to set up a sync.'
    }
    return err.message
  }
  return errorMessage(err)
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(v: boolean) => emit('update:open', v)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="FolderSync">{{ pullMode ? 'Follow a bucket from this node' : 'Create a second bucket' }}</DialogTitle>
        <DialogDescription>
          A second bucket follows this one. It has its own name, owner, rights and storage.
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-5">
        <div class="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <Badge :variant="pullMode ? 'outline' : 'accent'" size="sm">{{ sourceNodeLabel }}</Badge>
          <Badge v-if="sourceUnreachable" variant="warn" size="sm">Realm unreachable</Badge>
          <span class="min-w-0 truncate font-mono">{{ sourceBucket }}{{ sourcePrefix.trim() ? `/${sourcePrefix.trim().replace(/\/$/, '')}` : '' }}</span>
          <ArrowRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Badge :variant="pullMode ? 'accent' : 'outline'" size="sm">{{ targetNodeId ? targetNodeLabel : 'target node' }}</Badge>
          <Badge v-if="targetUnreachable" variant="warn" size="sm">Realm unreachable</Badge>
          <span class="min-w-0 truncate font-mono">{{ targetBucket.trim() || 'target-bucket' }}{{ targetPrefix.trim() ? `/${targetPrefix.trim().replace(/\/$/, '')}` : '' }}</span>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <span class="text-xs font-medium text-foreground">Target node</span>
            <p v-if="pullMode" class="mt-1 flex h-8 items-center gap-2 text-xs">
              <span class="text-xs font-normal text-muted-foreground">{{ targetNodeLabel }}</span>
              <span class="text-muted-foreground">The connected node receives the data.</span>
            </p>
            <Select
              v-else
              :model-value="targetNodeId"
              :options="nodeOptions"
              placeholder="Pick a node"
              aria-label="Target node"
              class="mt-1 h-8 text-xs"
              @update:model-value="(v: string) => (targetNodeId = v)"
            />
          </div>
          <div>
            <span class="text-xs font-medium text-foreground">Target bucket</span>
            <!-- The picker input IS the bucket-name field: typing searches
                 existing buckets (narrowed to the chosen node). The target node
                 must hold the bucket already; it refuses an unknown one. -->
            <div class="mt-1">
              <BucketSearchBox
                v-model="targetBucket"
                mode="picker"
                :filter-node-id="pullMode ? realmNodes.localNodeId.value : targetNodeId || null"
                placeholder="bucket-name"
                @select="pickSuggestion"
              />
            </div>
            <p v-if="bucketInvalid" class="mt-1 text-xs text-destructive">{{ bucketInvalid }}</p>
            <p v-else-if="targetBucket.trim() && targetNodeId" class="mt-1 text-xs text-muted-foreground">
              Must exist on {{ targetNodeLabel }}.
            </p>
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="sync-source-prefix" class="text-xs font-medium text-foreground">Source folder</label>
            <Input id="sync-source-prefix" v-model="sourcePrefix" placeholder="whole bucket" class="mt-1 h-8 font-mono text-xs" />
            <p class="mt-1 text-xs text-muted-foreground">
              Only files under it are synced; empty means the whole bucket.
            </p>
          </div>
          <div>
            <label for="sync-target-prefix" class="text-xs font-medium text-foreground">Target folder</label>
            <Input id="sync-target-prefix" v-model="targetPrefix" placeholder="bucket root" class="mt-1 h-8 font-mono text-xs" />
            <p class="mt-1 text-xs text-muted-foreground">
              Synced files land under it at the target; empty means the root.
            </p>
          </div>
        </div>

        <div>
          <span class="text-xs font-medium text-foreground">Mode</span>
          <div class="mt-1 grid gap-2 sm:grid-cols-3" role="group" aria-label="Mode">
            <button
              v-for="option in MODE_OPTIONS"
              :key="option.value"
              type="button"
              :aria-pressed="mode === option.value"
              :class="optionClass(mode === option.value)"
              @click="mode = option.value"
            >
              <span class="block text-[13px] font-medium text-foreground">{{ option.label }}</span>
              <span class="mt-0.5 block text-xs text-muted-foreground">{{ option.description }}</span>
            </button>
          </div>
        </div>

        <div v-if="mode !== 'reference'">
          <p class="text-xs font-medium text-foreground">
            When a source file points at data elsewhere
            <DocsLink icon topic="where-data-lives" section="Syncs" class="ml-0.5" />
            <StorageFeatureLink icon question="sync" class="ml-0.5" />
          </p>
          <div
            class="mt-1 grid gap-2 sm:grid-cols-3"
            role="group"
            aria-label="When a source file points at data elsewhere"
          >
            <button
              v-for="option in REFERENCE_HANDLING_OPTIONS"
              :key="option.value"
              type="button"
              :aria-pressed="referenceHandling === option.value"
              :class="optionClass(referenceHandling === option.value)"
              @click="referenceHandling = option.value"
            >
              <span class="block text-[13px] font-medium text-foreground">{{ option.label }}</span>
              <span class="mt-0.5 block text-xs text-muted-foreground">{{ option.description }}</span>
            </button>
          </div>
        </div>

        <label class="flex items-center justify-between gap-3 text-xs">
          <span>
            <span class="font-medium text-foreground">Replicate deletions</span>
            <span class="block text-xs text-muted-foreground">
              Deleting a source file also writes a delete marker at the target.
            </span>
          </span>
          <Switch :checked="replicateDeletes" @update:checked="(v: boolean) => (replicateDeletes = v)" />
        </label>

        <label class="flex items-center justify-between gap-3 text-xs">
          <span>
            <span class="font-medium text-foreground">Sync in both directions</span>
            <span class="block text-xs text-muted-foreground">
              Also creates the sync back from the target, as a second relationship with the same settings.
            </span>
          </span>
          <Switch
            :checked="syncBack"
            :disabled="reverseUnavailable"
            aria-label="Sync in both directions"
            @update:checked="(v: boolean) => (bothDirections = v)"
          />
        </label>

        <template v-if="offerPlaintext || offerBackPlaintext">
          <label class="flex items-center justify-between gap-3 text-xs">
            <span>
              <span class="font-medium text-foreground">Store the copy unencrypted</span>
              <span class="block text-xs text-muted-foreground">
                <template v-if="forwardPlaintext">
                  The source bucket is encrypted. This is needed when the target bucket is not encrypted, and only key
                  holders of the source bucket may choose it.
                </template>
                <template v-if="offerBackPlaintext">
                  The target bucket is encrypted. This is needed for the sync back when the source bucket is not
                  encrypted, and only key holders of the target bucket may choose it.
                </template>
              </span>
            </span>
            <Switch
              :checked="plaintext"
              aria-label="Store the copy unencrypted"
              @update:checked="(v: boolean) => (plaintext = v)"
            />
          </label>
          <Notice v-if="plaintext" tone="warning">
            <template v-if="forwardPlaintext">The copy is stored unencrypted at the target. Anyone who may read the target bucket can read it without a key.</template>
            {{ offerBackPlaintext ? 'The copy is stored unencrypted at the source. Anyone who may read the source bucket can read it without a key.' : '' }}
          </Notice>
        </template>

        <Notice v-if="reverseUnavailable" tone="warning">
          {{ targetNodeLabel }} does not publish an API URL, so the sync back cannot be created from here.
        </Notice>

        <Notice v-if="sameEndpoint" tone="warning">
          Source and target are the same bucket and folder; pick a different node, bucket or folder.
        </Notice>
        <Notice v-if="sourceUnreachable" tone="warning">
          {{ sourceNodeLabel }} does not publish an API URL, so the sync cannot be created from here.
          Create it from that node's portal instead.
        </Notice>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="!canSubmit" @click="submit">
          <Spinner v-if="busy" label="Creating the sync" class="text-current" />
          {{ busy ? 'Creating…' : mode === 'once' ? 'Sync now' : 'Create sync' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
