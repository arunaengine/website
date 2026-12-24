<script setup lang="ts">
// One Browse entry point. Where the File System Access API exists it opens a
// menu offering files or a whole folder; everywhere else it opens the multi
// file input and a quiet link picks a folder when the input supports one.
import IconTile from '@/components/ui/IconTile.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { collectDropFiles } from '@/lib/upload/dropEntries'
import { pickFiles, pickFolder, pickersSupported } from '@/lib/upload/pickers'
import { ref } from 'vue'
import { ChevronDown, Files, Folder, FolderOpen, Upload } from '@lucide/vue'

/** `started`: something is chosen, so Upload is the next step and Browse steps back. */
withDefaults(defineProps<{ started?: boolean }>(), { started: false })
// `collecting` hands over the wait for a drop or a picker: walking a large folder takes a while.
const emit = defineEmits<{ (e: 'add', files: File[]): void; (e: 'collecting', work: Promise<void>): void }>()

const { writesDisabled } = useConnectivity()

const dragActive = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)

const pickers = pickersSupported()
const folderInputSupported =
  typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype

function add(files: File[]) {
  if (!writesDisabled.value && files.length) emit('add', files)
}

function onBrowse(event: Event) {
  const input = event.target as HTMLInputElement
  add(Array.from(input.files ?? []))
  input.value = ''
}

function pick(kind: 'files' | 'folder') {
  if (writesDisabled.value) return
  // A cancelled picker is not a failure.
  emit('collecting', (kind === 'files' ? pickFiles() : pickFolder()).then(add, () => undefined))
}

function onDrop(event: DragEvent) {
  dragActive.value = false
  if (writesDisabled.value) return
  emit('collecting', collectDropFiles(event.dataTransfer).then(add))
}
</script>

<template>
  <div
    class="flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-5 text-center transition-colors sm:flex-row sm:gap-4"
    :class="dragActive ? 'border-chosen-edge bg-chosen' : 'border-guide-edge bg-guide'"
    @dragover.prevent="dragActive = true"
    @dragleave="dragActive = false"
    @drop.prevent="onDrop"
  >
    <IconTile :icon="Upload" />
    <!-- A phone has nothing to drop. -->
    <p class="type-card-title max-sm:hidden">Drop files or folders</p>
    <input ref="fileInput" type="file" multiple class="hidden" @change="onBrowse" />
    <input
      v-if="folderInputSupported"
      ref="folderInput"
      type="file"
      webkitdirectory
      class="hidden"
      @change="onBrowse"
    />
    <div class="flex items-center justify-center">
      <DropdownMenu v-if="pickers">
        <DropdownMenuTrigger as-child>
          <Button
            :variant="started ? 'outline' : 'default'"
            size="sm"
            :disabled="writesDisabled"
            :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          >
            <FolderOpen class="h-3.5 w-3.5" /> Browse <ChevronDown class="h-3.5 w-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" class="w-44">
          <DropdownMenuItem class="cursor-pointer" @click="pick('files')">
            <Files class="h-3.5 w-3.5 text-muted-foreground" /> Files
          </DropdownMenuItem>
          <DropdownMenuItem class="cursor-pointer" @click="pick('folder')">
            <Folder class="h-3.5 w-3.5 text-muted-foreground" /> Folder
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        v-else
        :variant="started ? 'outline' : 'default'"
        size="sm"
        :disabled="writesDisabled"
        :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
        @click="fileInput?.click()"
      >
        <FolderOpen class="h-3.5 w-3.5" /> Browse
      </Button>
    </div>
    <button
      v-if="!pickers && folderInputSupported"
      type="button"
      class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      :disabled="writesDisabled"
      @click="folderInput?.click()"
    >
      Choose folder
    </button>
  </div>
</template>
