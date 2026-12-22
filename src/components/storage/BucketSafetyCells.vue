<script setup lang="ts">
// Two tiles of the bucket's summary: who may read it beyond its group, and its encryption, each as
// the group's roles and the node report it. What is not reported reads as unknown.
import { computed, toRef } from 'vue'
import { useRoute } from 'vue-router'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useBucketEncryption } from '@/composables/useBucketEncryption'
import { usePublicAccess } from '@/composables/usePublicAccess'
import { compressionSummary, lockView } from '@/lib/bucketEncryption'
import { rulesInBucket } from '@/lib/publicAccess'
import { Lock, LockOpen, Users } from '@lucide/vue'

const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null }>()

// A word is wider than a figure; on a phone it takes the line below the icon.
const WORD = 'block text-2xl leading-9 max-sm:whitespace-nowrap max-sm:pt-1.5 max-sm:text-base max-sm:leading-6'

const route = useRoute()
const tabRoute = (tab: string) => ({ query: { ...route.query, tab } })

const access = usePublicAccess(toRef(props, 'groupId'))
const accessView = computed(() => {
  if (access.error.value) return { value: 'Unknown', note: 'Roles could not be read' }
  if (!access.detail.value) return null
  if (access.isPublic(props.nodeId, { kind: 'bucket', bucket: props.bucket, key: '' })) return { value: 'Public', note: 'Everyone can read' }
  const rules = rulesInBucket(access.role.value, access.root(props.nodeId), props.bucket).length
  return { value: 'Group only', note: rules ? `${rules} public ${rules === 1 ? 'rule' : 'rules'}` : 'No public rules' }
})

const encryption = useBucketEncryption(toRef(props, 'bucket'), toRef(props, 'nodeId'), toRef(props, 'groupId'))
const encryptionView = computed(() => {
  const { state, status } = encryption
  if (state.value === 'loading') return null
  if (state.value !== 'ready' || !status.value) return { value: 'Unknown', note: state.value === 'refused' ? 'No access' : 'Not reported' }
  const lock = lockView(status.value)
  if (status.value.mode === 'off') return { value: lock.label, note: lock.label === 'Not encrypted' ? `Compression ${compressionSummary(encryption.compression.value, false).toLowerCase()}` : 'Older versions may be encrypted' }
  if (lock.label === 'Unknown') return { value: 'Encrypted', note: 'Lock state unknown' }
  const locked = /^Locked/.test(lock.label)
  return { value: locked ? 'Locked' : 'Encrypted', note: locked && lock.label === 'Locked' ? 'Needs a key to read' : lock.label }
})
</script>

<template>
  <OverviewCell v-if="groupId" label="Access" :icon="Users" :to="tabRoute('access')">
    <template #value><Skeleton v-if="!accessView" class="h-7 w-20" /><span v-else :class="WORD">{{ accessView.value }}</span></template>
    <span v-if="accessView?.note">{{ accessView.note }}</span>
  </OverviewCell>
  <OverviewCell label="Encryption" :icon="encryptionView?.value === 'Not encrypted' ? LockOpen : Lock" :to="tabRoute('encryption')">
    <template #value><Skeleton v-if="!encryptionView" class="h-7 w-28" /><span v-else :class="WORD">{{ encryptionView.value }}</span></template>
    <span v-if="encryptionView?.note">{{ encryptionView.note }}</span>
  </OverviewCell>
</template>
