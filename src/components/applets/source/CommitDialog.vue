<script setup lang="ts">
// One commit of the edits to main with a message. The node writes it for the person; a main that
// moved meanwhile refuses it and keeps every edit, and nothing is sent again by itself.
import { GitCommitHorizontal } from '@lucide/vue'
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
import { useWorkspace } from '../workspace'
import type { CommitOutcome, SourceEditing } from './store'

const props = defineProps<{ open: boolean; source: SourceEditing }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()
const { record } = useWorkspace()

const message = ref('')
const failed = ref<CommitOutcome | null>(null)
const files = computed(() => [...props.source.kinds.value.entries()].sort(([a], [b]) => a.localeCompare(b)))
const busy = computed(() => record.acting.value === 'commit')
watch(() => props.open, (open) => {
  if (open) failed.value = null
})

async function save() {
  const text = message.value.trim()
  if (!text || busy.value) return
  failed.value = null
  const outcome = await props.source.commit(text)
  if (outcome.ok) {
    message.value = ''
    emit('update:open', false)
  } else failed.value = outcome
}
function readAgain() {
  emit('update:open', false)
  void props.source.read(true)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-xl">
      <DialogHeader>
        <DialogTitle :icon="GitCommitHorizontal">Commit to main</DialogTitle>
        <DialogDescription>The node writes one commit for you. Main must still be at the commit you read.</DialogDescription>
      </DialogHeader>
      <label class="block">
        <span class="text-xs font-medium text-muted-foreground">Message</span>
        <Input v-model="message" class="mt-1" placeholder="Add a field for the sample date" aria-label="Message" data-applet-commit-message @keydown.enter="save" />
      </label>
      <ul class="space-y-1 text-sm">
        <li v-for="[path, kind] in files" :key="path" class="flex items-center gap-2">
          <span class="min-w-0 break-all font-mono text-[12.5px] text-foreground">{{ path }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ kind }}</span>
        </li>
      </ul>
      <Notice v-if="failed?.moved" tone="warning" class="flex flex-wrap items-center gap-2" data-applet-commit-moved>
        <span class="flex-1">{{ failed.text }} Read main again to put your edits on top of it, then commit again.</span>
        <Button variant="outline" size="sm" @click="readAgain">Read main again</Button>
      </Notice>
      <Notice v-else-if="failed?.unconfirmed" tone="error" class="flex flex-wrap items-center gap-2">
        <span class="flex-1">{{ failed.text }} Your edits are kept.</span>
        <Button variant="outline" size="sm" @click="readAgain">Read it again</Button>
      </Notice>
      <Notice v-else-if="failed" tone="error" data-applet-commit-error>{{ failed.text }}</Notice>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="!message.trim() || busy" data-applet-commit-save @click="save"><Spinner v-if="busy" label="Committing" class="text-current" /> Commit</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
