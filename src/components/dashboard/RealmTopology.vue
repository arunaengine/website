<script setup lang="ts">
// The realm topology: the node serving this portal in the middle, the other nodes around it and, in the
// desktop, this computer below. Its own connections bend and meet at it, never a guessed mesh. A line
// is gray, blue for the node pointed at, dashed while unconfirmed and red once the node did not answer.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { CircleCheck, CircleX, Laptop, MapPin, Server } from '@lucide/vue'
import type { RealmNodeInfo } from '@/lib/api'
import { mapOrder, nodeName, nodeOnline } from '@/components/nodes/node-display'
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

const RING = 28
const IMPORT_RING = RING + 6
const LABEL_MAX = 22
const PAD = 14
// How far the mark of the state stands from the center of its node, down and to the right.
const MARK = RING * 0.72
// Where the name and the note stand, counted from the edge of the ring.
const BELOW = [20, 36] as const

// Drawn in the pane's own pixels, so rings and labels keep their size at every width. The other
// nodes stand above the hub in a flat triangle, lifted more on a narrow pane so labels stay apart.
const root = ref<HTMLElement | null>(null)
const size = useElementSize(root)
const box = computed(() => {
  const w = size.width.value || 520
  const h = size.height.value || 330
  const narrow = w < 470
  const others = placeable.value.length
  const spreadX = narrow ? Math.max(80, (w - 32) / 2 - 64) : Math.min(others > 4 ? 480 : 320, Math.max(144, (w - 32) / 2 - 66))
  // Three and more others stand on an arch, two beside each other.
  const arch = others > 2 ? 56 : 0
  const top = PAD + (placeLabel.value ? 20 : 0)
  const above = noted.value ? 42 : 26
  const below = (hub.value && noteOf(hub.value) ? 42 : 26) + (props.computer ? 28 + 2 * RING + 42 : 0)
  const room = h - top - PAD - above - arch - 2 * RING - below
  const lift = Math.min(78, Math.max(44, room))
  const hubY = top + Math.max(0, (room - lift) / 2) + above + arch + RING + lift
  return { w, h, cx: w / 2, hubY, lift, arch, spreadX, deviceY: h - PAD - 42 - RING - Math.max(0, (room - lift) / 2) }
})

const hub = computed(() => (props.localPeerId ? props.nodes.find((node) => node.node_id === props.localPeerId) : undefined))
const placeable = computed(() => mapOrder(props.nodes, props.localPeerId).filter((node) => node !== hub.value))
// Whether a node above the hub needs a second line under its name.
const noted = computed(() => placeable.value.some((node) => noteOf(node)))
// The other nodes above the hub from left to right, evenly apart.
const placed = computed(() => placeable.value.map((node, index) => {
  const side = placeable.value.length > 1 ? (2 * index) / (placeable.value.length - 1) - 1 : -1
  const { cx, hubY, lift, arch, spreadX } = box.value
  return { node, x: cx + side * spreadX, y: hubY - lift - Math.sqrt(1 - side * side) * arch }
}))
// The spokes first, the hub last so it sits on top.
const spots = computed(() => [
  // A node above the hub wears its name on top, so no line crosses it.
  ...placed.value.map((spot) => ({ ...spot, isHub: false, named: noteOf(spot.node) ? ([-28, -12] as const) : ([-12, -12] as const) })),
  ...(hub.value ? [{ node: hub.value, x: box.value.cx, y: box.value.hubY, isHub: true, named: BELOW }] : []),
])
interface Spot { x: number; y: number }
// A line leaves its node flat, bends at (cx, cy) and runs straight into the node where lines meet.
function bend(from: Spot, to: Spot, x: number, y: number): string {
  // A node straight above or below needs no bend.
  const straight = [from, to].some((spot) => Math.hypot(x - spot.x, y - spot.y) < 1)
  const [cx, cy] = straight ? [(from.x + to.x) / 2, (from.y + to.y) / 2] : [x, y]
  const edge = (spot: Spot) => {
    const length = Math.hypot(cx - spot.x, cy - spot.y) || 1
    return `${spot.x + ((cx - spot.x) / length) * (RING + 3)} ${spot.y + ((cy - spot.y) / length) * (RING + 3)}`
  }
  return `M ${edge(from)} Q ${cx} ${cy} ${edge(to)}`
}
const isOffline = (node: RealmNodeInfo) => Boolean(props.offline?.includes(node.node_id)) && !nodeOnline(node)
const edges = computed(() => {
  const { cx, hubY } = box.value
  const end = { x: cx, y: hubY }
  return hub.value
    ? placed.value.map((spot) => ({
        id: spot.node.node_id,
        state: isOffline(spot.node) ? ('broken' as const) : spot.node.connection_status === 'connected' ? ('connected' as const) : ('open' as const),
        path: bend(spot, end, cx + (spot.x - cx) * 0.34, spot.y),
      }))
    : []
})

const computerSpot = computed(() => {
  const own = props.computer
  if (!own) return null
  const peers = new Set(own.peers)
  const { cx, hubY, deviceY } = box.value
  const targets = [...(hub.value ? [{ node: hub.value, x: cx, y: hubY }] : []), ...placed.value]
  const lines = targets
    .filter((target) => peers.has(target.node.node_id))
    .map((target) => ({ id: target.node.node_id, path: bend({ x: cx, y: deviceY }, target, target.x, deviceY) }))
  const named = own.name !== THIS_COMPUTER
  const type = ['Device', named ? 'this computer' : '', lines.length ? '' : 'not connected'].filter(Boolean).join(', ')
  return { ...own, label: short(own.name), type, lines, connected: lines.length > 0 }
})

function short(name: string): string {
  const chars = Array.from(name)
  return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join('')}…` : name
}
const importing = (node: RealmNodeInfo) => (node.info?.utilization?.imports_running ?? 0) > 0
// The line at a name says only what is unusual; the icon and the card of the node name its role.
const noteOf = (node: RealmNodeInfo) => spaced([importing(node) && 'Importing', isOffline(node) ? 'Offline' : !nodeOnline(node) && 'Not confirmed'])
// A three-quarter arc around the ring while the node imports.
function arc(x: number, y: number): string {
  const point = (deg: number) => [x + IMPORT_RING * Math.cos(((deg - 90) * Math.PI) / 180), y + IMPORT_RING * Math.sin(((deg - 90) * Math.PI) / 180)]
  const [[sx, sy], [ex, ey]] = [point(0), point(270)]
  return `M ${sx} ${sy} A ${IMPORT_RING} ${IMPORT_RING} 0 1 1 ${ex} ${ey}`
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
        <circle :cx="spot.x" :cy="spot.y" :r="RING + 8" fill="none" stroke="var(--mark-royal)" stroke-width="2" :opacity="lit(spot.node.node_id) ? 0.6 : 0" />
        <circle :cx="spot.x" :cy="spot.y" :r="RING" fill="hsl(var(--card))" :stroke="spot.isHub ? 'var(--mark-royal)' : isOffline(spot.node) ? 'var(--mark-failed)' : 'var(--mark-idle)'" :stroke-width="spot.isHub ? 2 : 1.5" />
        <path v-if="importing(spot.node)" :d="arc(spot.x, spot.y)" fill="none" stroke="var(--mark-sky)" stroke-width="2.5" stroke-linecap="round" />
        <component :is="spot.node.kind === 'user' ? Laptop : Server" :x="spot.x - 12" :y="spot.y - 12" :size="24" :color="nodeOnline(spot.node) ? 'var(--tone-neutral)' : 'hsl(var(--muted-foreground))'" />
        <template v-if="nodeOnline(spot.node) || isOffline(spot.node)">
          <circle :cx="spot.x + MARK" :cy="spot.y + MARK" r="9" fill="hsl(var(--background))" />
          <component :is="isOffline(spot.node) ? CircleX : CircleCheck" :x="spot.x + MARK - 8" :y="spot.y + MARK - 8" :size="16" :color="isOffline(spot.node) ? 'hsl(var(--status-failed))' : 'hsl(var(--status-ok))'" />
        </template>
        <text :x="spot.x" :y="spot.y + (spot.isHub ? RING : -RING) + spot.named[0]" text-anchor="middle" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ short(nodeName(spot.node)) }}</text>
        <text v-if="noteOf(spot.node)" :x="spot.x" :y="spot.y + (spot.isHub ? RING : -RING) + spot.named[1]" text-anchor="middle" font-family="Inter, sans-serif" font-size="12.5" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ noteOf(spot.node) }}</text>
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
        <circle :cx="box.cx" :cy="box.deviceY" :r="RING + 8" fill="none" stroke="var(--mark-royal)" stroke-width="2" :opacity="lit(computerSpot.id) ? 0.6 : 0" />
        <circle :cx="box.cx" :cy="box.deviceY" :r="RING" fill="hsl(var(--card))" stroke="hsl(var(--muted-foreground))" stroke-width="1.5" />
        <Laptop :x="box.cx - 12" :y="box.deviceY - 12" :size="24" color="hsl(var(--muted-foreground))" />
        <text :x="box.cx" :y="box.deviceY + RING + BELOW[0]" text-anchor="middle" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ computerSpot.label }}</text>
        <text :x="box.cx" :y="box.deviceY + RING + BELOW[1]" text-anchor="middle" font-family="Inter, sans-serif" font-size="12.5" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{{ computerSpot.type }}</text>
      </g>
    </svg>
  </div>
</template>
