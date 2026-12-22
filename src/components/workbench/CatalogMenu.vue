<script setup lang="ts">
// The menu of the Catalog at the end of the Workbench's tab row: open a notebook, take run templates
// in or along, and put the Create entries on the Desk. An entry the person has no use for is left out.
import { Download, Ellipsis, FolderOpen, LayoutDashboard, Upload } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'

/** `desk` is how the Create entry reads, or null while there is nothing to create or no Desk. */
defineProps<{ notebooks: boolean; templates: boolean; saved: number; desk: string | null }>()
const emit = defineEmits<{ (e: 'open'): void; (e: 'import'): void; (e: 'export'): void; (e: 'desk'): void }>()
</script>

<template>
  <Teleport v-if="notebooks || templates || desk" defer to="#workbench-tools">
    <div class="page-actions">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="icon-sm" title="More for the Catalog" aria-label="More for the Catalog" data-catalog-more><Ellipsis class="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem v-if="notebooks" class="cursor-pointer" @select="emit('open')"><FolderOpen class="size-3.5" /> Open a notebook</DropdownMenuItem>
          <DropdownMenuItem v-if="templates" class="cursor-pointer" @select="emit('import')"><Upload class="size-3.5" /> Import run templates</DropdownMenuItem>
          <DropdownMenuItem v-if="templates && saved" class="cursor-pointer" @select="emit('export')"><Download class="size-3.5" /> Export run templates</DropdownMenuItem>
          <DropdownMenuItem v-if="desk" class="cursor-pointer" data-create-to-desk @select="emit('desk')"><LayoutDashboard class="size-3.5" /> {{ desk }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </Teleport>
</template>
