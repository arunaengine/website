<script setup lang="ts">
// Deleting a bucket stored on several nodes. The preview lists datasets that refer to it and says if the list is complete.
import { Trash2 } from '@lucide/vue'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useSetChanges } from '@/composables/useSetChanges'
import { coverageNotes, excludedNotes, useSetPreflight } from '@/composables/useSetPreflight'
import { degradedRanges, type DistributedBucket } from '@/lib/distribution'

const props = defineProps<{ open: boolean; bucket: DistributedBucket }>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'done', message: string): void
  (e: 'changed'): void
}>()

const { displayName, isLocalNode } = useRealmNodes()
const changes = useSetChanges(computed(() => props.bucket.live))

const typed = ref('')
const understood = ref(false)

// A real bucket asks the node, which names the datasets and says if every node answered.
// The connected node answers when it holds part of the bucket, else a member does.
const member = computed(() => (props.bucket.members.some((entry) => isLocalNode(entry.nodeId)) ? null : props.bucket.members[0]?.nodeId ?? null))
const lookup = useSetPreflight(computed(() => (props.open && props.bucket.live ? props.bucket.name : null)), member)
const linked = computed(() => lookup.preflight.value?.linked_datasets ?? [])
const notes = computed(() => {
  if (lookup.error.value) return [`The datasets could not be read: ${lookup.error.value}`]
  const coverage = lookup.preflight.value?.reference_coverage
  return coverage ? coverageNotes(coverage) : []
})
const left = computed(() => {
  const coverage = lookup.preflight.value?.reference_coverage
  return coverage ? excludedNotes(coverage) : []
})
const complete = computed(() => !lookup.loading.value && Boolean(lookup.preflight.value) && !notes.value.length)
const unreachable = computed(() => [...new Set(degradedRanges(props.bucket).map((range) => displayName(range.coordinator)))])
const ready = computed(() => typed.value === props.bucket.name && !lookup.loading.value && (complete.value || understood.value))

async function remove() {
  if (!props.bucket.live) {
    emit('done', `${props.bucket.name} would be fenced on every coordinator, then deleted node by node.`)
    emit('update:open', false)
    return
  }
  if (!(await changes.remove())) return
  emit('changed')
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent>
      <DialogHeader>
        <DialogTitle :icon="Trash2" danger>Delete {{ bucket.name }}</DialogTitle>
        <DialogDescription>
          Every coordinator stops writes first. Then every node deletes its own bucket in pages.
          A node that is offline does this when it returns.
        </DialogDescription>
      </DialogHeader>

      <div v-if="bucket.live" class="space-y-2">
        <div class="flex items-center gap-2">
          <h3 class="text-sm font-medium text-foreground">Datasets that link this bucket</h3>
          <Badge state v-if="!lookup.loading.value" :variant="complete ? 'success' : 'warn'" size="sm">{{ complete ? 'Complete' : 'Incomplete' }}</Badge>
        </div>
        <Spinner v-if="lookup.loading.value" label="Looking for datasets" />
        <template v-else>
          <ul v-if="linked.length" class="space-y-1 text-xs">
            <li v-for="document in linked" :key="document.document_id">
              <RouterLink :to="{ name: 'dataset', params: { id: document.document_id } }" class="font-medium text-primary hover:underline">
                {{ document.title || document.document_path }}
              </RouterLink>
            </li>
          </ul>
          <p v-else-if="lookup.preflight.value" class="text-xs text-muted-foreground">None you can read.</p>
          <Notice v-if="notes.length" tone="warning" title="The list may miss datasets" :lines="notes" />
          <Notice v-if="left.length" tone="info" title="Not in this list" :lines="left" />
          <button v-if="lookup.error.value" type="button" class="text-xs text-primary hover:underline" @click="lookup.reload()">Try again</button>
        </template>
        <p class="text-xs text-muted-foreground">Datasets keep their entries. The files they point to are gone.</p>
      </div>

      <Notice v-if="unreachable.length" tone="warning">
        {{ unreachable.join(', ') }} is unreachable. The last step waits until it is back.
      </Notice>
      <Notice v-if="changes.failure.value" tone="error">{{ changes.failure.value }}</Notice>

      <label v-if="!complete" class="flex items-start gap-2 text-xs">
        <input v-model="understood" type="checkbox" class="mt-0.5" />
        <span>I understand that the list above may be incomplete.</span>
      </label>
      <div class="space-y-1">
        <label class="text-xs font-medium text-foreground" for="dm-delete-name">Type the bucket name to confirm</label>
        <Input id="dm-delete-name" v-model="typed" class="font-mono text-xs" :placeholder="bucket.name" />
      </div>

      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
        <Button variant="destructive" :disabled="!ready || changes.busy.value" @click="remove">Delete bucket</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
