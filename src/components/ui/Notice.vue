<script setup lang="ts">
// The one notice box in the portal, led by the icon of its tone. An error interrupts, the other
// tones are polite status; `lines` renders the follow-up sentences as a list.
import { computed } from 'vue'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from '@lucide/vue'
import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<{
    tone?: 'error' | 'warning' | 'info' | 'success'
    title?: string
    lines?: readonly string[]
    class?: string
    /** Off for a notice that draws an icon of its own. */
    icon?: boolean
  }>(),
  { tone: 'info', title: undefined, lines: undefined, class: undefined, icon: true },
)

const TONE_CLASS = {
  error: 'border-status-failed/30 bg-status-failed/10 text-status-failed',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  info: 'border-primary/20 bg-primary/5 text-foreground/80',
  success: 'border-status-ok/30 bg-status-ok/10 text-emerald-700 dark:text-emerald-300',
} as const

const ICONS = { error: CircleAlert, warning: TriangleAlert, info: Info, success: CircleCheck } as const
const roomy = computed(() => /(^|\s)(p|py)-[45](\s|$)/.test(props.class ?? ''))

const classes = computed(() =>
  cn('relative rounded-lg border px-3.5 py-2.5 text-[13px] leading-5', TONE_CLASS[props.tone], props.class, props.icon && 'pl-10!'),
)
const listed = computed(() => props.lines?.filter(Boolean) ?? [])
</script>

<template>
  <div :class="classes" :role="tone === 'error' ? 'alert' : 'status'">
    <component :is="ICONS[tone]" v-if="icon" class="absolute left-3.5 size-4" :class="[roomy ? 'top-[18px]' : 'top-3', tone === 'info' ? 'text-primary' : '']" aria-hidden="true" />
    <p v-if="title" class="font-medium">{{ title }}</p>
    <slot />
    <ul v-if="listed.length" :class="title || $slots.default ? 'mt-1 list-disc space-y-0.5 pl-4' : 'list-disc space-y-0.5 pl-4'">
      <li v-for="(line, index) in listed" :key="index">{{ line }}</li>
    </ul>
  </div>
</template>
