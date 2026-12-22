<script setup lang="ts">
// The bucket page's entry to "Mount as folder", with the retained writes it leads bucket admins to.
import { ref } from 'vue'
import { HardDrive } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import MountDialog from '@/components/mounts/MountDialog.vue'
import RetainedDialog from '@/components/mounts/RetainedDialog.vue'
import type { MountTarget } from '@/lib/mounts/rules'

// `label`: a shorter word on the button; its name stays "Mount as folder".
const props = defineProps<{ target: MountTarget; labelClass?: string; label?: string }>()
const open = ref(false)
const retainedOpen = ref(false)
function openRetained(): void {
  open.value = false
  retainedOpen.value = true
}
</script>

<template>
  <Button variant="outline" size="sm" aria-label="Mount as folder" title="Mount this bucket or folder on your computer" @click="open = true">
    <HardDrive class="h-4 w-4" /><span :class="labelClass">{{ label ?? 'Mount as folder' }}</span>
  </Button>
  <MountDialog v-model:open="open" :target="props.target" @retained="openRetained" />
  <RetainedDialog v-model:open="retainedOpen" :target="props.target" />
</template>
