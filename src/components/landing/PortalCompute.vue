<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { Activity, ChevronDown, CircleCheck, Clock, Container, FileImage, FileInput, FileSpreadsheet, LoaderCircle, ScrollText, Server, Timer, Waypoints, Workflow } from '@lucide/vue'
import FactTile from '@/components/ui/FactTile.vue'
import IconTile from '@/components/ui/IconTile.vue'
import ProvenanceLane, { type LaneStep } from './ProvenanceLane.vue'
import { createTimers, reducedMotion } from '@/lib/landing/timers'

const props = defineProps<{ play: number }>()

const STAGES = ['Queued', 'Initializing', 'Running', 'Completed']
const LANE: LaneStep[] = [
  { icon: FileImage, name: 'Images', note: '2,304 stacks' },
  { icon: Workflow, name: 'Cellpose', note: 'On imaging', run: true },
  { icon: FileSpreadsheet, name: 'Cell table', note: '3.1 million cells' },
]
const LOG = [
  ['14:02:11', 'Pulled cellpose 3.1.1'],
  ['14:02:40', 'Mounted heidelberg-imaging/ZH-12_timelapse/, local, 6.2 TiB'],
  ['14:03:02', 'Started segmentation of 2,304 stacks'],
  ['16:41:27', 'Wrote heidelberg-imaging/ZH-12_cells.parquet, 3.1 million cells'],
  ['16:41:29', 'Recorded provenance in ZH-12'],
]

const stage = ref(3)
const progress = ref(1)
const timers = createTimers()
let run = 0

function set(next: number, share: number) {
  stage.value = next
  progress.value = share
}

// The part of a stage's bar that is filled; only the running stage fills step by step.
function filled(index: number): number {
  if (index !== 2) return index < stage.value || stage.value === 3 ? 1 : 0
  return Math.max(0, Math.min(1, (progress.value - 1 / 3) * 1.5))
}

// A run moves from queued to completed.
async function play() {
  const mine = ++run
  const live = () => mine === run
  set(0, 0)
  await timers.wait(800)
  if (!live()) return
  set(1, 1 / 3)
  await timers.wait(800)
  if (!live()) return
  for (let k = 0; k <= 20; k++) {
    set(2, 1 / 3 + k / 30)
    await timers.wait(100)
    if (!live()) return
  }
  set(3, 1)
}

watch(
  () => props.play,
  () => {
    if (!reducedMotion()) void play()
  },
)

onBeforeUnmount(() => {
  run++
  timers.clear()
})
</script>

<template>
  <div class="run">
    <figure class="card">
      <div class="phead">
        <IconTile :icon="Workflow" size="xl" />
        <div class="rh"><h3 class="ptitle">Cellpose segmentation of the ZH-12 time-lapse</h3><p>Runs on imaging, where the data is</p></div>
        <span class="pill" :class="stage === 3 ? 'done' : stage ? 'busy' : ''"><component :is="stage === 3 ? CircleCheck : stage ? LoaderCircle : Clock" />{{ STAGES[stage] }}</span>
      </div>
      <div class="run-b">
        <div>
          <div class="sec-h"><IconTile :icon="Activity" size="xs" /><h4>Progress</h4></div>
          <ol class="steps">
            <li v-for="(name, index) in STAGES" :key="name" :class="{ done: index < stage || stage === 3, now: index === stage && stage < 3 }">
              <span class="bar-cut"><i :style="{ width: `${filled(index) * 100}%` }"></i></span>{{ name }}
            </li>
          </ol>
        </div>
        <dl class="facts">
          <FactTile :icon="Container" label="Container">cellpose 3.1.1</FactTile>
          <FactTile :icon="FileInput" label="Input">2,304 image stacks, 6.2&nbsp;TiB</FactTile>
          <FactTile :icon="Server" label="Node">imaging, Heidelberg</FactTile>
          <FactTile :icon="Timer" label="Duration">2&nbsp;h 39&nbsp;min, finished 16:41</FactTile>
        </dl>
        <div class="outblk surface-guide border">
          <IconTile :icon="FileSpreadsheet" />
          <div>
            <small>Output</small><b>Per-cell measurements as Parquet</b><span>heidelberg-imaging/<wbr /><span class="sg">ZH-12_cells.parquet,</span> 3.1 million cells, saved to the dataset</span>
          </div>
        </div>
        <p class="disc">View run details<ChevronDown /></p>
      </div>
    </figure>
    <div class="rn-pair">
      <div>
        <div class="sec-h"><IconTile :icon="Waypoints" size="xs" /><h4>Recorded provenance</h4><small>Saved with the run</small></div>
        <div class="lanes graph-ground"><ProvenanceLane label="Imaging run" :steps="LANE" /></div>
      </div>
      <div>
        <div class="sec-h"><IconTile :icon="ScrollText" size="xs" /><h4>Run log</h4><small>imaging node</small></div>
        <pre class="surface log"><code><span v-for="[time, line] in LOG" :key="time" class="rl"><em>{{ time }}</em><span>{{ line }}</span></span></code></pre>
      </div>
    </div>
  </div>
</template>
