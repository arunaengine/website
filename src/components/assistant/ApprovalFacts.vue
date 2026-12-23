<script setup lang="ts">
// The facts of an approval as labels and values; a changed one shows what stands there now beside it.
import type { ApprovalFact } from '@/lib/assistant/approvalText'

/** `short` keeps each value to two lines; the details show it whole. */
defineProps<{ facts: readonly ApprovalFact[]; short?: boolean }>()
</script>

<template>
  <dl class="grid grid-cols-[minmax(4.5rem,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
    <template v-for="(fact, index) in facts" :key="index">
      <dt class="max-w-32 break-words text-muted-foreground" :class="fact.field ? 'font-mono text-xs leading-[18px]' : ''">{{ fact.label }}</dt>
      <dd class="min-w-0 text-foreground [overflow-wrap:anywhere]" :class="short ? 'line-clamp-2' : ''">
        <span :class="fact.mono ? 'font-mono text-xs' : ''">{{ fact.value }}</span>
        <span v-if="fact.hint" class="ml-2 text-muted-foreground">{{ fact.hint }}</span>
        <span v-if="fact.was" class="ml-2 text-muted-foreground">was {{ fact.was }}</span>
      </dd>
    </template>
  </dl>
</template>
