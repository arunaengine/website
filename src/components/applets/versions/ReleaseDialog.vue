<script setup lang="ts">
// Release static files: the files of one folder at a branch, tag or commit become a new private
// version. No build runs, so the folder holds the site with an index.html at its top.
import { ref, watch } from 'vue'
import { Tag } from '@lucide/vue'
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
import { releaseVersion, type ReleasedVersion } from '@/lib/api/applets'
import { useWorkspace } from '../workspace'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { record, change } = useWorkspace()
const revision = ref('main')
const folder = ref('')
const error = ref<string | null>(null)
watch(() => props.open, (open) => {
  if (!open) return
  revision.value = 'main'
  folder.value = ''
  error.value = null
})

async function release() {
  error.value = null
  let made: ReleasedVersion | null = null
  const body = { revision: revision.value.trim() || 'main', root: folder.value.trim().replace(/^\/+|\/+$/g, '') }
  const result = await change('release', async (client, current) => {
    made = await releaseVersion(current.applet_id, body, client)
    return null
  }, () => `Version ${(made as ReleasedVersion | null)?.version ?? ''} is a new private version. Request approval to serve it.`, 'version', 'dialog')
  if (result.ok) emit('update:open', false)
  else error.value = result.text
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-xl" data-applet-release>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><Tag class="size-4 shrink-0" aria-hidden="true" />Release static files</DialogTitle>
        <DialogDescription>No build runs. The folder must already hold the site with an index.html at its top.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Branch, tag or commit</span>
          <Input v-model="revision" class="mt-1" spellcheck="false" data-release-revision />
        </label>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Folder</span>
          <Input v-model="folder" class="mt-1" placeholder="The repository root" spellcheck="false" data-release-folder />
        </label>
      </div>
      <Notice v-if="error" tone="error" data-release-error>{{ error }}</Notice>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="record.acting.value === 'release'" data-release-send @click="release"><Spinner v-if="record.acting.value === 'release'" label="Releasing" class="text-current" /> Release as private version</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
