<script setup lang="ts">
// The last part of the builder: the name, the address made from it, the Dataset whose Git repository
// keeps the files, and the node, when more than one hosts applets for the group.
import { computed, ref } from 'vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import { datasetName, EXISTING_DATASET_LINE, NEW_DATASET, NEW_DATASET_WORDS, proposedNames } from '@/lib/applets/steps'
import { slugOf } from '@/lib/applets/spec'
import { useBuilderPage } from './page'

const props = defineProps<{ taken?: boolean }>()
const { builder, choices, host, groupName, change } = useBuilderPage()
const draft = builder.draft
const problem = ref<string | null>(null)
const placeholder = computed(() => proposedNames(draft.spec)[0] ?? '')
const datasetOptions = computed(() => choices.writable.value.map((entry) => ({ value: entry.id, label: entry.name })))
const keepsNew = computed(() => draft.dataset === NEW_DATASET)
const nowhere = computed(() => !choices.mayCreateDataset.value && choices.datasetState.value === 'ready' && !datasetOptions.value.length)
const hostOptions = computed(() => choices.hosts.value.map((entry) => ({ value: entry.peer, label: entry.name })))

async function setName(value: string) {
  draft.name = value
  if (!draft.slugTyped) draft.slug = slugOf(value)
  problem.value = null
}
function setSlug(value: string) {
  draft.slugTyped = true
  draft.slug = value
}
async function set(input: Record<string, unknown>) {
  problem.value = await change('name', input)
}
const slugProblem = computed(() => (props.taken ? 'This address is taken. Choose another one.' : draft.slug && slugOf(draft.slug) !== draft.slug ? 'Lower case letters, digits and hyphens, not at the start or end.' : null))
</script>

<template>
  <div class="space-y-4">
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1 text-xs font-medium text-foreground">Name<Input :model-value="draft.name" :placeholder="placeholder" aria-label="Name" data-builder-name @update:model-value="(value: string | number) => setName(String(value))" /></label>
      <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">
        Address
        <span class="flex min-w-0 items-center gap-1.5">
          <Input class="max-w-xs" :model-value="draft.slug" :invalid="slugProblem ? 'error' : undefined" placeholder="leaf-area" spellcheck="false" aria-label="Address" data-builder-slug @update:model-value="(value: string | number) => setSlug(String(value))" />
          <span v-if="host" class="shrink-0 font-mono font-normal text-muted-foreground">.{{ host.domain }}</span>
        </span>
        <span class="block font-normal" :class="slugProblem ? 'text-destructive' : 'text-muted-foreground'" :role="slugProblem ? 'alert' : undefined">{{ slugProblem ?? 'Lower case letters, digits and hyphens.' }}</span>
      </label>
      <fieldset class="space-y-2 sm:col-span-2" data-builder-source>
        <legend class="text-xs font-medium text-foreground">Source kept in</legend>
        <p v-if="nowhere" class="text-xs text-destructive" role="alert">You may not create a Dataset in {{ groupName }} and may change none of its Datasets, so the applet's files have nowhere to go. A group admin can give you write access to the group's metadata.</p>
        <template v-else>
          <label v-if="choices.mayCreateDataset.value" class="flex items-start gap-2 text-xs text-foreground">
            <input type="radio" name="builder-source" :checked="keepsNew" class="mt-0.5" data-builder-keep="new" @change="set({ dataset: NEW_DATASET })" />
            <span><span class="font-medium">{{ NEW_DATASET_WORDS }}</span><span class="block text-muted-foreground">Named {{ datasetName(draft.name || placeholder) }}, in {{ groupName }}. Nothing else changes.</span></span>
          </label>
          <p v-else class="text-xs text-muted-foreground">You may not create a Dataset in {{ groupName }}, so the files go to a Dataset you may change.</p>
          <label class="flex items-start gap-2 text-xs text-foreground">
            <input v-if="choices.mayCreateDataset.value" type="radio" name="builder-source" :checked="!keepsNew" class="mt-0.5" data-builder-keep="existing" @change="set({ dataset: null })" />
            <span class="min-w-0 flex-1 space-y-1">
              <span class="font-medium">A Dataset that exists</span>
              <Select v-if="!keepsNew || !choices.mayCreateDataset.value" :model-value="keepsNew ? '' : draft.dataset ?? ''" :options="datasetOptions" placeholder="Choose a Dataset" aria-label="Source kept in" class="max-w-sm" data-builder-dataset @update:model-value="(value: string) => set({ dataset: value })" />
              <span v-if="!keepsNew || !choices.mayCreateDataset.value" class="block text-muted-foreground">{{ EXISTING_DATASET_LINE }}</span>
              <span v-if="choices.datasetState.value === 'failed'" class="block text-destructive">The Datasets of {{ groupName }} could not be read.</span>
            </span>
          </label>
        </template>
      </fieldset>
      <label v-if="hostOptions.length > 1" class="space-y-1 text-xs font-medium text-foreground">
        Node<Select :model-value="host?.peer ?? ''" :options="hostOptions" placeholder="Choose a node" aria-label="Node" data-builder-node @update:model-value="(value: string) => set({ node: value })" />
        <span class="block font-normal text-muted-foreground">The applet lives on this node.</span>
      </label>
    </div>
    <p class="text-xs text-muted-foreground">It stays private. Nobody else sees it until a version is approved.</p>
    <Notice v-if="problem" tone="error" role="alert">{{ problem }}</Notice>
  </div>
</template>
