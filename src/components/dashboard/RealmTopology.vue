<script setup lang="ts">
// The realm topology: the node serving this portal in the middle, the other nodes around it and, in the
// desktop, this computer below. Its own connections bend and meet at it, never a guessed mesh. A line
// is gray, blue for the node pointed at, dashed while unconfirmed and red once the node did not answer.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { CircleCheck, CircleX, Laptop, MapPin } from '@lucide/vue'
import type { RealmNodeInfo } from '@/lib/api'
import { nodeName, nodeOnline, roleIcon } from '@/components/nodes/node-display'
import { nodeType } from '@/components/nodes/promotion'
import { THIS_COMPUTER } from '@/composables/useRealmNodes'
import { GRAPH_GROUND } from '@/lib/graphGround'
import { spaced } from '@/lib/utils'

const props = defineProps<{
  nodes: RealmNodeInfo[]
  /** The node serving this portal, drawn in the middle. */
  localPeerId?: string
  /** This computer in the desktop: its node id, name and the realm nodes it is connected to now. */
  computer?: { id: string; name: string; peers: string[] } | null
  /** The nodes whose own address did not answer. */
  offline?: string[]
  /** The node lit up from the node table. */
  highlight?: string | null
}>()
const emit = defineEmits<{ select: [nodeId: string]; hover: [nodeId: string | null] }>()

const RING = 20
const HUB_RING = 22
const DEVICE_RING = 18
const ARC = RING + 6
const LABEL_MAX = 22
// Where the name and the type stand, counted from the edge of the ring.
const BELOW = [18, 33] as const

// Drawn in the pane's own pixels, so rings and labels keep their size at every width. The other
// nodes stand above the hub in a flat triangle, lifted more on a narrow pane so labels stay apart.
const root = ref<HTMLElement | null>(null)
const size = useElementSize(root)
const box = computed(() => {
  const w = size.width.value || 520
  const h = size.height.value || 330
  const narrow = w < 470
  const below = props.computer ? 58 + 72 : 0
  const lift = below || h < 260 ? 48 : 72
  const spreadX = narrow ? Math.max(80, (w - 32) / 2 - 64) : Math.min(320, Math.max(144, (w - 32) / 2 - 66))
  const top = 44
  const room = h - 28 - top
  const hubY = top + Math.max(0, (room - lift - 35 - 58 - below) / 2) + lift + 35
  return { w, h, cx: w / 2, hubY, lift, spreadX, spreadY: 70, deviceY: hubY + 58 + Math.min(110, Math.max(28, room - lift - 35 - 58 - 72)) + DEVICE_RING }
})

const hub = computed(() => (props.localPeerId ? props.nodes.find((node) => node.node_id === props.localPeerId) : undefined))
// The other nodes on a flat ellipse starting at the left, so two of them stand beside the hub.
const placed = computed(() => {
  const others = props.nodes.filter((node) => node !== hub.value).sort((a, b) => a.node_id.localeCompare(b.node_id))
  return others.map((node, index) => {
    const angle = Math.PI + (2 * Math.PI * index) / others.length
    const { cx, hubY, lift, spreadX, spreadY } = box.value
    return { node, x: cx + Math.cos(angle) * spreadX, y: hubY - lift + Math.sin(angle) * spreadY }
  })
})
// The spokes first, the hub last so it sits on top.
const spots = computed(() => [
  // A node above the hub wears its name on top where there is room, so no line crosses it.
  ...placed.value.map((spot) => ({ ...spot, r: RING, isHub: false, named: spot.y < box.value.hubY && spot.y > RING + 52 ? ([-28, -12] as const) : BELOW })),
  ...(hub.value ? [{ node: hub.value, x: box.value.cx, y: box.value.hubY, r: HUB_RING, isHub: true, named: BELOW }] : []),
])
interface Spot { x: number; y: number; r: number }
// A line leaves its node flat, bends at (cx, cy) and runs straight into the node where lines meet.
function bend(from: Spot, to: Spot, x: number, y: number): string {
  // A node straight above or below needs no bend.
  const straight = [from, to].some((spot) => Math.hypot(x - spot.x, y - spot.y) < 1)
  const [cx, cy] = straight ? [(from.x + to.x) / 2, (from.y + to.y) / 2] : [x, y]
  const edge = (spot: Spot) => {
    const length = Math.hypot(cx - spot.x, cy - spot.y) || 1
    return `${spot.x + ((cx - spot.x) / length) * (spot.r + 3)} ${spot.y + ((cy - spot.y) / length) * (spot.r + 3)}`
  }
  return `M ${edge(from)} Q ${cx} ${cy} ${edge(to)}`
}
const isOffline = (node: RealmNodeInfo) => Boolean(props.offline?.includes(node.node_id)) && !nodeOnline(node)
const edges = computed(() => {
  const { cx, hubY } = box.value
  const end = { x: cx, y: hubY, r: HUB_RING }
  return hub.value
    ? placed.value.map((spot) => ({
        id: spot.node.node_id,
        state: isOffline(spot.node) ? ('broken' as const) : spot.node.connection_status === 'connected' ? ('connected' as const) : ('open' as const),
        path: bend({ ...spot, r: RING }, end, cx + (spot.x - cx) * 0.34, spot.y),
      }))
    : []
})

const computerSpot = computed(() => {
  const own = props.computer
  if (!own) return null
  const peers = new Set(own.peers)
  const { cx, hubY, deviceY } = box.value
  const targets = [...(hub.value ? [{ node: hub.value, x: cx, y: hubY, r: HUB_RING }] : []), ...placed.value.map((spot) => ({ ...spot, r: RING }))]
  const lines = targets
    .filter((target) => peers.has(target.node.node_id))
    .map((target) => ({ id: target.node.node_id, path: bend({ x: cx, y: deviceY, r: DEVICE_RING }, target, target.x, deviceY) }))
  const named = own.name !== THIS_COMPUTER
  const type = ['Device', named ? 'this computer' : '', lines.length ? '' : 'not connected'].filter(Boolean).join(', ')
  return { ...own, label: short(own.name), type, lines, connected: lines.length > 0 }
})

function short(name: string): string {
  const chars = Array.from(name)
  return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join('')}…` : name
}
// The node cards' type without its last word: a server that runs jobs is Compute, else Storage.
const typeOf = (node: RealmNodeInfo) => nodeType(node, null).replace(/ node$/, '')
const importing = (node: RealmNodeInfo) => (node.info?.utilization?.imports_running ?? 0) > 0
// The line under a name: the type, which node this is and what is unusual about it.
const noteOf = (node: RealmNodeInfo) => spaced([typeOf(node), node === hub.value && 'This node', importing(node) && 'Importing', isOffline(node) ? 'Offline' : !nodeOnline(node) && 'Not confirmed'])
// A three-quarter arc around the ring while the node imports.
function arc(x: number, y: number): string {
  const point = (deg: number) => [x + ARC * Math.cos(((deg - 90) * Math.PI) / 180), y + ARC * Math.sin(((deg - 90) * Math.PI) / 180)]
  const [[sx, sy], [ex, ey]] = [point(0), point(270)]
  return `M ${sx} ${sy} A ${ARC} ${ARC} 0 1 1 ${ex} ${ey}`
}

// One place for every node is said here; several stand in the card and on each node.
const placeLabel = computed(() => {
  const places = props.nodes.map((node) => node.place?.trim() || null)
  const distinct = new Set(places.filter(Boolean))
  if (distinct.size === 1 && places.every(Boolean)) return `All nodes are in ${[...distinct][0]}`
  return null
})

const select = (nodeId: string) => emit('select', nodeId)
const pointed = ref<string | null>(null)
const lit = (nodeId: string) => props.highlight === nodeId || pointed.value === nodeId
function hover(nodeId: string | null) {
  pointed.value = nodeId
  emit('hover', nodeId)
}
const label = computed(() =>
  computerSpot.value
    ? `Realm node topology. This computer, ${computerSpot.value.name}, is ${computerSpot.value.connected ? 'connected' : 'not connected'}.`
    : 'Realm node topology',
)
</script>

<template>
  <div ref="root" class="absolute inset-0" :class="GRAPH_GROUND">
    <p v-if="placeLabel" class="absolute left-4 top-4 z-10 flex items-center gap-1.5 type-secondary">
      <MapPin class="size-3.5" aria-hidden="true" />{{ placeLabel }}
    </p>
    <p v-if="!nodes.length" class="absolute inset-0 grid place-items-center text-sm text-muted-foreground">This realm has no nodes yet.</p>
    <svg v-else :viewBox="`0 0 ${box.w} ${box.h}`" class="absolute inset-0 h-full w-full" role="img" :aria-label="label">
      <g fill="none" stroke-width="1.75" stroke-linecap="round">
        <path v-for="line in computerSpot?.lines ?? []" :key="`device-${line.id}`" :d="line.path" stroke="var(--graph-line)" />
        <path
          v-for="edge in edges"
          :key="edge.id"
          :d="edge.path"
          :stroke="edge.state === 'broken' ? 'var(--mark-failed)' : lit(edge.id) ? 'var(--mark-royal)' : 'var(--graph-line)'"
          :stroke-dasharray="edge.state === 'connected' ? undefined : '4 5'"
        />
      </g>

      <g
        v-for="spot in spots"
        :key="spot.node.node_id"
        class="cursor-pointer focus:outline-none"
        role="link"
        tabindex="0"
        :data-node="spot.node.node_id"
        :aria-label="`Open ${nodeName(spot.node)}`"
        @click="select(spot.node.node_id)"
        @keydown.enter="select(spot.node.node_id)"
        @mouseenter="hover(spot.node.node_id)"
        @mouseleave="hover(null)"
        @focus="hover(spot.node.node_id)"
        @blur="hover(null)"
      >
        <title>{{ nodeName(spot.node) }}</title>
        <circle :cx="spot.x" :cy="spot.y" :r="spot.r + 10" fill="none" stroke="var(--mark-royal)" stroke-width="2" :opacity="lit(spot.node.node_id) ? 0.6 : 0" />
        <circle v-if="spot.isHub" :cx="spot.x" :cy="spot.y" :r="spot.r + 6" fill="hsl(var(--background))" stroke="hsl(var(--border))" stroke-width="1" />
        <circle :cx="spot.x" :cy="spot.y" :r="spot.r" fill="hsl(var(--card))" :stroke="spot.isHub ? 'var(--mark-royal)' : isOffline(spot.node) ? 'var(--mark-failed)' : 'var(--mark-idle)'" :stroke-width="spot.isHub ? 2 : 1.5" />
        <path v-if="importing(spot.node)" :d="arc(spot.x, spot.y)" fill="none" stroke="var(--mark-sky)" stroke-width="2.5" stroke-linecap="round" />
        <component :is="roleIcon(spot.node)" :x="spot.x - 9" :y="spot.y - 9" :size="18" :color="nodeOnline(spot.node) ? 'var(--tone-neutral)' : 'hsl(var(--muted-foreground))'" />
        <template v-if="nodeOnline(spot.node) || isOffline(spot.node)">
          <circle :cx="spot.x + spot.r * 0.72" :cy="spot.y + spot.r * 0.72" r="8" fill="hsl(var(--background))" />
          <component :is="isOffline(spot.node) ? CircleX : CircleCheck" :x="spot.x + spot.r * 0.72 - 7" :y="spot.y + spot.r * 0.72 - 7" :size="14" :color="isOffline(spot.node) ? 'hsl(var(--status-failed))' : 'hsl(var(--status-ok))'" />
        </template>
        <text :x="spot.x" :y="spot.y + (spot.named[0] < 0 ? -spot.r : spot.r) + spot.named[0]" text-anchor="middle" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ short(nodeName(spot.node)) }}</text>
        <text :x="spot.x" :y="spot.y + (spot.named[1] < 0 ? -spot.r : spot.r) + spot.named[1]" text-anchor="middle" font-family="Inter, sans-serif" font-size="12.5" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ noteOf(spot.node) }}</text>
      </g>

      <g
        v-if="computerSpot"
        class="cursor-pointer focus:outline-none"
        role="link"
        tabindex="0"
        :data-node="computerSpot.id"
        :opacity="computerSpot.connected ? 1 : 0.5"
        :aria-label="`Open ${computerSpot.name}`"
        @click="select(computerSpot.id)"
        @keydown.enter="select(computerSpot.id)"
        @mouseenter="hover(computerSpot.id)"
        @mouseleave="hover(null)"
        @focus="hover(computerSpot.id)"
        @blur="hover(null)"
      >
        <title>{{ computerSpot.name }}</title>
        <circle :cx="box.cx" :cy="box.deviceY" :r="DEVICE_RING + 10" fill="none" stroke="var(--mark-royal)" stroke-width="2" :opacity="lit(computerSpot.id) ? 0.6 : 0" />
        <circle :cx="box.cx" :cy="box.deviceY" :r="DEVICE_RING" fill="hsl(var(--card))" stroke="hsl(var(--muted-foreground))" stroke-width="1.5" />
        <Laptop :x="box.cx - 9" :y="box.deviceY - 9" :size="18" color="hsl(var(--muted-foreground))" />
        <text :x="box.cx" :y="box.deviceY + DEVICE_RING + 18" text-anchor="middle" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ computerSpot.label }}</text>
        <text :x="box.cx" :y="box.deviceY + DEVICE_RING + 33" text-anchor="middle" font-family="Inter, sans-serif" font-size="12.5" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ computerSpot.type }}</text>
      </g>
    </svg>
  </div>
</template>
