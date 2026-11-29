<script setup lang="ts">
// The frame of every form of the Studio's outer level: an icon title, one line of help, the fields,
// the one problem that keeps it from being applied, and Remove, Cancel and the primary action.
import type { Component } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'

withDefaults(defineProps<{
  open: boolean
  title: string
  icon: Component
  description?: string
  /** Absent for a person who may only look: then Close alone. */
  primary?: string | null
  problem?: string | null
  removable?: boolean
  removeLabel?: string
  wide?: boolean
}>(), { description: undefined, primary: null, problem: null, removable: false, removeLabel: 'Remove', wide: false })
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'primary'): void; (e: 'remove'): void }>()
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <!-- A form without a line of help says so to screen readers instead of naming a missing one. -->
    <DialogContent :class="wide ? 'max-w-3xl' : 'max-w-2xl'" v-bind="description ? {} : { 'aria-describedby': undefined }">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><component :is="icon" class="size-4 shrink-0" aria-hidden="true" />{{ title }}</DialogTitle>
        <DialogDescription v-if="description">{{ description }}</DialogDescription>
      </DialogHeader>
      <div class="space-y-4 text-sm"><slot /></div>
      <Notice v-if="problem" tone="error" data-form-problem>{{ problem }}</Notice>
      <DialogFooter class="items-center">
        <Button v-if="removable && primary" variant="ghost" class="text-destructive sm:mr-auto" @click="emit('remove')">{{ removeLabel }}</Button>
        <template v-if="primary">
          <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
          <Button @click="emit('primary')">{{ primary }}</Button>
        </template>
        <Button v-else variant="outline" @click="emit('update:open', false)">Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
