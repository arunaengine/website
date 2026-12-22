<script setup lang="ts">
// Approve, reject or resolve one step, with the note the node keeps for the audit. Resolve asks
// what the person found at the target and needs a note on what they checked.
import { computed, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { ClipboardCheck } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'

export type StepAsk = 'approve' | 'reject' | 'resolve'

const props = defineProps<{ open: boolean; ask: StepAsk; stage: string; busy: boolean; error: string | null; target?: { text: string; to: RouteLocationRaw } | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'submit', answer: { done: boolean; note: string }): void }>()

const note = ref('')
const found = ref<'' | 'yes' | 'no'>('')
const tried = ref(false)
watch(() => props.open, () => {
  note.value = ''
  found.value = ''
  tried.value = false
})

const TEXT: Record<StepAsk, { title: string; text: string; label: string }> = {
  approve: { title: 'Approve', text: 'The steps after it can run.', label: 'Approve' },
  reject: { title: 'Reject', text: 'The step fails. Steps that wait for it do not run.', label: 'Reject' },
  resolve: { title: 'Resolve', text: 'Look at the target first. Your answer and note are kept for the audit.', label: 'Resolve' },
}
const words = computed(() => TEXT[props.ask])
const missing = computed(() => (props.ask !== 'resolve' ? null : !found.value ? 'Choose what you found.' : !note.value.trim() ? 'Add a short note on what you checked.' : null))

function submit() {
  tried.value = true
  if (missing.value) return
  emit('submit', { done: props.ask === 'approve' || found.value === 'yes', note: note.value.trim() })
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle :icon="ClipboardCheck">{{ words.title }} {{ stage }}</DialogTitle>
        <DialogDescription>{{ words.text }}</DialogDescription>
      </DialogHeader>
      <p v-if="ask === 'resolve' && target" class="text-sm">
        Target: <RouterLink :to="target.to" target="_blank" class="font-mono text-xs text-primary hover:underline">{{ target.text }}</RouterLink>
      </p>
      <fieldset v-if="ask === 'resolve'" class="space-y-1.5">
        <legend class="sr-only">What you found</legend>
        <label class="flex items-center gap-2 text-sm"><input v-model="found" type="radio" value="yes" /> It happened: the files are in place</label>
        <label class="flex items-center gap-2 text-sm"><input v-model="found" type="radio" value="no" /> It did not happen: run the step again on resume</label>
      </fieldset>
      <div>
        <label for="step-note" class="text-xs font-medium text-foreground">Note</label>
        <Textarea id="step-note" v-model="note" class="mt-1" :placeholder="ask === 'resolve' ? 'What you checked' : undefined" :invalid="tried && ask === 'resolve' && !note.trim() ? 'error' : undefined" />
        <p class="mt-1 text-xs text-muted-foreground">Kept with the run for the audit.</p>
      </div>
      <p v-if="tried && missing" class="text-sm text-destructive">{{ missing }}</p>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
        <Button :variant="ask === 'reject' ? 'destructive' : 'default'" :disabled="busy" @click="submit">
          <Spinner v-if="busy" :label="`${words.label} in progress`" class="text-current" /> {{ words.label }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
