<script setup lang="ts">
// The first line of a card that the open tab already names: a search or a count, what the section is for
// and its actions. Under a row of tabs (TAB_ACTIONS) the actions stand at the end of that row.
import { computed, inject } from 'vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import { TAB_ACTIONS } from './tabActions'

defineProps<{ name: string; count?: string; info?: string }>()

const row = inject(TAB_ACTIONS, null)
const end = computed(() => row?.value ?? null)
</script>

<template>
  <Teleport v-if="row && end" :to="end">
    <span v-if="count" class="text-sm tabular-nums text-muted-foreground max-sm:hidden">{{ count }}</span>
    <InfoHint v-if="info" :label="info" :name="`About ${name}`" />
    <slot name="actions" />
  </Teleport>
  <div v-if="$slots.default || (!row && (count || $slots.actions))" class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-subtle px-5 py-2.5">
    <slot />
    <span v-if="count && !row" class="text-sm tabular-nums text-muted-foreground">{{ count }}</span>
    <InfoHint v-if="info && !row" :label="info" :name="`About ${name}`" />
    <div v-if="$slots.actions && !row" class="ml-auto flex flex-wrap items-center gap-2"><slot name="actions" /></div>
  </div>
</template>
