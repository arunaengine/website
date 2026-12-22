<script setup lang="ts">
// Counts and sizes of one group; never names buckets, objects or datasets.
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import QuotaBar from '@/components/ui/QuotaBar.vue'
import { computed } from 'vue'
import type { GroupStatistics } from '@/lib/api'
import { quotaCountedBytes } from '@/lib/quota'
import { formatBytes, formatNumber } from '@/lib/utils'

/** `activity` leaves out what the cards of the group page already show. */
const props = defineProps<{ stats: GroupStatistics; activity?: boolean }>()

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
    { label: 'Running jobs on this node', value: formatNumber(stats.running_jobs) },
    { label: 'Jobs finished in 24 hours', value: stats.recent_jobs === undefined ? 'Not reported' : formatNumber(stats.recent_jobs) },
  ]
  if (stats.active_tokens) {
    list.push({ label: 'Active tokens on this node', value: formatNumber(stats.active_tokens) })
  }
  return list
})
</script>

<template>
  <div class="space-y-5">
    <DetailList :items="items" :class="activity ? 'sm:grid-cols-3' : 'lg:grid-cols-4'" />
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
