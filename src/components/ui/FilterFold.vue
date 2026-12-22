<script setup lang="ts">
// The filter menus of a list. On a phone they wait behind one Filters button, so the rows come
// first; from 640 px on they stand in the toolbar as before. `active` counts the filters in use.
import { ref } from 'vue'
import { ListFilter } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'

withDefaults(defineProps<{ active?: number }>(), { active: 0 })
const open = ref(false)
</script>

<template>
  <Button variant="outline" size="sm" class="sm:hidden" :aria-expanded="open" @click="open = !open">
    <ListFilter class="size-3.5" /> Filters <span v-if="active" class="tabular-nums text-muted-foreground">{{ active }}</span>
  </Button>
  <div class="flex flex-wrap items-center gap-2 sm:contents" :class="open ? 'max-sm:w-full' : 'max-sm:hidden'"><slot /></div>
</template>
