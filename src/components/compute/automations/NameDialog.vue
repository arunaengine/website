<script setup lang="ts">
// The last step of a new workflow's first save: its name and an optional description.
import { ref, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import PartDialog from './PartDialog.vue'
import { Save } from '@lucide/vue'

const props = defineProps<{ open: boolean; name: string; description: string }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'save', name: string, description: string): void }>()

const nameText = ref('')
const descriptionText = ref('')
const tried = ref(false)
watch(() => props.open, (open) => {
  if (!open) return
  nameText.value = props.name
  descriptionText.value = props.description
  tried.value = false
}, { immediate: true })

const problem = () => {
  const length = nameText.value.trim().length
  return length < 1 ? 'The workflow needs a name.' : length > 120 ? 'The name may have at most 120 characters.' : null
}
function save() {
  tried.value = true
  if (problem()) return
  emit('save', nameText.value.trim(), descriptionText.value.trim())
  emit('update:open', false)
}
</script>

<template>
  <PartDialog :open="open" title="Name the workflow" :icon="Save" primary="Save" :problem="tried ? problem() : null" @update:open="(value: boolean) => emit('update:open', value)" @primary="save">
    <label class="block space-y-1 text-xs font-medium text-foreground">Name<Input v-model="nameText" placeholder="Check submitted reads" aria-label="Name" @keydown.enter.prevent="save" /></label>
    <label class="block space-y-1 text-xs font-medium text-foreground">Description<Textarea v-model="descriptionText" placeholder="Optional" aria-label="Description" /></label>
  </PartDialog>
</template>
