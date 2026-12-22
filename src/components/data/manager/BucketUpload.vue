<script setup lang="ts">
// Under the bucket list while no bucket is open: files dropped or chosen here ask for their bucket next.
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
    <div v-if="files" class="surface-guide flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4" role="status">
      <IconTile :icon="Upload" />
      <p class="min-w-0 flex-1 basis-48 text-sm">
        <span class="block font-medium text-foreground">{{ files }} {{ files === 1 ? 'file' : 'files' }} ready</span>
        <span class="text-muted-foreground">Click the bucket to upload to</span>
      </p>
      <Button variant="outline" size="sm" @click="emit('files', [])">Cancel</Button>
    </div>
    <div
      v-else
      class="flex min-h-[120px] flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-5 py-6 text-center transition-colors sm:flex-row"
      :class="over ? 'border-chosen-edge bg-chosen' : 'border-guide-edge bg-guide'"
      @dragover.prevent="over = true"
      @dragleave="over = false"
      @drop.prevent="dropped"
    >
      <IconTile :icon="Upload" />
      <span class="sm:text-left">
        <span class="type-card-title block"><span class="max-sm:hidden">Drop files or folders</span><span class="sm:hidden">Upload files</span></span>
        <span class="block text-[13px] leading-[18px] text-muted-foreground">You choose the bucket next</span>
      </span>
      <Button variant="outline" size="sm" class="sm:ml-2" aria-label="Choose files to upload" @click="picker?.click()"><FolderOpen class="size-3.5" /> Browse</Button>
    </div>
    <input ref="picker" type="file" multiple class="hidden" aria-hidden="true" tabindex="-1" @change="picked" />
  </section>
</template>
