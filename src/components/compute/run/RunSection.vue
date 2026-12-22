<script setup lang="ts">
// One section of the run page: a heading with its icon, a completion mark, the state of the
// section and its own controls above the card that holds it.
import { iconTone } from '@/lib/iconTone'
import IconTile from '@/components/ui/IconTile.vue'
import { useId, type Component } from 'vue'
import { CircleCheck, CircleDashed } from '@lucide/vue'

const props = defineProps<{
  id: string
  title: string
  icon?: Component
  /** A green check when the section is complete, a dashed amber circle while it is not. */
  complete: boolean
  /** Nothing was entered here yet, so the defaults earn no check. */
  untouched?: boolean
  /** What the check says, read out by assistive technology. */
  checkLabel: string
}>()

const headingId = `${props.id}-heading`
const uid = useId()
const checkId = `check-${uid}`
</script>

<template>
  <section :id="id" class="scroll-mt-20" :aria-labelledby="headingId" :aria-describedby="checkId">
    <div class="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 max-sm:basis-full">
        <IconTile v-if="icon" :icon="icon" :tone="iconTone(icon) ?? 'royal'" size="xs" class="mr-0.5" />
        <h2 :id="headingId" class="type-section-title shrink-0">{{ title }}</h2>
        <span :id="checkId" role="img" :aria-label="checkLabel" :title="checkLabel" class="inline-flex shrink-0">
          <CircleCheck v-if="complete && !untouched" class="size-4 text-status-ok" aria-hidden="true" />
          <CircleDashed v-else-if="!complete && !untouched" class="size-4 text-status-warn" aria-hidden="true" />
        </span>
        <p class="min-w-0 flex-1 text-xs max-sm:basis-full sm:truncate" :class="complete || untouched ? 'text-muted-foreground' : 'font-medium text-status-warn'">
          <slot name="state" />
        </p>
      </div>
      <div v-if="$slots.controls" class="flex shrink-0 flex-wrap items-center gap-2"><slot name="controls" /></div>
    </div>
    <div v-if="$slots.default" class="surface p-5"><slot /></div>
  </section>
</template>
