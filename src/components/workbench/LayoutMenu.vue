<script setup lang="ts">
// The Layout menu of the Desk: the person's layouts to switch between, then what can be done with the
// open one. A layout and a board are one thing; layouts are personal.
import { computed, ref } from 'vue'
import { Check, ChevronDown, LayoutDashboard, LayoutGrid, Pencil, Plus, RotateCcw, Trash2 } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import Input from '@/components/ui/Input.vue'
import { useDeskLayouts } from './layouts'

const desk = useDeskLayouts()
const naming = ref<'new' | 'rename' | null>(null)
const name = ref('')
const asking = ref<'delete' | 'reset' | null>(null)

const currentName = computed(() => desk.current.value?.name ?? '')
const taken = computed(() => Boolean(name.value.trim()) && desk.nameTaken(name.value, naming.value === 'rename' ? desk.currentId.value ?? undefined : undefined))

function openNaming(mode: 'new' | 'rename') {
  name.value = mode === 'rename' ? currentName.value : ''
  naming.value = mode
}

function saveName() {
  if (!name.value.trim() || taken.value) return
  if (naming.value === 'new') desk.create(name.value)
  else if (desk.currentId.value) desk.rename(desk.currentId.value, name.value)
  naming.value = null
}

function confirm() {
  if (asking.value === 'delete' && desk.currentId.value) desk.remove(desk.currentId.value)
  if (asking.value === 'reset') desk.resetOverview()
  asking.value = null
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="sm" class="max-w-64" data-layout-menu>
        <span class="text-muted-foreground">Layout:</span><span class="truncate">{{ currentName }}</span><ChevronDown class="size-4" aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64 p-1.5">
      <DropdownMenuItem v-for="layout in desk.layouts.value" :key="layout.id" class="cursor-pointer gap-2.5" @click="desk.select(layout.id)">
        <LayoutDashboard class="size-4 text-muted-foreground" />
        <span class="flex-1 truncate">{{ layout.name }}</span>
        <Check v-if="layout.id === desk.currentId.value" class="size-4" aria-label="Open" />
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem class="cursor-pointer gap-2.5" @click="openNaming('new')"><Plus class="size-4 text-muted-foreground" />New layout</DropdownMenuItem>
      <DropdownMenuItem class="cursor-pointer gap-2.5" @click="openNaming('rename')"><Pencil class="size-4 text-muted-foreground" />Rename this layout</DropdownMenuItem>
      <DropdownMenuItem class="cursor-pointer gap-2.5" @click="desk.tidy()"><LayoutGrid class="size-4 text-muted-foreground" />Tidy up this layout</DropdownMenuItem>
      <DropdownMenuItem v-if="desk.resettable.value" class="cursor-pointer gap-2.5" @click="asking = 'reset'"><RotateCcw class="size-4 text-muted-foreground" />Reset this layout</DropdownMenuItem>
      <template v-if="desk.layouts.value.length > 1">
        <DropdownMenuSeparator />
        <DropdownMenuItem class="cursor-pointer gap-2.5 text-destructive" @click="asking = 'delete'"><Trash2 class="size-4" />Delete this layout</DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>

  <Dialog :open="naming !== null" @update:open="(open: boolean) => !open && (naming = null)">
    <DialogContent class="max-w-md">
      <DialogHeader>
        <DialogTitle :icon="LayoutDashboard">{{ naming === 'new' ? 'New layout' : 'Rename layout' }}</DialogTitle>
        <DialogDescription>{{ naming === 'new' ? 'A new empty layout for your own windows.' : 'The name shows on the Layout button.' }}</DialogDescription>
      </DialogHeader>
      <div>
        <label for="desk-layout-name" class="text-xs font-medium text-foreground">Name</label>
        <Input id="desk-layout-name" v-model="name" class="mt-1" autofocus @keydown.enter="saveName" />
        <p v-if="taken" class="mt-1 text-xs text-destructive">A layout has that name already.</p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="naming = null">Cancel</Button>
        <Button :disabled="!name.trim() || taken" @click="saveName">{{ naming === 'new' ? 'Create' : 'Save' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <ConfirmDialog
    :open="asking !== null"
    :title="asking === 'delete' ? 'Delete the layout' : `Reset ${currentName}`"
    :description="asking === 'delete' ? `${currentName} and its windows go away. Undo cannot bring them back.` : 'The layout goes back to its windows at the start. Undo brings your arrangement back.'"
    :confirm-label="asking === 'delete' ? 'Delete layout' : 'Reset layout'"
    @update:open="(open: boolean) => !open && (asking = null)"
    @confirm="confirm"
  />
</template>
