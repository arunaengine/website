<script setup lang="ts">
// "Upload files" into a folder of My files, through an S3 session that the node holding the bucket
// issues for the bucket's group. A send without an answer is reported, never repeated by itself.
import { computed, ref, watch } from 'vue'
import { Upload } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import { useAruna } from '@/composables/useAruna'
import { s3ErrorMessage, useS3, type UploadHandle } from '@/composables/useS3'
import { formatCount } from '@/lib/formatCount'
import { formatBytes } from '@/lib/utils'

/** A folder a person may write into, on the node that holds its bucket. */
export interface UploadTarget {
  nodeId: string
  groupId: string
  bucket: string
  prefix: string
  /** Where it is, as a person reads it. */
  label: string
}

const props = defineProps<{ open: boolean; targets: UploadTarget[]; start?: number }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; uploaded: [target: UploadTarget, keys: string[]] }>()

const s3 = useS3()
const { sessionEpoch } = useAruna()
const at = ref('0')
const chosen = ref<File[]>([])
const busy = ref(false)
const said = ref<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null)
const picker = ref<HTMLInputElement | null>(null)
let handles: UploadHandle[] = []
let run = 0

const target = computed(() => props.targets[Number(at.value)] ?? null)
const options = computed(() => props.targets.map((entry, index) => ({ value: String(index), label: entry.label })))
const total = computed(() => chosen.value.reduce((sum, file) => sum + file.size, 0))

watch(
  () => props.open,
  (open) => {
    if (!open) return
    at.value = String(props.start ?? 0)
    chosen.value = []
    said.value = null
  },
)

function choose(event: Event) {
  chosen.value = [...((event.target as HTMLInputElement).files ?? [])]
  said.value = null
}

async function send() {
  const into = target.value
  if (!into || !chosen.value.length || busy.value) return
  const mine = ++run
  const epoch = sessionEpoch.value
  busy.value = true
  said.value = null
  const done: string[] = []
  let unsure = 0
  let failure: string | null = null
  try {
    const reference = await s3.referenceForNode(into.nodeId, into.groupId)
    for (const file of chosen.value) {
      const key = `${into.prefix}${file.name}`
      const handle = s3.uploadObject(into.bucket, key, file, undefined, into.nodeId, reference)
      handles = [handle]
      try {
        await handle.promise
        done.push(key)
      } catch (err) {
        // Once the last request was sent, the file may be stored although no answer came.
        if (handle.completionSent()) unsure += 1
        failure = s3ErrorMessage(err)
        break
      }
    }
  } catch (err) {
    failure = s3ErrorMessage(err)
  } finally {
    handles = []
    if (mine === run) busy.value = false
  }
  if (mine !== run || epoch !== sessionEpoch.value) return
  if (done.length) emit('uploaded', into, done)
  const count = (n: number) => (n === 1 ? '1 file' : `${formatCount(n)} files`)
  if (!failure) {
    said.value = { tone: 'success', text: `${count(done.length)} uploaded to ${into.label}.` }
    chosen.value = []
    return
  }
  const before = done.length ? `${count(done.length)} uploaded. ` : ''
  said.value = unsure
    ? { tone: 'warning', text: `${before}No answer came for the last file; it may have arrived. Look in the folder before you upload it again.` }
    : { tone: 'error', text: `${before}The upload stopped: ${failure.replace(/\.?$/, '.')}` }
}

async function cancel() {
  run += 1
  busy.value = false
  for (const handle of handles) await handle.abort().catch(() => undefined)
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => (value ? emit('update:open', true) : cancel())">
    <DialogContent class="max-w-2xl" data-files-upload>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><Upload class="size-5 text-muted-foreground" aria-hidden="true" />Upload files</DialogTitle>
        <DialogDescription>The files go into the folder on the node that holds its bucket.</DialogDescription>
      </DialogHeader>
      <label class="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
        To
        <Select v-model="at" :options="options" aria-label="Upload to" class="h-9 text-sm text-foreground" />
      </label>
      <div class="grid gap-1.5">
        <span class="text-xs font-medium text-muted-foreground">Files</span>
        <div class="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" :disabled="busy" @click="picker?.click()">Choose files</Button>
          <input ref="picker" type="file" multiple class="sr-only" aria-label="Choose files to upload" data-files-choose @change="choose" />
          <span class="text-xs text-muted-foreground">{{ chosen.length ? `${chosen.length === 1 ? '1 file' : `${formatCount(chosen.length)} files`}, ${formatBytes(total)}` : 'None chosen' }}</span>
        </div>
        <ul v-if="chosen.length" class="grid gap-1 text-xs">
          <li v-for="file in chosen" :key="file.name" class="flex min-w-0 justify-between gap-3">
            <span class="truncate font-mono">{{ file.name }}</span><span class="shrink-0 whitespace-nowrap text-muted-foreground">{{ formatBytes(file.size) }}</span>
          </li>
        </ul>
      </div>
      <Notice v-if="said" :tone="said.tone" role="status" data-files-uploaded>{{ said.text }}</Notice>
      <DialogFooter>
        <Button variant="outline" @click="cancel">{{ said?.tone === 'success' ? 'Close' : 'Cancel' }}</Button>
        <Button :disabled="!chosen.length || busy || !target" data-files-send @click="send">{{ busy ? 'Uploading' : 'Upload' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
