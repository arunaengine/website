<script setup lang="ts">
// Creates a branch or a tag from a branch, tag or version.
import { GitFork } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import type { DatasetHistoryState } from '@/composables/useDatasetHistory'
import { createBranch, createTag } from '@/lib/api'
import { branchLabel, shortVersion, TAG_PREFIX, writeMessage } from '@/lib/versions'

const props = defineProps<{ history: DatasetHistoryState; kind: 'branch' | 'tag'; source: string }>()
const emit = defineEmits<{ (e: 'created', name: string): void }>()
const open = defineModel<boolean>('open', { required: true })

const name = ref('')
const from = ref(props.source)
const busy = ref(false)
const error = ref('')

watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = ''
  from.value = props.source
  error.value = ''
}, { immediate: true })

// Branches in their order, then tags; a version picked in the list leads.
const options = computed(() => {
  const list = [
    ...(props.history.branches.value ?? []).map((branch) => ({ value: branch.name, label: branchLabel(branch.name) })),
    ...props.history.tags.value.map((tag) => ({ value: TAG_PREFIX + tag.name, label: `Tag ${tag.name}` })),
  ]
  if (from.value && !list.some((option) => option.value === from.value)) {
    list.unshift({ value: from.value, label: `Version ${shortVersion(from.value)}` })
  }
  return list
})

// A branch and a tag may share a name, so the version behind the choice is sent.
function chosenVersion(): string {
  const branch = props.history.branches.value?.find((entry) => entry.name === from.value)
  const tag = props.history.tags.value.find((entry) => TAG_PREFIX + entry.name === from.value)
  return (branch ?? tag)?.version ?? from.value
}

async function submit() {
  const wanted = name.value.trim()
  if (busy.value || !wanted || !from.value) return
  busy.value = true
  error.value = ''
  try {
    const documentId = props.history.documentId.value
    const client = props.history.client()
    if (props.kind === 'branch') await createBranch(documentId, { name: wanted, from: chosenVersion() }, client)
    else await createTag(documentId, { name: wanted, version: chosenVersion() }, client)
    open.value = false
    emit('created', wanted)
  } catch (err) {
    error.value = writeMessage(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle :icon="GitFork">{{ kind === 'branch' ? 'New branch' : 'Create tag' }}</DialogTitle>
        <DialogDescription v-if="kind === 'branch'">
          Draft until merged
        </DialogDescription>
        <DialogDescription v-else>A tag is a fixed name for one version, such as v1.0.</DialogDescription>
      </DialogHeader>
      <form class="grid gap-3" @submit.prevent="submit">
        <label class="grid gap-1.5 text-sm">
          <span class="font-medium text-foreground">Name</span>
          <Input v-model="name" :placeholder="kind === 'branch' ? 'draft/new-assay' : 'v1.0'" class="font-mono" />
        </label>
        <div class="grid gap-1.5 text-sm">
          <span class="font-medium text-foreground">{{ kind === 'branch' ? 'Start from' : 'Version' }}</span>
          <SearchableSelect v-model="from" :options="options" :aria-label="kind === 'branch' ? 'Start from' : 'Version'" />
        </div>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button type="submit" :disabled="busy || !name.trim()">{{ busy ? 'Creating…' : 'Create' }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
