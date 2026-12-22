<script setup lang="ts">
// Merges a draft or a kept change, after showing what it changes on the target. A kept change
// that clashes becomes a draft; a 409 lists what both sides changed differently.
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
import Spinner from '@/components/ui/Spinner.vue'
import type { DatasetHistoryState } from '@/composables/useDatasetHistory'
import { ApiError, compareVersions, createBranch, type MergeConflictBody, type MergeResult } from '@/lib/api'
import { fileChangeLabel, mergePreview, valueText, writeMessage, type MergePreview } from '@/lib/versions'
import { errorMessage } from '@/lib/utils'
import { ChevronDown, GitCompare, GitMerge } from '@lucide/vue'

const props = defineProps<{
  history: DatasetHistoryState
  source: string
  target: string
  title?: string
  /** One line on where the change comes from. */
  intro?: string
  /** Offers an optional merge message. */
  withMessage?: boolean
  /** Base and head of the source, for the preview; base '' is the empty dataset. */
  base?: string
  head?: string
  /** A kept change: when it clashes, it becomes a draft from this version instead. */
  kept?: string
  /** Absent for a kept tag, which can only be discarded, and for a reader. */
  run?: (message: string | undefined) => Promise<MergeResult>
  discard?: () => void
  /** Shown instead of the actions to a person who may only look. */
  readOnly?: string
}>()
const emit = defineEmits<{ (e: 'merged', result: MergeResult): void; (e: 'stale'): void; (e: 'drafted', name: string): void }>()
const open = defineModel<boolean>('open', { required: true })

const message = ref('')
const busy = ref(false)
const error = ref('')
const conflict = ref<MergeConflictBody | null>(null)
// The source or target moved after the preview: this merge can only be opened again.
const stale = ref(false)
const preview = ref<MergePreview | null>(null)
const previewError = ref('')
const loading = ref(false)

let token = 0
async function loadPreview() {
  const current = ++token
  preview.value = null
  previewError.value = ''
  if (props.base === undefined || !props.head) return
  const documentId = props.history.documentId.value
  const from = props.base || undefined
  loading.value = true
  try {
    const [own, theirs] = await Promise.all([
      compareVersions(documentId, props.head, from, props.history.client()),
      compareVersions(documentId, props.target, from, props.history.client()),
    ])
    if (current === token && documentId === props.history.documentId.value) preview.value = mergePreview(own, theirs)
  } catch (err) {
    if (current === token) previewError.value = errorMessage(err)
  } finally {
    if (current === token) loading.value = false
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  message.value = ''
  error.value = ''
  conflict.value = null
  stale.value = false
  void loadPreview()
}, { immediate: true })

const clashes = computed(() => preview.value?.clashes ?? 0)
// A kept change that is known to clash offers the draft, never a merge that can only fail.
const toDraft = computed(() => Boolean(props.kept) && (clashes.value > 0 || conflict.value !== null))
// The intro line describes the dialog when the header has no line of its own.
const described = computed(() => Boolean(conflict.value || props.readOnly || (props.target === 'main' && props.run && !toDraft.value)))
const labels = computed(() => new Map((preview.value?.entities ?? []).map((row) => [row.entity.id, row.entity.label])))

function conflictOf(err: unknown): MergeConflictBody | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  const body = err.details as Partial<MergeConflictBody> | undefined
  if (!Array.isArray(body?.files) && !Array.isArray(body?.properties)) return null
  return { files: body?.files ?? [], properties: body?.properties ?? [] }
}

async function submit() {
  if (busy.value || !props.run) return
  busy.value = true
  error.value = ''
  try {
    const result = await props.run(message.value.trim() || undefined)
    open.value = false
    emit('merged', result)
  } catch (err) {
    conflict.value = conflictOf(err)
    stale.value = err instanceof ApiError && err.status === 412
    if (stale.value) {
      const moved = props.kept ? props.target : `${props.source} or ${props.target}`
      error.value = `Nothing was merged: ${moved} changed after you opened this. Open the merge again to review the new version.`
      emit('stale')
    } else if (!conflict.value) error.value = writeMessage(err, props.target)
  } finally {
    busy.value = false
  }
}

// A draft of that name may exist from an earlier try; it then holds the same change.
async function makeDraft() {
  if (busy.value || !props.kept) return
  const name = `draft/kept-${props.kept.slice(0, 7)}`
  busy.value = true
  error.value = ''
  try {
    await createBranch(props.history.documentId.value, { name, from: props.kept }, props.history.client())
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'exists')) {
      error.value = writeMessage(err)
      busy.value = false
      return
    }
  }
  busy.value = false
  open.value = false
  emit('drafted', name)
}

const valueList = (values: unknown[]) => (values.length ? values.map(valueText).join(', ') : 'no value')
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :class="base !== undefined || conflict ? 'max-w-2xl' : 'max-w-md'">
      <DialogHeader>
        <DialogTitle :icon="kept || readOnly ? GitCompare : GitMerge">
          <span>{{ title ?? `Merge ${source} into ${target}` }}</span>
        </DialogTitle>
        <DialogDescription v-if="conflict">
          Nothing was merged. These were changed both in {{ source }} and on {{ target }}.
        </DialogDescription>
        <DialogDescription v-else-if="readOnly">{{ readOnly }}</DialogDescription>
        <DialogDescription v-else-if="target === 'main' && run && !toDraft">
          A merge makes its metadata the live metadata of this dataset.
        </DialogDescription>
        <DialogDescription v-else-if="!intro" class="sr-only">What the merge changes in the metadata of this dataset.</DialogDescription>
      </DialogHeader>

      <DialogDescription v-if="intro && !described">{{ intro }}</DialogDescription>
      <p v-else-if="intro" class="text-sm text-muted-foreground">{{ intro }}</p>

      <template v-if="conflict">
        <div v-if="conflict.properties.length" class="overflow-x-auto rounded-md border border-border">
          <table class="w-full text-sm">
            <thead class="bg-muted/30 text-xs text-muted-foreground">
              <tr>
                <th class="px-3 py-2 text-left font-semibold">Entity</th>
                <th class="px-3 py-2 text-left font-semibold">Property</th>
                <th class="px-3 py-2 text-left font-semibold">{{ kept ? 'This change' : source }}</th>
                <th class="px-3 py-2 text-left font-semibold">{{ target }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in conflict.properties" :key="`${entry.entity} ${entry.property}`" class="border-t border-border-subtle align-top">
                <td class="min-w-36 px-3 py-2">
                  <span class="font-medium text-foreground">{{ labels.get(entry.entity) || entry.entity }}</span>
                  <span v-if="labels.get(entry.entity)" class="block font-mono text-xs text-muted-foreground">{{ entry.entity }}</span>
                </td>
                <td class="whitespace-nowrap px-3 py-2 font-mono text-xs">{{ entry.property }}</td>
                <td class="px-3 py-2 text-xs">{{ valueList(entry.source) }}</td>
                <td class="px-3 py-2 text-xs">{{ valueList(entry.target) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="conflict.files.length" class="text-xs text-muted-foreground">Files changed on both sides: {{ conflict.files.join(', ') }}</p>
        <p class="text-sm text-muted-foreground">
          {{ kept
            ? 'Make a draft from this change. Set the values you want on the draft with Git, then merge the draft here.'
            : 'Set the values you want on the draft with Git, then merge again.' }}
        </p>
      </template>

      <template v-else-if="base !== undefined">
        <h3 class="flex items-center gap-2 text-sm font-medium text-foreground">
          <GitCompare class="h-4 w-4" aria-hidden="true" /> What it changes on {{ target }}
        </h3>
        <Spinner v-if="loading" label="Reading what it changes" show-label />
        <Notice v-else-if="previewError" tone="error">{{ previewError }}</Notice>
        <template v-else-if="preview">
          <Notice v-if="clashes" tone="warning">
            <strong>{{ clashes === 1 ? '1 value was' : `${clashes} values were` }} also changed on {{ target }}.</strong>
            {{ kept
              ? `So it cannot merge as it is. Make a draft from this change and settle ${clashes === 1 ? 'it' : 'them'} in the draft.`
              : 'The merge will stop there.' }}
          </Notice>
          <Notice v-if="preview.entities === null">The metadata of these versions cannot be compared. Only file changes are listed.</Notice>
          <p v-else-if="!preview.entities.length && !preview.files.length" class="text-sm text-muted-foreground">It changes nothing on {{ target }}.</p>
          <p v-else-if="!preview.entities.length" class="text-sm text-muted-foreground">No metadata changes.</p>
          <div v-else class="overflow-x-auto rounded-md border border-border">
            <table class="w-full text-sm">
              <thead class="bg-muted/30 text-xs text-muted-foreground">
                <tr>
                  <th class="px-3 py-2 text-left font-semibold">Entity</th>
                  <th class="px-3 py-2 text-left font-semibold">Property</th>
                  <th class="px-3 py-2 text-left font-semibold">On {{ target }} now</th>
                  <th class="px-3 py-2 text-left font-semibold">After the merge</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="row in preview.entities" :key="row.entity.id">
                  <tr v-for="(property, index) in row.properties" :key="property.name" class="border-t border-border-subtle align-top">
                    <td v-if="index === 0" :rowspan="row.properties.length" class="min-w-36 px-3 py-2">
                      <span class="font-medium text-foreground">{{ row.entity.label || row.entity.id }}</span>
                      <span v-if="row.entity.change === 'added'" class="ml-1.5 text-xs text-muted-foreground">added</span>
                      <span v-if="row.entity.label" class="block font-mono text-xs text-muted-foreground">{{ row.entity.id }}</span>
                    </td>
                    <td class="px-3 py-2">
                      <span class="whitespace-nowrap font-mono text-xs">{{ property.name }}</span>
                      <span v-if="property.both" class="block text-xs text-muted-foreground">Also changed on {{ target }}</span>
                    </td>
                    <td class="bg-status-failed-ground px-3 py-2 text-xs">
                      <span v-if="property.multiple" class="text-muted-foreground">{{ property.before.length ? 'Removed:' : 'Nothing removed' }}</span>
                      <span v-for="value in property.before" :key="value" class="block break-words">{{ value }}</span>
                    </td>
                    <td class="bg-status-ok-ground px-3 py-2 text-xs">
                      <span v-if="property.multiple" class="text-muted-foreground">{{ property.after.length ? 'Added:' : 'Nothing added' }}</span>
                      <span v-for="value in property.after" :key="value" class="block break-words">{{ value }}</span>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <details v-if="preview.files.length" class="group/files">
            <summary class="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm font-medium text-foreground">
              {{ preview.files.length === 1 ? '1 file changed' : `${preview.files.length} files changed` }}
              <ChevronDown class="size-4 shrink-0 transition-transform group-open/files:rotate-180" aria-hidden="true" />
            </summary>
            <ul class="mt-2 space-y-1 text-xs">
              <li v-for="file in preview.files" :key="file.path">
                <span class="inline-block w-20 text-muted-foreground">{{ fileChangeLabel(file.change) }}</span> <span class="font-mono">{{ file.path }}</span>
              </li>
            </ul>
          </details>
        </template>
      </template>

      <label v-if="withMessage && !conflict" class="grid gap-1.5 text-sm">
        <span class="font-medium text-foreground">Message</span>
        <Input v-model="message" :placeholder="`Merge ${source} into ${target}`" />
      </label>

      <Notice v-if="error" tone="error">{{ error }}</Notice>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">{{ conflict || stale || readOnly || !run ? 'Close' : 'Cancel' }}</Button></DialogClose>
        <Button v-if="discard && !readOnly" variant="outline" :disabled="busy" @click="discard">Discard</Button>
        <Button v-if="toDraft && !readOnly" :disabled="busy" @click="makeDraft">Make a draft from this change</Button>
        <Button v-else-if="run && !conflict && !stale && !readOnly" :disabled="busy || loading" @click="submit">{{ busy ? 'Merging…' : 'Merge' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
