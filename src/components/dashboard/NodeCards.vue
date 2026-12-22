<script setup lang="ts">
// The realm nodes in calm cards: a readable name, its location, an online mark and one line of
// facts. Devices are summed up in one line, never listed. The Status page adds a Details link.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import NodeJobsPopover from '@/components/nodes/NodeJobsPopover.vue'
import NodeNameEdit from '@/components/nodes/NodeNameEdit.vue'
import { nodeActivity, nodeName, nodeOnline, presenceLabel, roleIcon, uptimeLabel } from '@/components/nodes/node-display'
import { nodeType } from '@/components/nodes/promotion'
import { useNow } from '@/composables/useNow'
import type { RealmNodeInfo } from '@/lib/api'
import { formatCount } from '@/lib/formatCount'
import { LOCATION_AFFINITY_KEY } from '@/lib/placement'
import { formatBinary, spaced } from '@/lib/utils'

const props = defineProps<{
  nodes: RealmNodeInfo[]
  devices: RealmNodeInfo[]
  /** The node serving this portal, named as such. */
  localNodeId?: string | null
  /** Offers a Details button per card that opens the node's dialog. */
  details?: boolean
  /** Offered to a realm admin: names a node, null resets it. */
  rename?: (nodeId: string, name: string | null) => Promise<void>
  /** Replaces the role at the start of the facts, such as where a promotion stands. */
  lead?: (node: RealmNodeInfo) => string | null
  /** The realm's last answer failed: no node's state or load is known now. */
  stale?: boolean
  /** When each node started, as the node reports it to a realm token. */
  startedAt?: Record<string, string>
}>()
defineEmits<{ details: [nodeId: string] }>()

function location(node: RealmNodeInfo): string | null {
  const value = node.info?.labels?.[LOCATION_AFFINITY_KEY] || node.placement?.location || ''
  return value && value !== 'default' ? value : null
}

// load_permille is the 1-minute load average per logical core, so it reads as a CPU share.
// The icon and the map name the role; `lead` puts what changes now, such as a promotion, first.
const now = useNow(60_000)

function facts(node: RealmNodeInfo): string {
  const role = props.lead ? props.lead(node) : null
  const uptime = uptimeLabel(props.startedAt?.[node.node_id], now.value)
  const up = uptime ? `Up ${uptime}` : null
  const utilization = node.info?.utilization
  if (!utilization) return spaced([role, 'No report yet', up])
  const parts = [role, `${formatBinary(utilization.storage_bytes_used)} on disk`].filter((part): part is string => Boolean(part))
  if (utilization.load_permille !== undefined && !props.stale) parts.push(`CPU ${Math.round(utilization.load_permille / 10)}%`)
  if (node.placement?.full) parts.push('Full')
  if (node.placement?.draining) parts.push('Draining')
  if (up) parts.push(up)
  return spaced(parts)
}

const activity = nodeActivity

const devicesLine = computed(() => {
  const count = props.devices.length
  if (!count) return null
  const active = props.devices.filter((device) => device.connection_status === 'seen').length
  return `${formatCount(count)} ${count === 1 ? 'device' : 'devices'}, ${formatCount(active)} active`
})
</script>

<template>
  <div class="space-y-2">
    <ul class="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      <li v-for="node in nodes" :key="node.node_id" class="group surface flex min-w-0 flex-col gap-3 p-4 sm:p-5">
        <div class="flex min-w-0 items-center gap-3">
          <span class="shrink-0" role="img" :title="nodeType(node, null)" :aria-label="nodeType(node, null)"><IconTile :icon="roleIcon(node)" :tone="stale || !nodeOnline(node) ? 'muted' : 'neutral'" /></span>
          <div class="min-w-0 flex-1">
            <NodeNameEdit v-if="rename" quiet :name="nodeName(node)" :value="node.display_name" :save="(name) => rename!(node.node_id, name)">
              <RouterLink :to="{ name: 'node', params: { nodeId: node.node_id } }" class="truncate type-card-title hover:underline" :title="node.node_id">{{ nodeName(node) }}</RouterLink>
            </NodeNameEdit>
            <RouterLink v-else :to="{ name: 'node', params: { nodeId: node.node_id } }" class="block truncate type-card-title hover:underline" :title="node.node_id">{{ nodeName(node) }}</RouterLink>
            <p class="flex flex-wrap items-center gap-x-2 type-secondary">
              <Badge v-if="node.node_id === localNodeId" variant="secondary" size="sm">This node</Badge>
              <span v-if="location(node)">{{ location(node) }}</span>
            </p>
          </div>
          <StatusPill v-if="stale" state="Unknown" tone="idle" />
          <Badge v-else-if="nodeOnline(node)" state variant="success">Online</Badge>
          <!-- Without a probe of its address, a node the realm has not confirmed is not known to be down. -->
          <StatusPill v-else :state="presenceLabel.unconfirmed" tone="idle" />
        </div>
        <p class="type-secondary">{{ facts(node) }}</p>
        <div v-if="activity(node) || details" class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <NodeJobsPopover v-if="activity(node)" :node-id="node.node_id" :label="activity(node)!" />
          <!-- Without a count nothing is said about the load. -->
          <span v-else />
          <Button v-if="details" variant="outline" size="sm" @click="$emit('details', node.node_id)">Details</Button>
        </div>
      </li>
    </ul>
    <p v-if="devicesLine" class="text-xs text-muted-foreground">{{ devicesLine }}</p>
  </div>
</template>
