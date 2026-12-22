<script setup lang="ts">
// The facts of one access key, for the phone, where its row shows only the key and when it ends.
import { computed } from 'vue'
import { KeyRound } from '@lucide/vue'
import DetailList from '@/components/ui/DetailList.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import { formatDateTime } from '@/lib/utils'

const props = defineProps<{
  open: boolean
  entry: { id: string; name?: string; group: string; node: string; kind: string; status: string; expires: string | null }
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const facts = computed(() => [
  { label: 'Access key', value: props.entry.id, mono: true },
  { label: 'Group', value: props.entry.group },
  { label: 'Node', value: props.entry.node },
  { label: 'Kind', value: props.entry.kind },
  ...(props.entry.status === 'active' ? [] : [{ label: 'State', value: props.entry.status.charAt(0).toUpperCase() + props.entry.status.slice(1) }]),
  { label: 'Expires', value: props.entry.expires ? formatDateTime(props.entry.expires) : 'Never' },
])
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-lg">
      <DialogHeader>
        <DialogTitle :icon="KeyRound">{{ entry.name ?? 'Access key' }}</DialogTitle>
        <DialogDescription class="sr-only">Group, node and expiry of this key</DialogDescription>
      </DialogHeader>
      <DetailList :items="facts" />
    </DialogContent>
  </Dialog>
</template>
