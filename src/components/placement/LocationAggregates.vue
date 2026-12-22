<script setup lang="ts">
import EmptyState from '@/components/ui/EmptyState.vue'
import { formatBytes, formatNumber } from '@/lib/utils'
import type { LocationAggregate } from '@/lib/placement'

defineProps<{ aggregates: LocationAggregate[] }>()
</script>

<template>
  <div>
    <ul v-if="aggregates.length" class="divide-y divide-border-subtle">
      <li
        v-for="a in aggregates"
        :key="a.location"
        class="flex flex-wrap items-center gap-x-5 gap-y-1 py-2.5 type-secondary first:pt-0 last:pb-0"
      >
        <span :class="['min-w-0 font-medium', a.mapped ? 'text-foreground' : 'text-muted-foreground']">
          <span class="truncate">{{ a.location }}</span>
        </span>
        <span>{{ a.nodeCount }} {{ a.nodeCount === 1 ? 'node' : 'nodes' }}</span>
        <span v-if="a.mapped" :class="a.connectedCount ? '' : 'text-status-warn'">
          {{ a.connectedCount }} connected
        </span>
        <span v-if="a.fullCount > 0" class="text-destructive">{{ a.fullCount }} full</span>
        <span v-if="a.drainingCount > 0" class="text-status-warn">{{ a.drainingCount }} draining</span>
        <template v-if="a.reportingCount > 0">
          <span>{{ a.reportingCount < a.nodeCount ? 'at least ' : '' }}{{ formatBytes(a.storageBytesUsed) }} stored</span>
          <span v-if="a.documentsHeld !== null">{{ a.reportingCount < a.nodeCount ? 'at least ' : '' }}{{ formatNumber(a.documentsHeld) }} documents</span>
          <span v-if="a.reportingCount < a.nodeCount">{{ a.reportingCount }}/{{ a.nodeCount }} reporting</span>
        </template>
        <span v-else class="text-muted-foreground">No usage reported</span>
      </li>
    </ul>
    <EmptyState v-else compact title="No nodes are mapped to placement locations yet." />
  </div>
</template>
