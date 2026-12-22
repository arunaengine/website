<script setup lang="ts">
// A file, folder, path or sample sheet input of a workflow. Browse data opens a centered dialog
// on any readable bucket of the realm; a pick keeps the exact object version and the node that
// holds it. A file pattern is typed, since it names many files at once.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import InputLocalityHint from '@/components/compute/InputLocalityHint.vue'
import MiddleText from '@/components/compute/starts/MiddleText.vue'
import RemoteObjectPicker, { type RemotePick } from '@/components/compute/RemoteObjectPicker.vue'
import BucketChooser from './BucketChooser.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { PinnedInput } from '@/lib/api/workflows'
import { formatLabel } from '@/lib/workflows/portCompat'
import { isFastq } from '@/lib/workflows/sampleSheet'
import { fieldKind, takesText, type FormField } from '@/lib/workflows/schemaForm'
import { Files, FolderOpen, Package, Table2, X } from '@lucide/vue'

const props = defineProps<{
  field: FormField
  /** The pins of the field; a list for a field that takes many. */
  pins?: PinnedInput | PinnedInput[]
  /** The typed value of a pattern. */
  value?: unknown
  many?: boolean
  invalid?: boolean
  /** Addresses of picks their bucket no longer lists, such as inputs taken over from an earlier run. */
  gone?: string[]
  /** The value is an address to type as well as pick, as a start by hand sends it; no sample sheet is built. */
  typed?: boolean
}>()
const emit = defineEmits<{
  (e: 'bind', pins: PinnedInput[], many: boolean): void
  (e: 'text', value: string): void
  /** FASTQ files picked for a sample sheet field: the sheet is built from them first. */
  (e: 'sheet', files: PinnedInput[]): void
}>()

const { localNodeId } = useRealmNodes()
const list = computed<PinnedInput[]>(() => (Array.isArray(props.pins) ? props.pins : props.pins ? [props.pins] : []))
const kind = computed(() => (props.field.kind === 'array' && props.field.items ? fieldKind(props.field.items) : props.field.kind))
const folders = computed(() => kind.value === 'directory' || kind.value === 'path')

const takes = computed(() => takesText(props.field, formatLabel))
const empty = computed(() => !list.value.length && !(typeof props.value === 'string' && props.value) && !props.typed)

const browsing = ref(false)
const bucket = ref<{ bucket: string; nodeId: string } | null>(null)
const pickNote = ref<string | null>(null)

function open() {
  bucket.value = null
  pickNote.value = null
  browsing.value = true
}

function add(pick: RemotePick) {
  if (!bucket.value) return
  const node = bucket.value.nodeId || localNodeId.value || null
  const files = kind.value === 'directory' ? [] : pick.files.map((file) => ({ bucket: bucket.value!.bucket, key: file.key, version_id: file.versionId, source_node_id: node }))
  // A folder has no version of its own; the run reads it as it is when the run starts.
  const dirs = folders.value ? pick.folders.map((folder) => ({ bucket: bucket.value!.bucket, key: folder.prefix && folder.prefix.replace(/\/?$/, '/'), version_id: '', source_node_id: node })) : []
  const picked = [...files, ...dirs]
  if (!props.typed && props.field.kind === 'sample-sheet' && files.length && files.every((file) => isFastq(file.key))) {
    emit('sheet', files)
    browsing.value = false
    return
  }
  if (!picked.length) {
    pickNote.value = kind.value === 'directory' ? 'This input takes a folder.' : 'This input takes a file.'
    return
  }
  const next = props.many ? [...list.value, ...picked] : [picked[0]]
  emit('bind', next, Boolean(props.many))
  browsing.value = false
}

// The file name, and the folder end of a folder, stay readable.
function nameTail(key: string): number {
  return Math.min(40, Math.max(18, (key.replace(/\/$/, '').split('/').pop() ?? key).length + 2))
}

function remove(index: number) {
  // A sample sheet travels with the reads it names; removing any part removes the sheet.
  if (props.field.kind === 'sample-sheet') return emit('bind', [], false)
  emit('bind', list.value.filter((_, at) => at !== index), Boolean(props.many))
}
</script>

<template>
  <div class="space-y-1.5">
    <template v-if="kind === 'pattern'">
      <Input
        :id="`field-${field.pointer}`"
        :model-value="typeof value === 'string' ? value : ''"
        class="h-8 font-mono text-xs"
        placeholder="s3://bucket/reads/*.fastq.gz"
        :aria-label="field.title"
        :invalid="invalid ? 'error' : undefined"
        @update:model-value="(text: string | number) => emit('text', String(text))"
      />
      <p class="text-xs text-muted-foreground">A glob of files; the node lists them when the run starts.</p>
    </template>
    <template v-else>
      <ul v-if="list.length" class="divide-y divide-border-subtle rounded-md border border-border text-xs">
        <li v-for="(pin, index) in list" :key="`${pin.bucket}/${pin.key}/${pin.version_id}`" class="flex items-start gap-2 px-3 py-1.5">
          <div class="min-w-0 flex-1 space-y-0.5">
            <MiddleText :text="`s3://${pin.bucket}/${pin.key}`" :tail="nameTail(pin.key)" class="font-mono text-foreground" />
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span v-if="gone?.includes(`s3://${pin.bucket}/${pin.key}`)" class="text-destructive" data-gone>No longer found</span>
              <span v-else-if="pin.version_id" class="hash text-muted-foreground" :title="pin.version_id">version {{ pin.version_id.slice(0, 8) }}</span>
              <span v-else class="text-muted-foreground">Latest at run start</span>
              <NodeLabel v-if="pin.source_node_id" :node-id="pin.source_node_id" size="sm" />
              <InputLocalityHint :url="`s3://${pin.bucket}/${pin.key}`" :node-id="pin.source_node_id ?? null" />
            </div>
          </div>
          <IconButton :label="`Remove ${pin.key}`" @click="remove(index)"><X class="size-3.5" /></IconButton>
        </li>
      </ul>
      <!-- Nothing chosen yet: what the input takes, the author's words on it and the way to it, as one clear place. -->
      <div v-if="empty" class="flex min-h-20 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-dashed bg-guide px-4 py-3.5" :class="invalid ? 'border-mark-failed' : 'border-guide-edge'" data-empty-input>
        <IconTile :icon="field.kind === 'sample-sheet' ? Table2 : folders ? FolderOpen : Files" />
        <span class="min-w-0 flex-1 basis-28">
          <span class="block text-sm font-medium text-foreground">{{ takes }}</span>
          <span v-if="field.description" class="block text-[13px] leading-[18px] text-muted-foreground" data-input-about>{{ field.description }}</span>
        </span>
        <Button :id="`field-${field.pointer}`" size="sm" @click="open"><FolderOpen class="size-3.5" /> Browse data</Button>
      </div>
      <div v-else class="flex flex-wrap items-center gap-2">
        <Button :id="`field-${field.pointer}`" :variant="list.length || value ? 'outline' : 'default'" size="sm" :class="invalid ? 'border-mark-failed' : ''" @click="open"><FolderOpen class="size-3.5" /> Browse data</Button>
        <Input
          v-if="typed && !list.length"
          :model-value="typeof value === 'string' ? value : ''"
          class="h-8 min-w-0 flex-1 basis-48 font-mono text-xs"
          placeholder="s3://bucket/folder/file"
          :aria-label="field.title"
          :invalid="invalid ? 'error' : undefined"
          @update:model-value="(text: string | number) => emit('text', String(text))"
        />
        <span v-else-if="!list.length && typeof value === 'string' && value" class="min-w-0 truncate font-mono text-xs text-foreground" :title="value" data-typed>{{ value }}</span>
      </div>
    </template>
    <p v-if="field.description && !empty && !typed" class="text-xs text-muted-foreground" data-input-about>{{ field.description }}</p>
    <div v-if="(typed && field.fileFormats.length) || field.secondaryFiles.length || field.kind === 'sample-sheet'" class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span v-if="typed && field.fileFormats.length">{{ takes }}</span>
      <span v-if="field.secondaryFiles.length">With <span class="font-mono">{{ field.secondaryFiles.join(', ') }}</span> next to it</span>
      <span v-if="field.kind === 'sample-sheet' && !typed" data-sheet-hint>Pick a sample sheet, or pick FASTQ files to build one.</span>
    </div>

    <DetailDialog :open="browsing" fit @update:open="(value: boolean) => (browsing = value)">
      <template #header>
        <DialogTitle :icon="bucket ? FolderOpen : Package">{{ bucket ? `Choose ${field.title.toLowerCase()}` : 'Choose a bucket' }}</DialogTitle>
        <DialogDescription>{{ takes }}</DialogDescription>
      </template>
      <div class="space-y-3">
        <template v-if="bucket">
          <div class="flex items-center gap-2 text-xs">
            <span class="min-w-0 flex-1 truncate font-mono text-foreground">{{ bucket.bucket }}</span>
            <NodeLabel :node-id="bucket.nodeId" size="sm" />
            <Button variant="outline" size="sm" @click="bucket = null">Choose another bucket</Button>
          </div>
          <RemoteObjectPicker :bucket="bucket.bucket" :node-id="bucket.nodeId" :reads="many || field.kind === 'sample-sheet'" @add="add" />
          <p v-if="pickNote" class="text-xs text-destructive">{{ pickNote }}</p>
        </template>
        <BucketChooser v-else @choose="(chosen) => (bucket = { bucket: chosen.bucket, nodeId: chosen.nodeId })" />
      </div>
    </DetailDialog>
  </div>
</template>
