<script setup lang="ts">
// A group's initials in a tinted square. The tone follows the group's id, so a group keeps its color
// on every page.
import { computed } from 'vue'
import { groupInitials, groupTone, type GroupTone } from '@/lib/groupTone'

const props = withDefaults(defineProps<{ id: string; name: string; size?: 'xs' | 'sm' | 'lg' | 'xl' }>(), { size: 'lg' })

const TONES: Record<GroupTone, string> = {
  royal: 'border-tone-royal-edge bg-tone-royal-ground text-tone-royal',
  aqua: 'border-tone-aqua-edge bg-tone-aqua-ground text-tone-aqua',
  indigo: 'border-tone-indigo-edge bg-tone-indigo-ground text-tone-indigo',
  sky: 'border-tone-sky-edge bg-tone-sky-ground text-tone-sky',
}
const SIZES = {
  xs: 'size-7 rounded-lg text-[11px]',
  sm: 'size-8 rounded-lg text-xs',
  lg: 'size-10 rounded-[10px] text-sm',
  xl: 'size-11 rounded-xl text-base sm:size-12 sm:text-lg',
}

const tone = computed(() => TONES[groupTone(props.id)])
const initials = computed(() => groupInitials(props.name))
</script>

<template>
  <span class="grid shrink-0 place-items-center border font-display font-semibold" :class="[tone, SIZES[size]]" aria-hidden="true">{{ initials }}</span>
</template>
