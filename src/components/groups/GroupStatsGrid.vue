<script setup lang="ts">
import { CircleCheck, KeyRound, ListTodo } from '@lucide/vue'
import FactTile from '@/components/ui/FactTile.vue'
// Counts and sizes of one group; never names buckets, objects or datasets.
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import QuotaBar from '@/components/ui/QuotaBar.vue'
import { computed } from 'vue'
import type { GroupStatistics } from '@/lib/api'
import { quotaCountedBytes } from '@/lib/quota'
import { formatBytes, formatNumber } from '@/lib/utils'

/** `activity` leaves out what the cards of the group page already show. */
const props = defineProps<{ stats: GroupStatistics; activity?: boolean }>()

const activityItems = computed(() => {
  const stats = props.stats
  return [
    { label: 'Running jobs', value: formatNumber(stats.running_jobs), icon: ListTodo },
    { label: 'Finished in the last 24 hours', value: stats.recent_jobs === undefined ? 'Not reported' : formatNumber(stats.recent_jobs), icon: CircleCheck },
    { label: 'Active tokens', value: stats.active_tokens === undefined ? 'Not reported' : formatNumber(stats.active_tokens), icon: KeyRound },
  ]
})
const items = computed<Detail[]>(() => {
  const stats = props.stats
  const list: Detail[] = [
    ...(props.activity ? [] : [{ label: 'Members', value: formatNumber(stats.members) }]),
    ...(props.activity ? [] : [{ label: 'Admins', value: formatNumber(stats.admins) }]),
    ...(props.activity ? [] : [
      { label: 'Buckets', value: formatNumber(stats.distinct_buckets ?? stats.buckets) },
      { label: 'Files', value: formatNumber(stats.objects) },
      { label: 'Stored', value: formatBytes(stats.logical_bytes) },
      { label: 'Referenced', value: formatBytes(stats.referenced_bytes) },
    ]),
    ...(props.activity ? [] : activityItems.value),
  ]
  return list
})
</script>

<template>
  <div class="space-y-5">
    <dl v-if="activity" class="grid gap-4 sm:grid-cols-3">
      <FactTile v-for="item in activityItems" :key="item.label" :icon="item.icon" :label="item.label"><span class="tabular-nums" :class="item.value === 'Not reported' ? 'text-muted-foreground' : ''">{{ item.value }}</span></FactTile>
    </dl>
    <DetailList v-else :items="items" class="lg:grid-cols-4" />
    <div v-if="stats.quota && !activity">
      <p class="type-label mb-1">Quota</p>
      <QuotaBar
        :used="quotaCountedBytes(stats)"
        :quota="stats.quota.quota_bytes"
        :ceiling="stats.quota.ceiling_bytes"
        :warn="stats.quota.warning"
      />
    </div>
  </div>
</template>
