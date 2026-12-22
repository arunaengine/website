<script setup lang="ts">
// A group's initials in a tinted square. The tone follows the group's id, so a group keeps its color
// on every page.
import { computed } from 'vue'
import { groupTone, type GroupTone } from '@/lib/groupTone'

const props = withDefaults(defineProps<{ id: string; name: string; size?: 'sm' | 'lg' | 'xl' }>(), { size: 'lg' })

const TONES: Record<GroupTone, string> = {
  royal: 'border-aruna-royal/25 bg-aruna-royal/10 text-primary dark:border-aruna-tagline/30 dark:bg-aruna-royal/20',
  aqua: 'border-aruna-aqua/45 bg-aruna-aqua/20 text-cyan-800 dark:border-aruna-aqua/30 dark:bg-aruna-aqua/10 dark:text-aruna-aqua',
  indigo: 'border-aruna-indigo/20 bg-aruna-indigo/10 text-aruna-indigo dark:border-indigo-400/30 dark:bg-aruna-indigo/25 dark:text-indigo-300',
  sky: 'border-aruna-sky/30 bg-aruna-sky/10 text-sky-700 dark:bg-aruna-sky/15 dark:text-aruna-sky',
}
const SIZES = {
  sm: 'size-8 rounded-lg text-xs',
  lg: 'size-10 rounded-[10px] text-sm',
  xl: 'size-11 rounded-xl text-base sm:size-12 sm:text-lg',
}

const tone = computed(() => TONES[groupTone(props.id)])
const initials = computed(() => {
  const words = props.name.split(/[\s_-]+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : props.name.slice(0, 2)).toUpperCase()
})
</script>

<template>
  <span class="grid shrink-0 place-items-center border font-display font-semibold" :class="[tone, SIZES[size]]" aria-hidden="true">{{ initials }}</span>
</template>
