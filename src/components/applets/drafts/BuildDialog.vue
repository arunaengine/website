<script setup lang="ts">
// Starts the builder on one folder of a branch, tag or commit; the build counts as a draft at once.
import { Hammer } from '@lucide/vue'
import { ref, watch } from 'vue'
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
import type { ReleaseRequest } from '@/lib/api/applets'
import type { ChangeResult } from '../hosted'

const props = defineProps<{ open: boolean; busy: boolean; start: (request: ReleaseRequest) => Promise<ChangeResult> }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const revision = ref('main')
const root = ref('')
const error = ref<string | null>(null)
watch(() => props.open, () => (error.value = null))

async function save() {
  if (props.busy) return
  error.value = null
  const folder = root.value.trim().replace(/^\/+|\/+$/g, '')
  const result = await props.start({ revision: revision.value.trim() || 'main', ...(folder ? { root: folder } : {}) })
  if (result.ok) emit('update:open', false)
  else error.value = result.text
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Hammer">Build draft</DialogTitle>
        <DialogDescription>The builder runs on one folder of a commit, without network or credentials.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Branch, tag or commit</span>
          <Input v-model="revision" class="mt-1" aria-label="Branch, tag or commit" spellcheck="false" data-applet-build-revision />
        </label>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Folder</span>
          <Input v-model="root" class="mt-1" placeholder="The top of the source" aria-label="Folder" spellcheck="false" data-applet-build-folder />
        </label>
      </div>
      <Notice v-if="error" tone="error">{{ error }}</Notice>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="busy" data-applet-build-save @click="save"><Spinner v-if="busy" label="Starting" class="text-current" /> Build</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
