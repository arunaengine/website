<script setup lang="ts">
// The portal's features by kind, the same list in Settings, on a group and in Admin: icon, name, what
// differs in one line below it, and the control of the page at the right. The name opens the details.
import { computed, type Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'
import { FEATURE_GROUPS, featureInfo, type FeatureInfo } from '@/lib/features'

type Group = { label: string; features: FeatureInfo[] }
const props = withDefaults(defineProps<{ groups?: Group[] }>(), { groups: () => FEATURE_GROUPS })
defineEmits<{ (event: 'open', info: FeatureInfo): void }>()

// Of all ways to share the groups between two columns, the first one at the left, the most even wins.
const columns = computed(() => {
  const rows = (groups: Group[]) => groups.reduce((sum, group) => sum + group.features.length + 1, 0)
  const splits = Array.from({ length: 2 ** Math.max(0, props.groups.length - 1) }, (_, bits) => {
    const left = props.groups.filter((_, index) => !index || bits & (1 << (index - 1)))
    return [left, props.groups.filter((group) => !left.includes(group))]
  })
  const uneven = ([left, right]: Group[][]) => Math.abs(rows(left!) - rows(right!))
  return splits.reduce((best, split) => (uneven(split) < uneven(best) ? split : best)).filter((column) => column.length)
})

const about = (info: FeatureInfo) => [info.description, info.needs && `Needs ${featureInfo(info.needs)?.label}.`].filter(Boolean).join(' ')
</script>

<template>
  <div class="grid gap-y-6 py-5 lg:grid-cols-2 lg:divide-x lg:divide-border-subtle">
    <div v-for="(column, index) in columns" :key="index" class="min-w-0 space-y-6 px-5">
      <div v-for="group in column" :key="group.label">
        <h4 class="type-card-title">{{ group.label }}</h4>
        <ul class="mt-1.5 divide-y divide-border-subtle">
          <li v-for="info in group.features" :key="info.key" class="flex min-h-12 items-center gap-3 py-2 max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:gap-y-0">
            <IconTile :icon="(info.icon as Component)" size="xs" />
            <!-- On a phone what differs takes the whole row below the name and the control. -->
            <div class="min-w-0 flex-1 max-sm:contents">
              <button type="button" class="block text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :title="about(info) || undefined" @click="$emit('open', info)">{{ info.label }}</button>
              <div class="flex flex-wrap gap-x-3 text-[13px] leading-[18px] empty:hidden max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2"><slot name="state" :info="info" /></div>
            </div>
            <div class="flex shrink-0 items-center gap-2"><slot name="control" :info="info" /></div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
