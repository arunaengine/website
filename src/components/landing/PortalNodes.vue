<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CircleCheck, CircleDashed, Cloud, FileJson2, FlaskConical, Fish, Globe, LoaderCircle, Microscope, Network, Tag, TestTubes, Workflow } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import ShareBar, { type Share } from '@/components/ui/ShareBar.vue'
import { createTimers, phoneScreen, reducedMotion } from '@/lib/landing/timers'

const props = defineProps<{ play: number }>()

const NODES = [
  { id: 'imaging', org: 'Imaging facility, Heidelberg', icon: Microscope, x: 120, y: 70 },
  { id: 'fish-lab', org: 'Fish facility, Boston', icon: Fish, x: 300, y: 48 },
  { id: 'sequencing', org: 'Sequencing core, Tokyo, behind a firewall', icon: TestTubes, x: 470, y: 78 },
  { id: 'genomics', org: 'Genomics group, San Diego', icon: FlaskConical, x: 200, y: 168 },
  { id: 'archive', org: 'Cloud archive, Mumbai', icon: Cloud, x: 400, y: 172 },
  { id: 'NFDI realm', org: 'Another realm, connected', icon: Globe, x: 572, y: 168, realm: true },
]
const LINKS: [number, number, boolean?][] = [[0, 1], [1, 2], [0, 3], [3, 4], [4, 2], [1, 3], [1, 4], [2, 5, true]]
// The links of the fish facility, which goes offline in this view.
const PILOT = [0, 1, 5, 6]
const EDITS = [
  { icon: FileJson2, text: 'Fish sheet: 6 crosses added' },
  { icon: Tag, text: 'Fish ZH-12-07: status changed from breeding to retired' },
  { icon: Workflow, text: 'Run record of the genotyping check' },
]

type Status = { pill: 'off' | 'busy' | 'done'; text: string } | null
const PILL_ICONS = { off: CircleDashed, busy: LoaderCircle, done: CircleCheck }

const phone = ref(false)
const beside = ref(false)
const offline = ref(false)
const highlight = ref(false)
const editsShown = ref(false)
const merged = ref(false)
// The edits shown so far, one more per step.
const kept = ref(EDITS.length)
const status = ref<Status>(null)
const timers = createTimers()
let generation = 0
let touched = false
let run = 0

// Phones and the map beside the list spread the rows so the map is taller; phones also draw the nodes
// larger and give edge labels more room.
const spread = computed(() => (phone.value ? 1.6 : beside.value ? 2 : 1))
const points = computed(() => NODES.map((node) => ({ ...node, y: Math.round(48 + (node.y - 48) * spread.value) })))
const viewBox = computed(() => (phone.value ? '14 -34 672 386' : beside.value ? '70 -16 560 368' : '70 -6 560 224'))
const pin = computed(() => (phone.value ? { r: 28, icon: 26, mark: 18 } : { r: 17, icon: 16, mark: 11 }))

// One part per node of this realm, gray while the node is away.
const shares = computed<Share[]>(() =>
  NODES.filter((node) => !node.realm).map((node, index) => ({ label: node.id, value: 1, tone: index === 1 && offline.value ? 'muted' : 'ok' })))

// Top-row labels sit above their node and bottom-row labels below, so no line runs through them.
function labelY(y: number): number {
  return y < 48 + 60 * spread.value ? y - pin.value.r - 8 : y + pin.value.r + (phone.value ? 30 : 18)
}

// The fish facility goes offline, keeps its edits and merges them on return.
async function setOffline(off: boolean) {
  const mine = ++generation
  offline.value = off
  highlight.value = true
  if (off) {
    editsShown.value = true
    merged.value = false
    kept.value = 0
    status.value = { pill: 'off', text: 'Offline' }
    for (let n = 1; n <= EDITS.length; n++) {
      await timers.wait(reducedMotion() ? 0 : 700)
      if (mine !== generation) return
      kept.value = n
      status.value = { pill: 'off', text: `Offline, ${n} edit${n > 1 ? 's' : ''} kept` }
    }
    return
  }
  status.value = { pill: 'busy', text: 'Merging 3 edits' }
  await timers.wait(reducedMotion() ? 0 : 1200)
  if (mine !== generation) return
  status.value = { pill: 'done', text: 'Edits merged' }
  merged.value = true
  await timers.wait(2400)
  if (mine === generation) highlight.value = false
}

function toggle() {
  touched = true
  void setOffline(!offline.value)
}

async function play() {
  const mine = ++run
  generation++
  offline.value = false
  editsShown.value = false
  status.value = null
  highlight.value = false
  await timers.wait(700)
  if (mine !== run || touched) return
  await setOffline(true)
  await timers.wait(1400)
  if (mine === run && !touched) void setOffline(false)
}

onMounted(() => {
  phone.value = phoneScreen()
  beside.value = window.matchMedia('(min-width: 1101px)').matches
  if (!reducedMotion()) return
  editsShown.value = true
  merged.value = true
  status.value = { pill: 'done', text: 'Edits merged' }
})

watch(
  () => props.play,
  () => {
    if (!reducedMotion()) void play()
  },
)

onBeforeUnmount(() => {
  run++
  generation++
  timers.clear()
})
</script>

<template>
  <figure aria-live="polite" class="card status">
    <div class="card-h">
      <IconTile :icon="Network" size="xs" /><h4>Node map</h4>
      <button :aria-checked="!offline" class="tb switch" role="switch" type="button" @click="toggle">
        <span class="knob"></span>{{ offline ? 'Fish facility offline' : 'Fish facility online' }}
      </button>
      <small>Updated 14:32</small>
    </div>
    <div class="map-ground graph-ground">
      <svg aria-label="Five connected nodes and one connected realm" class="map" role="img" :viewBox="viewBox">
        <line
          v-for="([a, b, far], index) in LINKS"
          :key="index"
          class="ln-l"
          :class="{ far, down: offline && PILOT.includes(index) }"
          :x1="points[a]!.x"
          :x2="points[b]!.x"
          :y1="points[a]!.y"
          :y2="points[b]!.y"
        />
        <g v-for="(node, index) in points" :key="node.id" class="nd" :class="{ realm: node.realm, sel: index === 1 && highlight, down: index === 1 && offline }">
          <circle class="r" :cx="node.x" :cy="node.y" :r="pin.r" />
          <component :is="node.icon" :size="pin.icon" :x="node.x - pin.icon / 2" :y="node.y - pin.icon / 2" />
          <template v-if="!node.realm && !(index === 1 && offline)">
            <circle class="b" :cx="node.x + pin.r * 0.75" :cy="node.y + pin.r * 0.75" :r="pin.mark * 0.62" />
            <CircleCheck class="ok" :size="pin.mark" :x="node.x + pin.r * 0.75 - pin.mark / 2" :y="node.y + pin.r * 0.75 - pin.mark / 2" />
          </template>
          <text :x="node.x" :y="labelY(node.y)">{{ node.id }}</text>
        </g>
      </svg>
    </div>
    <div class="status-b">
      <div class="online">
        <p><b class="type-number">{{ offline ? 4 : 5 }}/5</b> nodes online</p>
        <ShareBar :parts="shares" />
      </div>
      <ul class="nodes">
        <li v-for="(node, index) in NODES" :key="node.id" :class="{ 'hl bg-chosen': index === 1 && highlight }">
          <IconTile :icon="node.icon" size="sm" />
          <span class="nm"><b>{{ node.id }}</b><small>{{ node.org }}</small></span>
          <span v-if="index === 1 && status" class="pill" :class="status.pill"><component :is="PILL_ICONS[status.pill]" />{{ status.text }}</span>
          <span v-else class="pill" :class="{ done: !node.realm }"><CircleCheck />{{ node.realm ? 'Connected' : 'Online' }}</span>
        </li>
      </ul>
      <div class="edits surface-guide border" :hidden="!editsShown">
        <b>{{ merged ? '3 edits merged into the realm' : 'Edits made offline on fish-lab' }}</b>
        <span v-for="(edit, index) in EDITS" v-show="index < kept" :key="edit.text"><component :is="edit.icon" />{{ edit.text }}</span>
      </div>
    </div>
  </figure>
</template>
