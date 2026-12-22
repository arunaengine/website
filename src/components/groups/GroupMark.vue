<script setup lang="ts">
// A group's initials in the tile that icons wear, so a group is told from a kind of thing by its letters.
import { computed } from 'vue'
import PageTile from '@/components/ui/PageTile.vue'
import { groupInitials } from '@/lib/groupInitials'

const props = withDefaults(defineProps<{ id: string; name: string; size?: 'xs' | 'sm' | 'lg' | 'xl' }>(), { size: 'lg' })

const SIZES = {
  xs: 'size-7 rounded-lg text-[11px]',
  sm: 'size-8 rounded-lg text-xs',
  lg: 'size-10 rounded-[10px] text-sm',
  xl: '',
}

const initials = computed(() => groupInitials(props.name))
</script>

<template>
  <PageTile v-if="size === 'xl'"><span class="font-display text-base font-semibold sm:text-lg">{{ initials }}</span></PageTile>
  <span v-else class="grid shrink-0 place-items-center border border-tone-neutral-edge bg-tone-neutral-ground font-display font-semibold text-tone-neutral" :class="SIZES[size]" aria-hidden="true">{{ initials }}</span>
</template>
