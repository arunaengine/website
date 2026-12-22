<script setup lang="ts">
// The bucket page's entry to "Mount as folder", with the retained writes it leads bucket admins to.
import { ref } from 'vue'
import { HardDrive } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import MountDialog from '@/components/mounts/MountDialog.vue'
import RetainedDialog from '@/components/mounts/RetainedDialog.vue'
import type { MountTarget } from '@/lib/mounts/rules'

// `hideTrigger`: no button of its own, a menu opens the dialogs through `show` and `showRetained`.
const props = defineProps<{ target: MountTarget; hideTrigger?: boolean }>()
const open = ref(false)
const retainedOpen = ref(false)
function openRetained(): void {
  open.value = false
  retainedOpen.value = true
}
defineExpose({ show: () => (open.value = true), showRetained: openRetained })
</script>

<template>
  <Button v-if="!hideTrigger" variant="outline" size="sm" title="Mount this bucket or folder on your computer" @click="open = true">
    <HardDrive class="h-4 w-4" /> Mount as folder
  </Button>
  <MountDialog v-model:open="open" :target="props.target" @retained="openRetained" />
  <RetainedDialog v-model:open="retainedOpen" :target="props.target" />
</template>
