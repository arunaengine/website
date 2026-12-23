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

const props = defineProps<{ kind: ThingKind; name: string; state?: string; figure?: string }>()

// A file shows what it holds, as in every listing of files.
const icon = computed<Component>(() => {
  const { kind, name } = props
  return kind === 'file' ? () => h(ObjectIcon, { name, class: 'size-4' }) : THING_ICONS[kind]
})
</script>

<template>
  <li class="relative flex min-h-12 items-center gap-3 py-2">
    <IconTile :icon="icon" size="xs" />
    <div class="min-w-0 flex-1">
      <div class="font-medium text-foreground [overflow-wrap:anywhere]"><slot>{{ name }}</slot></div>
      <div v-if="$slots.facts" class="text-xs text-muted-foreground [overflow-wrap:anywhere]"><slot name="facts" /></div>
    </div>
    <StatusPill v-if="state" :state="stateWord(state)" :tone="stateTone(state)" />
    <span v-if="figure" class="shrink-0 whitespace-nowrap font-medium tabular-nums text-foreground" data-row-figure>{{ figure }}</span>
  </li>
</template>
