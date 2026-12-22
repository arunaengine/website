<script setup lang="ts">
// A dataset's type in plain words; a run adds a check or a cross for its outcome. A list calls every
// saved run a run record, its formal type stands in the title and on the page of the record.
import { computed } from 'vue'
import { CircleCheck, CircleX } from '@lucide/vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { crateRunState, crateTypeLabel, type CrateType } from '@/lib/crateType'
import { STATE_WORDS } from '@/lib/terms'

/** `list`: the word of a list; `table`: the same at the size of a table cell; `mark`: the outcome
    alone, beside a title, with the type in its tooltip. */
const props = defineProps<{ type: CrateType; crate?: unknown; list?: boolean; table?: boolean; mark?: boolean }>()
const word = computed(() => ((props.list || props.table) && props.type.endsWith('-run') ? 'Run record' : crateTypeLabel(props.type)))
const state = computed(() => (props.type.endsWith('-run') ? crateRunState(props.crate) : null))
const stateWord = computed(() => (state.value === 'failed' ? STATE_WORDS.failed : STATE_WORDS.completed))
const stateLabel = computed(() => (props.mark ? `${crateTypeLabel(props.type)}: ${stateWord.value.toLowerCase()}` : stateWord.value))
</script>

<template>
  <span class="inline-flex shrink-0 items-center gap-1.5">
    <span v-if="!mark" class="text-muted-foreground" :class="table ? 'text-sm' : 'text-xs font-medium'" :title="crateTypeLabel(type)">{{ word }}</span>
    <Tooltip v-if="state" :label="stateLabel">
      <span
        role="img"
        :aria-label="stateLabel"
        tabindex="0"
        class="inline-flex"
        :class="state === 'failed' ? 'text-status-failed' : 'text-status-ok'"
      >
        <component :is="state === 'failed' ? CircleX : CircleCheck" :class="mark ? 'size-5 sm:size-6' : 'size-4'" aria-hidden="true" />
      </span>
    </Tooltip>
  </span>
</template>
