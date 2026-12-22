<script setup lang="ts">
// The leading icon of a dataset row or card by its type: teal for data and profiles, violet for the
// record of a run, red when that run failed.
import { computed } from 'vue'
import { FileJson2, ListChecks, Workflow } from '@lucide/vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import { crateRunState, crateTypeOf } from '@/lib/crateType'
import type { MetadataDoc } from '@/data/types'

const props = withDefaults(defineProps<{ doc: MetadataDoc; size?: 'xs' | 'sm' | 'lg' | 'xl' }>(), { size: 'sm' })
const type = computed(() => crateTypeOf(props.doc))
const icon = computed(() => (type.value === 'profile' ? ListChecks : type.value.endsWith('-run') ? Workflow : FileJson2))
const tone = computed<TileTone>(() => {
  if (!type.value.endsWith('-run')) return 'aqua'
  return crateRunState(props.doc.roCrate) === 'failed' ? 'failed' : 'indigo'
})
</script>

<template>
  <IconTile :icon="icon" :tone="tone" :size="size" />
</template>
