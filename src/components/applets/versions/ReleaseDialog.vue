<script setup lang="ts">
// Release static files: the files of one folder at a branch, tag or commit become a new private
// version. No build runs, so the folder holds the site with an index.html at its top. The node
// copies every file of the folder, so a folder that holds the Dataset's metadata files is refused here.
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
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { ApiError } from '@/lib/api/client'
import { getSource, releaseVersion, type ReleasedVersion } from '@/lib/api/applets'
import { servedFolder, servesMetadata } from '@/lib/applets/source'
import { useWorkspace } from '../workspace'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { record, change } = useWorkspace()
const revision = ref('main')
const folder = ref('')
const error = ref<string | null>(null)
// The folder of main that should serve: applet/ where it holds an index.html, else the top.
const proposed = ref('')
const files = (root: string, at: string) => {
  const applet = record.applet.value!
  return nodeClientReady(applet.host_node, sessionEpoch.value).then((client) => getSource(applet.applet_id, { revision: at, ...(root ? { root } : {}) }, client))
}
watch(() => props.open, async (open) => {
  if (!open) return
  revision.value = 'main'
  folder.value = ''
  proposed.value = ''
  error.value = null
  try {
    const main = await files('', 'main')
    proposed.value = servedFolder(main.files.map((file) => file.path))
    if (props.open && !folder.value) folder.value = proposed.value
  } catch {
    // Without a read the folder stays as typed; the check before the release reads it again.
  }
})

async function release() {
  error.value = null
  let made: ReleasedVersion | null = null
  const body = { revision: revision.value.trim() || 'main', root: folder.value.trim().replace(/^\/+|\/+$/g, '') }
  try {
    const held = await files(body.root, body.revision)
    if (servesMetadata(held.files.map((file) => file.path))) {
      const instead = proposed.value && proposed.value !== body.root ? ` Choose the folder ${proposed.value} instead.` : ''
      error.value = `A version made from this folder would serve the Dataset's metadata files, so it is not released.${instead}`
      return
    }
  } catch (cause) {
    error.value = cause instanceof ApiError && cause.status === 404
      ? 'That folder or revision is not in the source.'
      : 'The files of this folder could not be read, so nothing was released. Try again in a moment.'
    return
  }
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
    <DialogContent class="max-w-2xl" data-applet-release>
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
