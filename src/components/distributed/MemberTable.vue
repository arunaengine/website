<script setup lang="ts">
// Nodes of one bucket: state, data strategy, metadata coverage and lag.
import Badge from '@/components/ui/Badge.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { MEMBER_TONE, stamp, type DistributedBucket, type DistributedMember } from '@/lib/distribution'
import { toneVariant } from '@/lib/stateBadge'

const props = defineProps<{ bucket: DistributedBucket }>()
const { nodeById } = useRealmNodes()

const locationOf = (nodeId: string) => nodeById(nodeId)?.location ?? 'Not set'

// A node that left and joined again has two members; a range that names its members counts per member.
function roles(member: DistributedMember) {
  const ranges = props.bucket.ranges
  return {
    writes: ranges.filter((range) => (range.coordinatorId ? range.coordinatorId === member.memberId : range.coordinator === member.nodeId)).length,
    copies: ranges.filter((range) => (range.replicaIds ? range.replicaIds.includes(member.memberId ?? '') : range.replicas.includes(member.nodeId))).length,
  }
}
</script>

<template>
  <div class="overflow-x-auto rounded-md border border-border">
    <table class="data-table-stack w-full text-left text-xs sm:min-w-[52rem]">
      <thead class="border-b border-border-subtle bg-muted/40 text-muted-foreground">
        <tr>
          <th class="px-3 py-2 font-medium">Node</th>
          <th class="px-3 py-2 font-medium">Location</th>
          <th class="px-3 py-2 font-medium">State</th>
          <th class="px-3 py-2 font-medium">Data strategy</th>
          <th class="px-3 py-2 font-medium">Metadata</th>
          <th class="px-3 py-2 font-medium">Writes</th>
          <th class="px-3 py-2 font-medium">Copies</th>
          <th class="px-3 py-2 font-medium">Replication lag</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border-subtle">
        <tr v-for="(member, index) in bucket.members" :key="member.memberId ?? `${member.nodeId}#${index}`" data-member-row>
          <td class="px-3 py-2 font-medium"><NodeLabel :node-id="member.nodeId" /></td>
          <td data-label="Location" class="px-3 py-2">{{ locationOf(member.nodeId) }}</td>
          <td data-label="State" class="px-3 py-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <Badge state :variant="toneVariant(MEMBER_TONE[member.state])" size="sm">{{ member.state }}</Badge>
              <Badge state v-if="member.admitted === false" variant="warn" size="sm">Not admitted</Badge>
              <Badge state v-if="member.unreachable || member.unreachableSince" variant="warn" size="sm" :title="member.unreachableSince ? `Since ${stamp(member.unreachableSince)}` : undefined">unreachable</Badge>
            </div>
          </td>
          <td data-label="Data strategy" class="px-3 py-2">{{ member.strategy }}</td>
          <td data-label="Metadata" class="px-3 py-2">{{ member.coverage }}</td>
          <td data-label="Writes" class="px-3 py-2">{{ roles(member).writes }} {{ roles(member).writes === 1 ? 'range' : 'ranges' }}</td>
          <td data-label="Copies" class="px-3 py-2">{{ roles(member).copies }} {{ roles(member).copies === 1 ? 'range' : 'ranges' }}</td>
          <td data-label="Replication lag" class="px-3 py-2">{{ member.lag ?? 'Not reported' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
