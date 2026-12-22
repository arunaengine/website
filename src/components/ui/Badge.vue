<script setup lang="ts">
import { computed, type Component } from 'vue'
import { CircleAlert, CircleCheck, CircleX, LoaderCircle, TriangleAlert } from '@lucide/vue'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary/10 text-primary ring-1 ring-inset ring-primary/20',
        secondary:
          'border-transparent bg-muted text-foreground/80',
        outline:
          'border-border text-foreground/70',
        success:
          'border-transparent bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/20',
        warn:
          'border-transparent bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/20',
        destructive:
          'border-transparent bg-destructive/10 text-destructive ring-1 ring-inset ring-destructive/30',
        accent:
          'border-transparent bg-aruna-aqua/15 text-aruna-navy ring-1 ring-inset ring-aruna-aqua/40 dark:text-aruna-aqua dark:ring-aruna-aqua/25',
        royal:
          'border-transparent bg-aruna-royal/10 text-aruna-royal ring-1 ring-inset ring-aruna-royal/25 dark:bg-aruna-royal/20 dark:text-aruna-aqua dark:ring-aruna-royal/35',
        sky: 'border-transparent bg-aruna-sky/10 text-sky-700 ring-1 ring-inset ring-aruna-sky/25 dark:bg-aruna-sky/15 dark:text-aruna-aqua dark:ring-aruna-sky/25',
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
  success: { icon: CircleCheck, color: 'border-status-ok/25 bg-status-ok/10 text-status-ok dark:bg-status-ok/10 dark:text-status-ok' },
  warn: { icon: TriangleAlert, color: 'border-status-warn/25 bg-status-warn/10 text-status-warn dark:bg-status-warn/10 dark:text-status-warn' },
  destructive: { icon: CircleX, color: 'border-status-failed/25 bg-status-failed/10 text-status-failed' },
  sky: { icon: LoaderCircle, color: 'border-status-running/25 bg-status-running/10 text-status-running dark:bg-status-running/10 dark:text-status-running' },
}
const NEUTRAL = { icon: CircleAlert, color: 'border-border-subtle bg-muted text-muted-foreground' }
const look = computed(() => (props.state ? STATE_LOOKS[props.variant ?? 'default'] ?? NEUTRAL : null))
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
