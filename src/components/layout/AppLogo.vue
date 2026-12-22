<script setup lang="ts">
import { computed } from 'vue'
import { useTheme } from '@/composables/useTheme'
import iconMark from '@/assets/brand/icon-mark.avif'
import lockup from '@/assets/brand/lockup-horizontal.avif'
import lockupWhite from '@/assets/brand/lockup-horizontal-white.avif'

// The ARUNA wordmark is a custom typeface and must never be typed in a
// UI font; only the pre-aligned bundled image lockups are used.
const props = withDefaults(
  defineProps<{
    /** Rendered height of the mark in px */
    size?: number
    /** 'lockup' = icon + ARUNA wordmark image · 'icon' = wave mark only · 'mark' = the same without its margin */
    variant?: 'lockup' | 'icon' | 'mark'
    subtitle?: string
    class?: string
  }>(),
  {
    size: 24,
    variant: 'lockup',
    subtitle: '',
  },
)

const { isDark } = useTheme()

const src = computed(() => {
  if (props.variant !== 'lockup') return iconMark
  return isDark.value ? lockupWhite : lockup
})

/* lockup-horizontal.png is 1867×342 */
const width = computed(() =>
  props.variant === 'icon' ? props.size : Math.round(props.size * (1867 / 342)),
)
</script>

<template>
  <!-- The bands fill 75 by 43 percent of the square file; the box shows only them. -->
  <span v-if="variant === 'mark'" class="relative block shrink-0 overflow-hidden" :class="$props.class" :style="{ height: `${size}px`, width: `${size * 1.745}px` }">
    <img :src="src" alt="Aruna" class="absolute max-w-none select-none" :style="{ width: `${size * 2.342}px`, left: `${size * -0.341}px`, top: `${size * -0.622}px` }" draggable="false" />
  </span>
  <div v-else :class="['flex flex-col items-start', $props.class]">
    <img
      :src="src"
      :height="size"
      :width="width"
      :style="{ height: `${size}px`, width: 'auto' }"
      alt="Aruna"
      class="shrink-0 select-none self-start"
      draggable="false"
    />
    <span
      v-if="subtitle && variant === 'lockup'"
      class="tagline mt-1.5 text-xs"
    >
      {{ subtitle }}
    </span>
  </div>
</template>
