<script setup lang="ts">
// Picks the bucket and folder a kernel file is copied into. The browsed
// folder is the target, the way the crate transfer dialog picks its prefix.
import { Copy } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import BucketChooser from '@/components/compute/workflows/BucketChooser.vue'
import ObjectBrowserPanel from '@/components/data/ObjectBrowserPanel.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'

const props = defineProps<{
  open: boolean
  /** What is copied, named in the title and on the button. */
  source: string
  /** Files below a folder source; a single file counts one. */
  count: number
  groupId?: string | null
  busy?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  /** `nodeId`: the node holding the bucket; null is the connected node. */
  (e: 'copy', target: { bucket: string; prefix: string; nodeId: string | null }): void
}>()

const { isLocalNode } = useRealmNodes()
const bucket = ref('')
const prefix = ref('')
// The bucket is searched on the nodes and chosen with the node that holds it, so two buckets of
// one name on different nodes stay apart. Null is the connected node.
const nodeId = ref<string | null>(null)

const target = computed(() => `s3://${bucket.value || 'bucket'}/${prefix.value ? `${prefix.value}/` : ''}`)
const label = computed(() => (props.count === 1 ? props.source : `${props.count} files`))

function onNavigate(location: { bucket: string; prefix: string }) {
  if (location.bucket !== bucket.value) return
  prefix.value = location.prefix.replace(/\/+$/, '')
}

// Another bucket is another key space; the picked folder never carries over.
function pickBucket(next: { bucket: string; nodeId: string }) {
  bucket.value = next.bucket
  nodeId.value = isLocalNode(next.nodeId) ? null : next.nodeId
  prefix.value = ''
}

watch(() => props.open, (open) => {
  if (!open) return
  bucket.value = ''
  nodeId.value = null
  prefix.value = ''
}, { immediate: true })

function confirm() {
  if (!bucket.value || props.busy) return
  emit('copy', { bucket: bucket.value, prefix: prefix.value ? `${prefix.value}/` : '', nodeId: nodeId.value })
}
</script>

<template>
  <Dialog :open="props.open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Copy">Copy to bucket</DialogTitle>
        <DialogDescription>Choose the bucket and folder that receives a copy of {{ label }}.</DialogDescription>
      </DialogHeader>

      <div class="space-y-3">
        <div>
          <p class="text-xs font-medium text-foreground">Bucket</p>
          <div v-if="bucket" class="mt-1 flex items-center gap-2 text-xs">
            <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ bucket }}</span>
            <Button variant="outline" size="sm" @click="bucket = ''">Change</Button>
          </div>
          <BucketChooser v-else :group-id="groupId ?? undefined" class="mt-1" @choose="pickBucket" />
        </div>
        <div v-if="bucket" class="rounded-md border border-border p-2">
          <ObjectBrowserPanel :key="`${nodeId}/${bucket}`" flush :bucket="bucket" :node-id="nodeId" :group-id="groupId ?? undefined" @navigate="onNavigate" />
        </div>
        <p class="truncate font-mono text-xs text-muted-foreground" :title="target">{{ target }}</p>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="!bucket || busy" @click="confirm">{{ busy ? 'Copying…' : `Copy ${label}` }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
