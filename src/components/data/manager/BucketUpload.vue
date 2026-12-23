<script setup lang="ts">
// Under the bucket list while no bucket is open: files go onto a bucket of the list. Files dropped or
// chosen here ask for their bucket next.
import { ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import { collectDropFiles } from '@/lib/upload/dropEntries'
import { FolderOpen, Upload } from '@lucide/vue'

// `files`: how many files wait for a bucket.
defineProps<{ files: number }>()
const emit = defineEmits<{ (e: 'files', files: File[]): void }>()

const picker = ref<HTMLInputElement | null>(null)
const over = ref(false)
function picked(event: Event) {
  const input = event.target as HTMLInputElement
  emit('files', [...(input.files ?? [])])
  input.value = ''
}
async function dropped(event: DragEvent) {
  over.value = false
  emit('files', await collectDropFiles(event.dataTransfer))
}
</script>

<template>
  <section aria-label="Upload" class="min-w-0">
    <div
      class="flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4 transition-colors"
      :class="over ? 'border-chosen-edge bg-chosen' : 'surface-guide'"
      :role="files ? 'status' : undefined"
      @dragover.prevent="over = true"
      @dragleave="over = false"
      @drop.prevent="dropped"
    >
      <IconTile :icon="Upload" />
      <p class="min-w-0 flex-1 basis-48 text-sm">
        <span v-if="files" class="block font-medium text-foreground">{{ files }} {{ files === 1 ? 'file' : 'files' }} ready</span>
        <span v-if="files" class="text-muted-foreground">Click the bucket to upload to</span>
        <span v-else class="font-medium text-foreground"><span class="max-sm:hidden">Drop files on a bucket</span><span class="sm:hidden">Upload files</span></span>
      </p>
      <Button v-if="files" variant="outline" size="sm" @click="emit('files', [])">Cancel</Button>
      <Button v-else variant="outline" size="sm" aria-label="Choose files to upload" @click="picker?.click()"><FolderOpen class="size-3.5" /> Browse</Button>
    </div>
    <input ref="picker" type="file" multiple class="hidden" aria-hidden="true" tabindex="-1" @change="picked" />
  </section>
</template>
