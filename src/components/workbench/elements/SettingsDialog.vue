<script setup lang="ts">
// "Settings" of an element on the Desk: the form beside a preview. The window changes only on Save.
import { ref, watch } from 'vue'
import { Sparkles } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import ElementSettings from '../ElementSettings.vue'
import { KINDS } from '../kinds'
import type { WindowKind } from '../types'
import type { ElementSettings as Settings } from '../element'
import PreviewFrame from './PreviewFrame.vue'

const props = defineProps<{ open: boolean; kind: WindowKind; settings: Settings; title: string | null; groupId: string | null; ask?: boolean }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; save: [settings: Settings, title: string | null]; ask: [] }>()

// Settings are stored as JSON, so a JSON copy is a full copy, also of a reactive object.
const copy = (value: Settings): Settings => JSON.parse(JSON.stringify(value))
const draft = ref<Settings>(copy(props.settings))
const named = ref<string | null>(props.title)
watch(() => props.open, (open) => {
  if (!open) return
  draft.value = copy(props.settings)
  named.value = props.title
})

function save() {
  emit('save', draft.value, named.value?.trim() ? named.value.trim() : null)
  emit('update:open', false)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-5xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><component :is="KINDS[kind].icon" class="size-5 text-muted-foreground" aria-hidden="true" />{{ KINDS[kind].name }} settings</DialogTitle>
        <DialogDescription>The preview shows each change. The window changes when you save.</DialogDescription>
      </DialogHeader>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <ElementSettings v-model:settings="draft" v-model:title="named" :kind="kind" :group-id="groupId" />
        <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-1.5">
          <span class="text-xs font-medium text-muted-foreground">Preview</span>
          <PreviewFrame :kind="kind" :settings="draft" :title="named" :group-id="groupId" @settings="(patch) => (draft = { ...draft, ...patch })" @title="(value) => (named = value)" />
        </div>
      </div>
      <DialogFooter class="sm:justify-between">
        <Button v-if="ask" variant="ghost" class="text-primary" data-ask @click="emit('ask')"><Sparkles class="size-4" aria-hidden="true" />Ask the assistant</Button>
        <div class="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
          <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
          <Button data-save @click="save">Save</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
