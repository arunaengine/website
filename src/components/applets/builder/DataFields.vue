<script setup lang="ts">
// The first part of the builder: what the applet does, and the CSV or TSV file it shows or the folder
// its uploads go to. A chart or table ships the file's rows in its version, as they are now.
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { SpecKind } from '@/lib/applets/spec'
import { formatBinary } from '@/lib/utils'
import type { FileChoice } from './choices'
import { KIND_CHOICES } from '@/lib/applets/steps'
import { useBuilderPage } from './page'

const { builder, choices, change } = useBuilderPage()
const spec = computed(() => builder.draft.spec)
const kindOptions = (Object.keys(KIND_CHOICES) as SpecKind[]).map((value) => ({ value, label: KIND_CHOICES[value] }))
const bucketOptions = computed(() => choices.buckets.value.map((entry) => ({ value: entry.bucket, label: entry.bucket })))
const file = computed(() => (spec.value.source?.type === 'file' ? spec.value.source : null))

const bucket = ref(file.value?.bucket ?? '')
const files = ref<FileChoice[]>([])
const listState = ref<'none' | 'loading' | 'ready' | 'failed'>('none')
const truncated = ref(false)
const typedKey = ref('')
const problem = ref<string | null>(null)
let listing = 0

async function listBucket(name: string) {
  const id = ++listing
  files.value = []
  truncated.value = false
  if (!name) {
    listState.value = 'none'
    return
  }
  listState.value = 'loading'
  try {
    const node = choices.buckets.value.find((entry) => entry.bucket === name)?.node ?? null
    const found = await choices.listFiles(name, node)
    if (id !== listing) return
    files.value = found.files
    truncated.value = found.truncated
    listState.value = 'ready'
  } catch {
    if (id === listing) listState.value = 'failed'
  }
}
watch(bucket, (name) => void listBucket(name), { immediate: true })
const fileOptions = computed(() => files.value.map((entry) => ({ value: entry.key, label: `${entry.key}, ${formatBinary(entry.size)}` })))

async function setKind(kind: string) {
  problem.value = await change('data', { kind: kind as SpecKind })
}

async function pickFile(key: string) {
  const kind = spec.value.kind
  if (!key || !bucket.value || (kind !== 'chart' && kind !== 'table')) return
  problem.value = null
  problem.value = await change('data', { kind, bucket: bucket.value, key })
}

const form = computed(() => spec.value.form)
const starterOptions = computed(() => [{ value: '', label: 'Nothing' }, ...choices.starters.value.map((entry) => ({ value: entry.automation_id, label: entry.name }))])
async function setForm(input: { bucket?: string; folder?: string; starts?: string | null }) {
  problem.value = await change('data', { kind: 'form', ...input })
}
const sample = computed(() => builder.table.value)
</script>

<template>
  <div class="space-y-4">
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1 text-xs font-medium text-foreground">What it does<Select :model-value="spec.kind ?? ''" :options="kindOptions" placeholder="Not chosen yet" aria-label="What it does" data-builder-kind @update:model-value="setKind" /></label>
    </div>

    <template v-if="spec.kind === 'chart' || spec.kind === 'table'">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">
          Bucket<Select v-model="bucket" :options="bucketOptions" placeholder="Choose a bucket" aria-label="Bucket" data-builder-bucket />
          <span v-if="choices.bucketState.value === 'loading'" class="block font-normal text-muted-foreground">Reading the buckets of the group.</span>
          <span v-else-if="choices.bucketState.value === 'failed'" class="block font-normal text-destructive">The buckets of the group could not be read.</span>
        </label>
        <label v-if="bucket" class="space-y-1 text-xs font-medium text-foreground">
          File<Select v-if="!truncated" :model-value="file?.bucket === bucket ? file.key : ''" :options="fileOptions" placeholder="Choose a CSV or TSV file" aria-label="File" data-builder-file @update:model-value="pickFile" />
          <Input v-else v-model="typedKey" placeholder="folder/table.csv" aria-label="Path of the file" @change="pickFile(typedKey)" />
          <span v-if="listState === 'loading'" class="block font-normal text-muted-foreground">Looking for CSV and TSV files.</span>
          <span v-else-if="listState === 'failed'" class="block font-normal text-destructive">The files of {{ bucket }} could not be read.</span>
          <span v-else-if="listState === 'ready' && !files.length && !truncated" class="block font-normal text-muted-foreground">{{ bucket }} holds no CSV or TSV file.</span>
          <span v-else-if="truncated" class="block font-normal text-muted-foreground">{{ bucket }} holds many files. Type the path of the file.</span>
        </label>
      </div>
      <p class="text-xs text-muted-foreground">The applet shows the rows as they are now. New rows need a new version.</p>
      <p v-if="builder.readState.value === 'reading'" class="flex items-center gap-2 text-xs text-muted-foreground"><Spinner class="size-3.5" /> Reading {{ file?.key }}</p>
      <Notice v-else-if="builder.readState.value === 'failed'" tone="error">{{ builder.readError.value }}</Notice>
      <div v-if="sample && file" class="surface-inline overflow-x-auto text-xs" data-builder-sample>
        <p class="border-b border-border/60 px-2.5 py-1.5 text-muted-foreground">{{ file.key }}: {{ sample.columns.length }} columns, {{ sample.rows.length.toLocaleString('en-US') }} rows<template v-if="sample.skipped">, {{ sample.skipped.toLocaleString('en-US') }} left out because their fields do not match the header</template>. The first {{ Math.min(5, sample.rows.length) }} rows:</p>
        <table class="w-full text-left">
          <thead class="bg-muted/60 text-muted-foreground"><tr><th v-for="column in sample.columns" :key="column.name" class="px-2.5 py-1.5 font-semibold">{{ column.name }}</th></tr></thead>
          <tbody><tr v-for="(row, index) in sample.rows.slice(0, 5)" :key="index" class="border-t border-border/60"><td v-for="(cell, cellIndex) in row" :key="cellIndex" class="whitespace-nowrap px-2.5 py-1.5 tabular-nums">{{ cell }}</td></tr></tbody>
        </table>
      </div>
    </template>

    <div v-else-if="spec.kind === 'form' && form" class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1 text-xs font-medium text-foreground">Uploads go to<Select :model-value="form.bucket ?? ''" :options="bucketOptions" placeholder="Choose a bucket" aria-label="Uploads go to" data-builder-upload-bucket @update:model-value="(value: string) => setForm({ bucket: value })" /></label>
      <label class="space-y-1 text-xs font-medium text-foreground">
        Folder<Input :model-value="form.prefix" placeholder="uploads/" aria-label="Folder" @update:model-value="(value: string | number) => setForm({ folder: String(value) })" />
        <span class="block font-normal text-muted-foreground">Each visitor writes below its own folder there.</span>
      </label>
      <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">
        Starts for each upload<Select :model-value="form.automation ?? ''" :options="starterOptions" aria-label="Starts for each upload" data-builder-starts @update:model-value="(value: string) => setForm({ starts: value || null })" />
        <span v-if="choices.startersState.value === 'ready' && !choices.starters.value.length" class="block font-normal text-muted-foreground">No workflow of the group has an Applet trigger. <RouterLink :to="{ name: 'workflow-new' }" class="text-primary hover:underline">Build one in the Studio</RouterLink></span>
        <span v-else class="block font-normal text-muted-foreground">Only a workflow with an Applet trigger. The link is made on the applet's Settings tab once it exists.</span>
      </label>
    </div>
    <Notice v-if="problem" tone="error" role="alert">{{ problem }}</Notice>
  </div>
</template>
