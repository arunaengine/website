<script setup lang="ts">
// One decision of the Resources or Placement card: its icon and label, whether it was changed from
// the default, and the value with its note behind an info icon. Editing replaces the value in place.
import type { Component } from 'vue'
import { Info } from '@lucide/vue'
import Tooltip from '@/components/ui/Tooltip.vue'

defineProps<{ label: string; tag: string; value: string; sub?: string; icon: Component }>()
</script>

<template>
  <div class="relative min-w-0 pl-8">
    <dt class="type-label"><component :is="icon" class="absolute left-0 top-2.5 size-5 text-tone-neutral" aria-hidden="true" />{{ label }}<template v-if="tag !== 'default'">, {{ tag }}</template></dt>
    <dd class="mt-0.5 min-w-0">
      <slot>
        <span class="inline-flex max-w-full items-center gap-1 text-[15px] font-medium leading-[22px] text-foreground">
          <span class="truncate" :title="value">{{ value }}</span>
          <Tooltip v-if="sub" :label="sub">
            <span class="inline-flex shrink-0 text-muted-foreground" tabindex="0" :aria-label="sub"><Info class="size-3.5" aria-hidden="true" /></span>
          </Tooltip>
        </span>
      </slot>
    </dd>
  </div>
</template>
