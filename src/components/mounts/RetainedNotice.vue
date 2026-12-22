<script setup lang="ts">
// The count of writes the file server kept for a bucket, shown to its admins on the bucket page.
// It shows only when the bucket's node named a count above zero; a refusal or silence shows nothing.
// Without a long-lived key there the count cannot be read, and the page is told the node's name.
import { computed, ref, watch } from 'vue'
import { ArchiveRestore } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import RetainedDialog from '@/components/mounts/RetainedDialog.vue'
import { useListNodes } from '@/components/settings/nodeLists'
import { useAruna } from '@/composables/useAruna'
import { listRetained, readAll } from '@/lib/api'
import { listDeviceCredentials } from '@/lib/deviceApi'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { bucketKeys, type MountTarget } from '@/lib/mounts/rules'

const props = defineProps<{ target: MountTarget }>()
const emit = defineEmits<{ (e: 'unknown', node: string): void }>()

const { userInfo } = useAruna()
const listNodes = useListNodes()
const node = computed(() => {
  const id = props.target.nodeId
  return (id ? listNodes.value.find((entry) => entry.nodeId === id) : listNodes.value.find((entry) => entry.local)) ?? null
})
const bucketAdmin = computed(() => {
  const group = userInfo.value?.groups.find((entry) => entry.group_id === props.target.groupId)
  return Boolean(group && ownRolesWrite(group.roles, `/${userInfo.value?.realm.realm_id ?? ''}/g/${group.group_id}/admin/**`))
})

const count = ref(0)
// The node listed the person's keys and none of the group is long-lived there: retained writes cannot be read.
const noKey = ref(false)
const open = ref(false)
let reads = 0

async function load(): Promise<void> {
  const mine = ++reads
  count.value = 0
  noKey.value = false
  const at = node.value
  const target = props.target
  if (!at || !bucketAdmin.value || target.distributed) return
  try {
    const keys = bucketKeys(await listDeviceCredentials({ baseUrl: at.client.baseUrl ?? '', token: at.client.token }), target.groupId, Date.now())
    if (mine !== reads) return
    if (!keys[0]) return void (noKey.value = true)
    const found = await readAll((cursor) => listRetained(target.bucket, keys[0]!.access_key_id, at.client, cursor))
    if (mine === reads) count.value = found.length
  } catch {
    // Without an answer the count is unknown, so nothing is shown.
  }
}

// Each source is compared on its own: the page hands over a new target object on every render.
watch([() => props.target.bucket, () => props.target.nodeId, () => props.target.groupId, () => node.value?.nodeId, bucketAdmin], load, { immediate: true })
watch(noKey, (value) => emit('unknown', value ? node.value?.label ?? 'its node' : ''), { immediate: true })
// What was published or discarded in the dialog leaves the count.
watch(open, (value) => {
  if (!value) void load()
})
</script>

<template>
  <Notice v-if="count > 0" tone="warning" data-retained>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span>{{ count }} retained {{ count === 1 ? 'write waits' : 'writes wait' }} to be published or discarded.</span>
      <Button variant="outline" size="sm" @click="open = true"><ArchiveRestore class="h-3.5 w-3.5" /> Retained writes</Button>
    </div>
  </Notice>
  <RetainedDialog v-model:open="open" :target="props.target" />
</template>
