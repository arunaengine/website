<script setup lang="ts">
// The "..." menu of a plugin, run or work row: only the actions possible in its state, in groups.
import type { Component } from 'vue'
import { Ellipsis } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'

export interface MenuAction {
  key: string
  label: string
  icon: Component
  danger?: boolean
}

defineProps<{ name: string; groups: MenuAction[][] }>()
const emit = defineEmits<{ (e: 'pick', key: string): void }>()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" :title="`Actions for ${name}`" :aria-label="`Actions for ${name}`" @click.stop>
        <Ellipsis class="size-4" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-56">
      <template v-for="(group, index) in groups.filter((entries) => entries.length)" :key="index">
        <DropdownMenuSeparator v-if="index" />
        <DropdownMenuItem
          v-for="action in group"
          :key="action.key"
          class="cursor-pointer"
          :class="action.danger ? 'text-destructive focus:text-destructive' : undefined"
          @click="emit('pick', action.key)"
        >
          <component :is="action.icon" class="size-3.5" /> {{ action.label }}
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
