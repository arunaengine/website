<script setup lang="ts">
// The leading icon of a dataset row or card by its type, red for the record of a failed run.
import { computed } from 'vue'
import { FileJson2, ListChecks, Workflow } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import { crateRunState, crateTypeOf } from '@/lib/crateType'
import type { MetadataDoc } from '@/data/types'

const props = withDefaults(defineProps<{ doc: MetadataDoc; size?: 'xs' | 'sm' | 'lg' | 'xl' }>(), { size: 'sm' })
const type = computed(() => crateTypeOf(props.doc))
const icon = computed(() => (type.value === 'profile' ? ListChecks : type.value.endsWith('-run') ? Workflow : FileJson2))
const failed = computed(() => type.value.endsWith('-run') && crateRunState(props.doc.roCrate) === 'failed')
</script>

<template>
  <IconTile :icon="icon" :tone="failed ? 'failed' : undefined" :size="size" />
</template>
