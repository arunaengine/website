<script setup lang="ts">
// The one way to start a transfer: beside the heading while there are some, else in the empty row.
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { ArrowLeftRight, ChevronDown, CloudDownload, Plus } from '@lucide/vue'

defineProps<{ staging: boolean }>()
const emit = defineEmits<{ (e: 'sync'): void; (e: 'stage'): void }>()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="sm"><Plus class="size-3.5" /> Add transfer <ChevronDown class="size-3.5 opacity-70" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-56">
      <DropdownMenuItem @click="emit('sync')"><ArrowLeftRight class="size-3.5" /> Sync between nodes</DropdownMenuItem>
      <DropdownMenuItem v-if="staging" @click="emit('stage')"><CloudDownload class="size-3.5" /> Stage from connector</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
