<script setup lang="ts">
// The realm nodes in calm cards: a readable name, its location, an online mark and what the node is
// for. Devices are summed up in one line, never listed. The Status page adds a Details link.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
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
import { formatBinary } from '@/lib/utils'

const props = defineProps<{
  nodes: RealmNodeInfo[]
  devices: RealmNodeInfo[]
  /** The node serving this portal, named as such. */
  localNodeId?: string | null
  /** Offers a Details button per card that opens the node's dialog. */
  details?: boolean
  /** Offered to a realm admin: names a node, null resets it. */
  rename?: (nodeId: string, name: string | null) => Promise<void>
  /** Names the stored data and the jobs of each node too, for a realm with more nodes than the bars of the page name. */
  figures?: boolean
  /** Replaces the role, such as where a promotion stands. */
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
const now = useNow(60_000)
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

function facts(node: RealmNodeInfo): Detail[] {
  const uptime = uptimeLabel(props.startedAt?.[node.node_id], now.value)
  const load = props.stale ? undefined : node.info?.utilization?.load_permille
  return [
    { label: 'Role', value: props.lead?.(node) ?? nodeType(node, null).replace(' node', '') },
    { label: 'Runtime', value: node.info ? node.info.executors.map((executor) => capital(executor.kind)).join(', ') || 'None' : 'Not reported' },
    ...(props.figures ? [{ label: 'On disk', value: node.info?.utilization ? formatBinary(node.info.utilization.storage_bytes_used) : 'Not reported' }] : []),
    ...(load === undefined ? [] : [{ label: 'CPU load', value: `${Math.round(load / 10)}%` }]),
    ...(uptime ? [{ label: 'Up', value: uptime }] : []),
  ]
}

// The bars of the page count the jobs; the button opens their list.
function activity(node: RealmNodeInfo): string | null {
  const counted = nodeActivity(node)
  return !counted || props.figures ? counted : node.info?.utilization?.imports_running ? 'Importing' : 'Running jobs'
}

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
              <Badge v-if="node.placement?.full" state variant="warn" size="sm">Full</Badge>
              <Badge v-if="node.placement?.draining" state variant="warn" size="sm">Draining</Badge>
            </p>
          </div>
          <StatusPill v-if="stale" state="Unknown" tone="idle" />
          <Badge v-else-if="nodeOnline(node)" state variant="success">Online</Badge>
          <!-- Without a probe of its address, a node the realm has not confirmed is not known to be down. -->
          <StatusPill v-else :state="presenceLabel.unconfirmed" tone="idle" />
        </div>
        <DetailList :items="facts(node)" class="grid-cols-2" />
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
