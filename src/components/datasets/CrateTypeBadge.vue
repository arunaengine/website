<script setup lang="ts">
// A dataset's type in plain words; a run adds a check or a cross for its outcome.
import { computed } from 'vue'
import { CircleCheck, CircleX } from '@lucide/vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { crateRunState, crateTypeLabel, type CrateType } from '@/lib/crateType'
import { STATE_WORDS } from '@/lib/terms'

const props = defineProps<{ type: CrateType; crate?: unknown }>()
const state = computed(() => (props.type.endsWith('-run') ? crateRunState(props.crate) : null))
const stateLabel = computed(() => (state.value === 'failed' ? STATE_WORDS.failed : STATE_WORDS.completed))
</script>

<template>
  <span class="inline-flex shrink-0 items-center gap-1.5">
    <span class="text-xs font-medium text-muted-foreground">{{ crateTypeLabel(type) }}</span>
    <Tooltip v-if="state" :label="stateLabel">
      <span
        role="img"
        :aria-label="stateLabel"
        tabindex="0"
        class="inline-flex"
        :class="state === 'failed' ? 'text-status-failed' : 'text-status-ok'"
      >
        <component :is="state === 'failed' ? CircleX : CircleCheck" class="size-4" aria-hidden="true" />
      </span>
    </Tooltip>
  </span>
</template>
