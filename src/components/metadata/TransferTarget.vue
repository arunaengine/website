<script setup lang="ts">
// Bucket and key prefix of a transfer target in the group of the top bar: the bucket with its node,
// and the folder for the files directly below it. Both span the host's grid.
import { computed, ref, useId, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import ObjectBrowserPanel from '@/components/data/ObjectBrowserPanel.vue'
import { useAruna } from '@/composables/useAruna'
import { exactBuckets, lookupBuckets } from '@/composables/useBucketCount'
import { useBucketShortcuts } from '@/composables/useBucketShortcuts'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useS3 } from '@/composables/useS3'
import { errorMessage } from '@/lib/utils'
import { isHiddenBucket } from '@/lib/workspaces'
import { FolderOpen, FolderPlus, Package } from '@lucide/vue'

const props = defineProps<{ active: boolean }>()
const groupId = defineModel<string>('groupId', { required: true })
const bucket = defineModel<string>('bucket', { required: true })
const prefix = defineModel<string>('prefix', { required: true })
/** The node holding the target bucket; null is the connected node. The import runs there. */
const nodeId = defineModel<string | null>('nodeId', { default: null })

const { groups, searchBuckets, sessionEpoch } = useAruna()
const groupName = computed(() => groups.value.find((group) => group.id === groupId.value)?.name)
const { isTarget, isLocalNode, localNodeId } = useRealmNodes()
const uid = useId()

const s3 = useS3()
const shortcuts = useBucketShortcuts()
// A typed name is looked up on the nodes; null is the connected node.
const typed = ref('')
const resolving = ref(false)
const typedError = ref<string | null>(null)
let typedRun = 0

const place = (id: string) => (isLocalNode(id) ? null : id)
function choose(next: { bucket: string; nodeId: string | null }) {
  bucket.value = next.bucket
  nodeId.value = next.nodeId
  prefix.value = ''
  newSegment.value = ''
}

// A typed name takes the node that holds it, the connected node first. A name on several other
// nodes must be chosen in the list. An import makes no bucket, and other groups may hold the name.
async function useTyped() {
  const name = typed.value.trim()
  const group = groupId.value
  if (!name || !group) return
  const run = ++typedRun
  resolving.value = true
  typedError.value = null
  try {
    const { hits, complete } = await lookupBuckets(searchBuckets, name, { groupId: group, keep: (hit) => !isHiddenBucket(hit.bucket) && isTarget(hit.node_id) })
    if (run !== typedRun || group !== groupId.value) return
    const nodes = [...new Set(hits.map((hit) => hit.node_id))]
    if (!nodes.length) typedError.value = `The group has no bucket ${name} to import into.${complete ? '' : ' Some nodes did not answer, so it may be there. Try again later.'}`
    else if (nodes.length > 1 && !nodes.some(isLocalNode)) typedError.value = `${name} is on several nodes. Choose one in the list.`
    else choose({ bucket: name, nodeId: place(nodes.find(isLocalNode) ?? nodes[0]!) })
  } catch (err) {
    if (run === typedRun) typedError.value = errorMessage(err)
  } finally {
    if (run === typedRun) resolving.value = false
  }
}

// The target belongs to the group of the top bar, also when that changes meanwhile.
watch([() => props.active, activeGroupId], ([active]) => {
  if (active && groups.value.some((group) => group.id === activeGroupId.value)) groupId.value = activeGroupId.value!
}, { immediate: true })

// Prefer the last browsed bucket of this group that the nodes still hold, then the only one. A node
// that did not answer may hold another bucket, so a lone hit is not the only one then.
async function preselect() {
  const group = groupId.value
  const run = typedRun
  const current = () => run === typedRun && group === groupId.value && !bucket.value
  const known = [...shortcuts.recent.value, ...shortcuts.pinned.value].find((entry) => entry.groupId === group)
  try {
    if (known) {
      const hits = await exactBuckets(searchBuckets, known.bucket, { groupId: group, enough: (found) => found.length > 0, keep: (hit) => place(hit.node_id) === known.nodeId })
      if (hits.length && current()) return choose({ bucket: known.bucket, nodeId: known.nodeId })
    }
    const page = await searchBuckets('', { limit: 2, groupId: group })
    const hits = page.hits.filter((hit) => hit.group_id === group && !isHiddenBucket(hit.bucket) && isTarget(hit.node_id))
    if (hits.length === 1 && !page.next_cursor && !page.nodes_failed && current()) choose({ bucket: hits[0]!.bucket, nodeId: place(hits[0]!.node_id) })
  } catch {
    // The list still offers every bucket.
  }
}

// The folder list opens the S3 session of the group itself; without an endpoint the folder is typed.
const canBrowse = computed(() => Boolean(s3.endpoint.value))
const browseAuthError = ref(false)
const browserOpen = ref(false)
const newSegment = ref('')

const authRejected = computed(() => browseAuthError.value)

const browseHint = computed(() => {
  if (!s3.endpoint.value) return 'This node advertises no S3 endpoint, so folders cannot be browsed.'
  if (authRejected.value) return 'Your S3 credentials were rejected, so the target cannot be browsed.'
  return null
})

const segmentInvalid = computed(() => {
  const name = newSegment.value.trim()
  return !name || name.includes('/')
})

// The browsed folder is the target; it is a plain prefix, so navigating is
// enough to pick it.
function onNavigate(location: { bucket: string; prefix: string }) {
  if (location.bucket !== bucket.value) return
  prefix.value = location.prefix.replace(/\/+$/, '')
}

// Import targets usually do not exist yet: the job writes the keys, so a new
// segment is appended to the browsed folder instead of being created here.
function addSegment() {
  if (segmentInvalid.value) return
  const base = prefix.value.trim().replace(/^\/+|\/+$/g, '')
  prefix.value = base ? `${base}/${newSegment.value.trim()}` : newSegment.value.trim()
  newSegment.value = ''
}

function onBrowseFailure() {
  browseAuthError.value = true
  browserOpen.value = false
}

// Another group or account holds other buckets, so a chosen one does not carry over.
watch(
  [() => props.active, groupId, sessionEpoch],
  ([active], before) => {
    if (!active) return
    browseAuthError.value = false
    if (before && (before[1] !== groupId.value || before[2] !== sessionEpoch.value)) choose({ bucket: '', nodeId: null })
    typedRun++
    typedError.value = null
    resolving.value = false
    void preselect()
  },
  { immediate: true },
)
</script>

<template>
  <div class="sm:col-span-2" role="group" :aria-labelledby="`${uid}-target`">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 text-xs">
      <p :id="`${uid}-target`" class="font-medium text-foreground">Target bucket</p>
      <!-- The group of the top bar receives the import; behind the dialog nobody reads it. -->
      <p v-if="groupName" class="text-muted-foreground">Group: <span class="text-foreground">{{ groupName }}</span></p>
    </div>
    <div v-if="bucket" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
      <Package class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate font-medium text-foreground" :title="bucket">{{ bucket }}</span>
      <span v-if="nodeId || localNodeId" class="inline-flex shrink-0 items-baseline gap-1.5 text-xs text-muted-foreground max-sm:order-last max-sm:basis-full max-sm:pl-7">Node: <NodeLabel :node-id="(nodeId || localNodeId)!" size="sm" class="text-foreground" /></span>
      <Button variant="outline" size="sm" @click="choose({ bucket: '', nodeId: null })">Change</Button>
    </div>
    <div v-else-if="groupId" class="mt-1 space-y-2">
      <BucketChooser :group-id="groupId" @choose="(found) => choose({ bucket: found.bucket, nodeId: place(found.nodeId) })" />
      <div class="flex items-center gap-2">
        <Input :id="`${uid}-bucket`" v-model="typed" placeholder="bucket-name" aria-label="Type a bucket name" class="h-8 flex-1 font-mono text-xs" @keydown.enter.prevent="useTyped" />
        <Button variant="outline" size="sm" :disabled="!typed.trim() || resolving" @click="useTyped">Use name</Button>
      </div>
      <p v-if="typedError" class="text-xs text-destructive">{{ typedError }}</p>
    </div>
    <p v-else class="mt-1 text-xs text-muted-foreground">Choose a group in the top bar</p>
  </div>
  <div class="sm:col-span-2">
    <label :for="`${uid}-prefix`" class="flex h-5 items-center text-xs font-medium text-foreground">Files folder</label>
    <div class="mt-1 flex items-center gap-2">
      <Input :id="`${uid}-prefix`" v-model="prefix" placeholder="Bucket root" class="min-w-0 flex-1" />
      <Button v-if="canBrowse && !authRejected && bucket" variant="outline" class="px-3" :aria-expanded="browserOpen" @click="browserOpen = !browserOpen">
        <FolderOpen class="size-4" /> Choose folder
      </Button>
    </div>
  </div>

  <div v-if="browserOpen && canBrowse && bucket" class="space-y-2 rounded-md border border-border p-2 sm:col-span-2">
    <ObjectBrowserPanel :bucket="bucket" :group-id="groupId" :node-id="nodeId" :prefix="prefix" @navigate="onNavigate" @auth-error="onBrowseFailure" />
    <div class="flex flex-wrap items-center gap-2">
      <Input
        v-model="newSegment"
        class="h-8 w-44 font-mono text-xs"
        placeholder="new-subfolder"
        aria-label="New subfolder name"
        @keydown.enter.prevent="addSegment"
      />
      <Button variant="outline" size="sm" :disabled="segmentInvalid" @click="addSegment">
        <FolderPlus class="size-3.5" /> Add subfolder
      </Button>
      <span class="text-xs text-muted-foreground">The folder does not have to exist, the import creates it.</span>
    </div>
  </div>

  <p v-if="bucket && browseHint" class="text-xs text-muted-foreground sm:col-span-2">{{ browseHint }}</p>
</template>
