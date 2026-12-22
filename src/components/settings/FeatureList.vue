<script setup lang="ts">
// The portal's features by kind, the same list in Settings, on a group and in Admin: icon, name, what
// differs in one line below it, and the control of the page at the right. Two even columns on a wide window.
import { computed, type Component } from 'vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import { FEATURE_GROUPS, featureInfo, type FeatureInfo } from '@/lib/features'

type Group = { label: string; features: FeatureInfo[] }
const props = withDefaults(defineProps<{ groups?: Group[]; opens?: boolean }>(), { groups: () => FEATURE_GROUPS, opens: false })
defineEmits<{ (event: 'open', info: FeatureInfo): void }>()

// The groups keep their order; the cut stands where both columns hold about as many rows.
const columns = computed(() => {
  const rows = (groups: Group[]) => groups.reduce((sum, group) => sum + group.features.length + 1, 0)
  const cuts = props.groups.map((_, index) => index + 1)
  const uneven = (cut: number) => Math.abs(rows(props.groups.slice(0, cut)) - rows(props.groups.slice(cut)))
  const best = cuts.reduce((found, cut) => (uneven(cut) < uneven(found) ? cut : found), 1)
  return [props.groups.slice(0, best), props.groups.slice(best)].filter((column) => column.length)
})

const about = (info: FeatureInfo) => [info.description, info.needs && `Needs ${featureInfo(info.needs)?.label}.`].filter(Boolean).join(' ')
</script>

<template>
  <div class="grid gap-y-6 py-5 lg:grid-cols-2 lg:divide-x lg:divide-border-subtle">
    <div v-for="(column, index) in columns" :key="index" class="min-w-0 space-y-6 px-5">
      <div v-for="group in column" :key="group.label">
        <h4 class="type-label">{{ group.label }}</h4>
        <ul class="mt-1.5 divide-y divide-border-subtle">
          <li v-for="info in group.features" :key="info.key" class="flex min-h-12 items-center gap-3 py-2">
            <!-- Repositories exchange metadata; their library icon also stands for tools. -->
            <IconTile :icon="(info.icon as Component)" :tone="info.key === 'repositories' ? 'aqua' : undefined" size="xs" />
            <div class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <button v-if="opens" type="button" class="text-left hover:underline" @click="$emit('open', info)">{{ info.label }}</button>
                <span v-else>{{ info.label }}</span>
                <InfoHint v-if="about(info)" :label="about(info)" :name="`About ${info.label}`" />
              </span>
              <div class="flex flex-wrap gap-x-3 text-[13px] leading-[18px] empty:hidden"><slot name="state" :info="info" /></div>
            </div>
            <div class="flex shrink-0 items-center gap-2"><slot name="control" :info="info" /></div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
