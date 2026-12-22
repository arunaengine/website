<script setup lang="ts">
import { computed, useSlots, type Component } from 'vue'
import { CircleCheck, CircleX, LoaderCircle, TriangleAlert } from '@lucide/vue'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { stateIcon } from '@/lib/stateIcon'

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  {
    variants: {
      variant: {
        default:
          'border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral',
        secondary:
          'border-transparent bg-muted text-foreground/80',
        outline:
          'border-border text-foreground/70',
        success:
          'border-transparent bg-status-ok-ground text-status-ok ring-1 ring-inset ring-status-ok-edge',
        warn:
          'border-transparent bg-status-warn-ground text-status-warn ring-1 ring-inset ring-status-warn-edge',
        destructive:
          'border-transparent bg-status-failed-ground text-destructive ring-1 ring-inset ring-status-failed-edge',
        accent:
          'border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral',
        royal:
          'border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral',
        sky: 'border-tone-neutral-edge bg-tone-neutral-ground text-tone-neutral',
      },
      size: {
        md: '',
        sm: 'px-1.5 py-0 leading-4',
        // A bare count: a true circle up to three digits, a pill beyond.
        count: 'h-5 min-w-5 justify-center px-0 py-0 leading-none tabular-nums',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  },
)

type Variant = VariantProps<typeof badgeVariants>['variant']
type Size = VariantProps<typeof badgeVariants>['size']

const props = defineProps<{
  variant?: Variant
  size?: Size
  class?: string
  /** The badge names a state: it gets the icon and the colors of a StatusPill. */
  state?: boolean
}>()
const STATE_LOOKS: Partial<Record<NonNullable<Variant>, { icon: Component; color: string }>> = {
  success: { icon: CircleCheck, color: 'border-status-ok-edge bg-status-ok-ground text-status-ok' },
  warn: { icon: TriangleAlert, color: 'border-status-warn-edge bg-status-warn-ground text-status-warn' },
  destructive: { icon: CircleX, color: 'border-status-failed-edge bg-status-failed-ground text-status-failed' },
  sky: { icon: LoaderCircle, color: 'border-status-running-edge bg-status-running-ground text-status-running' },
}
const slots = useSlots()
// Any other state is neutral, with the icon of its word.
const neutral = () => ({ icon: stateIcon(String(slots.default?.()[0]?.children ?? '')), color: 'border-border-subtle bg-muted text-muted-foreground' })
const look = computed(() => (props.state ? STATE_LOOKS[props.variant ?? 'default'] ?? neutral() : null))
// Badges read in sentence case: an uppercase or letter spacing a caller still passes is dropped.
const SHOUTING = /^(uppercase|tracking-\S+)$/
const classes = computed(() =>
  cn(
    badgeVariants({ variant: props.variant, size: props.size }),
    look.value && ['h-[22px] gap-1 whitespace-nowrap px-2 py-0 ring-0', look.value.color],
    props.class?.split(/\s+/).filter((name) => !SHOUTING.test(name)).join(' '),
  ),
)
</script>

<template>
  <span :class="classes"><component :is="look.icon" v-if="look" class="size-3 shrink-0" :class="look.icon === LoaderCircle ? 'motion-safe:animate-spin' : ''" aria-hidden="true" /><slot /></span>
</template>
