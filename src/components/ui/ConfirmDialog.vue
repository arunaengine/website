<script setup lang="ts">
// A centered confirmation for one irreversible action. With `typed`, the action
// stays disabled until the user types that exact text. An `icon` of its own makes it a calm question.
import { TriangleAlert } from '@lucide/vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { DialogDescription as MessageDescription } from 'radix-vue'
import { computed, ref, watch, type Component } from 'vue'

const props = defineProps<{
  open: boolean
  title: string
  description?: string
  confirmLabel: string
  busy?: boolean
  error?: string | null
  typed?: string
  blocked?: boolean
  icon?: Component
  /** Set inside the assistant window, which lies above every other dialog. */
  raised?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'confirm'): void
}>()

const answer = ref('')
watch(() => props.open, () => (answer.value = ''))

const ready = computed(() => !props.busy && !props.blocked && (!props.typed || answer.value === props.typed))
</script>

<template>
  <Dialog :open="props.open" @update:open="(v: boolean) => emit('update:open', v)">
    <DialogContent class="max-w-md" :class="props.raised ? 'z-[var(--z-assistant-modal)]' : undefined">
      <DialogHeader>
        <DialogTitle :icon="props.icon ?? TriangleAlert" :danger="!props.icon">{{ props.title }}</DialogTitle>
        <DialogDescription v-if="props.description">{{ props.description }}</DialogDescription>
      </DialogHeader>

      <div class="space-y-3 empty:hidden">
        <!-- Without a description the message below the title describes the dialog for screen readers. -->
        <MessageDescription v-if="!props.description && $slots.default" as="div" class="space-y-3"><slot /></MessageDescription>
        <slot v-else />
        <div v-if="props.typed" class="space-y-1.5">
          <label class="text-xs font-medium text-foreground" for="confirm-typed">
            Type <span class="font-mono">{{ props.typed }}</span> to confirm
          </label>
          <Input id="confirm-typed" v-model="answer" autocomplete="off" />
        </div>
        <Notice v-if="props.error" tone="error">{{ props.error }}</Notice>
      </div>

      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :variant="props.icon ? 'default' : 'destructive'" :disabled="!ready" @click="emit('confirm')">
          <Spinner v-if="props.busy" :label="props.confirmLabel" class="text-current" /> {{ props.confirmLabel }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
