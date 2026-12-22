<script setup lang="ts">
// Adds an empty file to the edits; it reaches main only with the next commit.
import { FilePlus } from '@lucide/vue'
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
import { pathProblem } from '@/lib/applets/source'

const props = defineProps<{ open: boolean; taken: (path: string) => boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'add', path: string): void }>()

const path = ref('')
const problem = ref<string | null>(null)
watch(() => props.open, () => {
  path.value = ''
  problem.value = null
})

function save() {
  const asked = path.value.trim().replace(/^\/+/, '')
  problem.value = pathProblem(asked, props.taken)
  if (problem.value) return
  emit('add', asked)
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="FilePlus">New file</DialogTitle>
        <DialogDescription>It starts empty and reaches main with your next commit.</DialogDescription>
      </DialogHeader>
      <label class="block">
        <span class="text-xs font-medium text-muted-foreground">Path</span>
        <Input v-model="path" class="mt-1" placeholder="src/Upload.vue" aria-label="Path" spellcheck="false" data-applet-new-path @keydown.enter="save" />
      </label>
      <Notice v-if="problem" tone="error">{{ problem }}</Notice>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="!path.trim()" data-applet-new-save @click="save">Add</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
