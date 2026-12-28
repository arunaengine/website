<script setup lang="ts">
// Where a run writes its results: a bucket of the run's group and a folder, next to the first
// input unless the user picks another place. The Provenance Run Crate is written by default; a
// results dataset with a title and a description is optional.
import { FolderOutput } from '@lucide/vue'
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Switch from '@/components/ui/Switch.vue'
import Textarea from '@/components/ui/Textarea.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ValueInput from '@/components/metadata/editor/ValueInput.vue'
import BucketChooser from './BucketChooser.vue'
import { folderOf, type OutputTarget, type ResultsDataset } from '@/composables/useWorkflowLaunch'
import type { ApiClientOptions } from '@/lib/api'
import { LICENSE_PRESETS } from '@/lib/crate/editor'

const props = defineProps<{
  target: OutputTarget
  crate: boolean
  dataset: ResultsDataset
  groupId?: string
  /** The dataset needs a title and a description. */
  datasetProblem?: string | null
  /** A run on this computer: its node's API lists the buckets this computer holds. */
  localClient?: ApiClientOptions | null
  localNode?: string | null
}>()
const emit = defineEmits<{
  (e: 'update:target', value: OutputTarget): void
  (e: 'update:crate', value: boolean): void
  (e: 'update:dataset', value: ResultsDataset): void
}>()

const choosing = ref(false)
// The whole place, once a bucket is known; until then the bucket row says it follows the first input.
const written = computed(() => (props.target.bucket ? `${props.target.bucket}/${folderOf(props.target.prefix)}` : ''))
const setDataset = (patch: Partial<ResultsDataset>) => emit('update:dataset', { ...props.dataset, ...patch })
</script>

<template>
  <div class="space-y-5">
    <div class="grid gap-x-6 gap-y-2 text-sm sm:gap-y-4 sm:grid-cols-[11.5rem_minmax(0,1fr)] sm:items-center">
      <span class="font-medium text-foreground">Bucket</span>
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <template v-if="target.bucket">
          <span class="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{{ target.bucket }}</span>
          <NodeLabel v-if="target.nodeId" :node-id="target.nodeId" class="mr-auto text-muted-foreground *:text-[13px]" />
        </template>
        <span v-else class="flex-1 text-foreground">Same as the first input</span>
        <Button variant="outline" size="sm" @click="choosing = true">Choose bucket</Button>
      </div>
      <label for="output-prefix" class="self-start pt-3 sm:pt-2 font-medium text-foreground">Folder</label>
      <div class="min-w-0 space-y-1">
        <Input id="output-prefix" :model-value="target.prefix" class="font-mono" placeholder="results/" @update:model-value="(text: string | number) => emit('update:target', { ...target, prefix: String(text) })" />
        <p v-if="written" class="break-all text-xs text-muted-foreground" data-written>{{ written }}</p>
      </div>
    </div>

    <div class="divide-y divide-border-subtle border-t border-border-subtle text-sm">
      <label class="flex cursor-pointer items-center justify-between gap-4 py-3.5">
        <span class="flex items-center gap-1.5 font-medium text-foreground">Save run record <InfoHint label="Records inputs, tools and results as a Provenance Run Crate." name="About the run record" /></span>
        <Switch :checked="crate || dataset.enabled" :disabled="dataset.enabled" aria-label="Keep a record of this run" @update:checked="(on: boolean) => emit('update:crate', on)" />
      </label>
      <label class="flex cursor-pointer items-center justify-between gap-4 pt-3.5">
        <span class="font-medium text-foreground">Create results dataset</span>
        <Switch :checked="dataset.enabled" aria-label="Describe the results as a dataset" @update:checked="(on: boolean) => setDataset({ enabled: on })" />
      </label>
    </div>

    <div v-if="dataset.enabled" class="grid gap-x-6 gap-y-3 rounded-lg border border-border p-4 text-sm sm:grid-cols-[7rem_1fr] sm:items-center">
      <label for="results-title" class="text-muted-foreground">Title</label>
      <Input id="results-title" :model-value="dataset.name" @update:model-value="(text: string | number) => setDataset({ name: String(text) })" />
      <label for="results-description" class="self-start pt-2 text-muted-foreground">Description</label>
      <Textarea id="results-description" :model-value="dataset.description" class="min-h-20 font-sans" @update:model-value="(text: string) => setDataset({ description: text })" />
      <span class="text-muted-foreground">License</span>
      <ValueInput class="min-w-0" :model-value="{ kind: 'url', value: dataset.license }" label="License" :presets="LICENSE_PRESETS" @update:model-value="(next) => setDataset({ license: next.value })" />
      <span class="text-muted-foreground">Public</span>
      <label class="flex items-center gap-2">
        <Switch :checked="dataset.public" aria-label="Anyone may read the dataset" @update:checked="(on: boolean) => setDataset({ public: on })" />
        Anyone may read the dataset
      </label>
      <p v-if="datasetProblem" class="text-xs text-destructive sm:col-span-2">{{ datasetProblem }}</p>
    </div>

    <DetailDialog :open="choosing" fit @update:open="(value: boolean) => (choosing = value)">
      <template #header>
        <DialogTitle :icon="FolderOutput">Results location</DialogTitle>
        <DialogDescription class="sr-only">A bucket of the run's group; the run writes there on the node that holds it.</DialogDescription>
      </template>
      <BucketChooser :group-id="groupId" :client="localClient" :node-id="localNode" ordinary :feature="localClient ? undefined : 'workflows'" @choose="(chosen) => { emit('update:target', { ...target, bucket: chosen.bucket, nodeId: chosen.nodeId }); choosing = false }" />
    </DetailDialog>
  </div>
</template>
