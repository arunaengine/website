<script setup lang="ts">
// One thing of the portal as a row: the tile of its kind, its name above a gray line of facts, its
// state as a pill and a figure at the right edge.
import { computed, h, type Component } from 'vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import IconTile from '@/components/ui/IconTile.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import type { ThingKind } from '@/lib/assistant/thingLinks'
import { THING_ICONS } from '@/lib/assistant/thingLooks'
import { stateTone } from '@/lib/stateBadge'
import { stateWord } from '@/lib/terms'
import { File } from '@lucide/vue'

const props = defineProps<{ kind: ThingKind; name: string; state?: string; figure?: string }>()

// A file shows what it holds, as in every listing of files.
const icon = computed<Component>(() => {
  const { kind, name } = props
  return kind === 'file' ? () => h(ObjectIcon, { name, class: 'size-4' }) : (THING_ICONS[kind] ?? File)
})
</script>

<template>
  <!-- In a narrow card the facts take the whole second line, and state and figure one of their own where
       they would squeeze the name; in a wide one they stand in the middle. -->
  <li class="relative flex min-h-12 items-center gap-3 py-2">
    <IconTile :icon="icon" size="xs" />
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 @lg:grid @lg:grid-cols-[minmax(0,1fr)_auto]">
      <div class="min-w-24 flex-1 font-medium text-foreground [overflow-wrap:anywhere]"><slot>{{ name }}</slot></div>
      <div v-if="state || figure" class="flex items-center gap-3" :class="$slots.facts ? '@lg:row-span-2' : ''">
        <StatusPill v-if="state" :state="stateWord(state)" :tone="stateTone(state)" />
        <span v-if="figure" class="whitespace-nowrap font-medium tabular-nums text-foreground" data-row-figure>{{ figure }}</span>
      </div>
      <div v-if="$slots.facts" class="basis-full text-xs text-muted-foreground @lg:col-span-2 [overflow-wrap:anywhere]" :class="state || figure ? '@lg:col-span-1' : ''"><slot name="facts" /></div>
    </div>
  </li>
</template>
