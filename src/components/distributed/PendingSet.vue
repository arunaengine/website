<script setup lang="ts">
// A distributed bucket that stayed pending with no admitted member holds no data. Its row says so,
// and a group admin can delete the record with every member bucket that was created.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import IconButton from '@/components/ui/IconButton.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { apiErrorMessage } from '@/lib/api'
import { Trash2 } from '@lucide/vue'

const props = defineProps<{ groupId: string; setId: string; bucket: string; nodeId: string; admin: boolean }>()
const emit = defineEmits<{ (e: 'deleted'): void }>()

const { deleteDistributedBucket, getBucketDistribution, sessionEpoch } = useAruna()
const { isLocalNode } = useRealmNodes()

// Unknown and unreadable stay unmarked: only the set's own answer makes a row pending.
const pending = ref(false)
let run = 0
watch(
  [() => props.setId, () => props.bucket, () => props.nodeId, sessionEpoch],
  async ([setId, bucket, nodeId]) => {
    const asked = ++run
    pending.value = false
    const status = await getBucketDistribution(bucket, undefined, isLocalNode(nodeId) ? null : nodeId).catch(() => null)
    if (asked !== run || !status) return
    pending.value = status.set_id === setId && status.phase === 'pending' && !status.members.some((member) => member.admitted)
  },
  { immediate: true },
)

const open = ref(false)
const busy = ref(false)
const failure = ref<string | null>(null)
const description = computed(() => `No node admitted ${props.bucket}, so it holds no data. This deletes its record and every member bucket that was created.`)

function ask() {
  failure.value = null
  open.value = true
}

async function remove() {
  if (busy.value) return
  const epoch = sessionEpoch.value
  busy.value = true
  failure.value = null
  try {
    await deleteDistributedBucket(props.groupId, props.setId)
    if (epoch !== sessionEpoch.value) return
    open.value = false
    pending.value = false
    emit('deleted')
  } catch (cause) {
    if (epoch === sessionEpoch.value) failure.value = apiErrorMessage(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <template v-if="pending">
    <Badge state variant="warn" size="sm">Pending</Badge>
    <IconButton v-if="admin" label="Delete pending bucket" class="text-muted-foreground hover:text-destructive" @click="ask">
      <Trash2 class="h-3.5 w-3.5" />
    </IconButton>
    <ConfirmDialog
      v-if="admin"
      v-model:open="open"
      title="Delete pending bucket"
      :description="description"
      confirm-label="Delete pending bucket"
      :typed="bucket"
      :busy="busy"
      :error="failure"
      @confirm="remove"
    />
  </template>
</template>
