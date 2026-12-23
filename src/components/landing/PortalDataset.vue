<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import {
  AlignLeft,
  Bell,
  Braces,
  CircleCheck,
  Dna,
  Ellipsis,
  FileImage,
  FileJson2,
  FileSpreadsheet,
  Files,
  Fish,
  History,
  LayoutDashboard,
  ListChecks,
  Microscope,
  Pencil,
  Scale,
  Search,
  Star,
  TestTubes,
  Users,
  Waypoints,
  Workflow,
} from '@lucide/vue'
import ObjectIcon from '@/components/data/ObjectIcon.vue'
import FactTile from '@/components/ui/FactTile.vue'
import IconTile from '@/components/ui/IconTile.vue'
import lockup from '@/assets/brand/lockup-horizontal-white.avif'
import ProvenanceLane, { type LaneStep } from './ProvenanceLane.vue'
import { reducedMotion } from '@/lib/landing/timers'

const props = defineProps<{ play: number }>()

const FILES = [
  { folder: true, path: ['heidelberg-imaging/', 'ZH-12_timelapse/'], files: '2,304', place: 'Imaging facility' },
  { folder: false, path: ['boston-fish/', 'ZH-12_fish.tsv'], files: '', place: 'Fish facility' },
  { folder: true, path: ['tokyo-sequencing/', 'ZH-12_P01-P12/'], files: '12', place: 'Sequencing core' },
  { folder: false, path: ['sandiego-variants/', 'ZH-12.vcf.gz'], files: '', place: 'Genomics group' },
  { folder: false, path: ['heidelberg-imaging/', 'ZH-12_cells.parquet'], files: '', place: 'Imaging facility' },
  { folder: false, path: ['ncbi-reference/', 'GRCz11.fa.gz'], files: '', place: 'NCBI' },
]

const IMAGING: LaneStep[] = [
  { icon: FileImage, name: 'Images', note: '2,304 stacks' },
  { icon: Workflow, name: 'Cellpose', note: 'On imaging', run: true },
  { icon: FileSpreadsheet, name: 'Cell table', note: '3.1 million cells' },
]
const SEQUENCING: LaneStep[] = [
  { icon: Dna, name: 'Reads', note: '12 parent fish' },
  { icon: Workflow, name: 'nf-core/sarek', note: 'On genomics', run: true },
  { icon: FileSpreadsheet, name: 'Variants', note: 'ZH-12.vcf.gz' },
]
// Files and provenance steps fade in one after another, 70 ms apart.
const STEP_DELAY = FILES.length * 70

const playing = ref(false)
const figure = ref<HTMLElement | null>(null)

watch(
  () => props.play,
  async () => {
    if (reducedMotion()) return
    playing.value = false
    await nextTick()
    void figure.value?.offsetWidth
    playing.value = true
  },
)
</script>

<template>
  <figure ref="figure" aria-label="A dataset page in the Aruna portal" class="win ds13" :class="{ play: playing }">
    <div class="abar">
      <img alt="" class="mark" :src="lockup" />
      <span class="ab-g"><i>ZH</i><b>Zebrafish heart network</b></span>
      <span class="field"><Search />Search datasets, files and runs<kbd>Ctrl K</kbd></span>
      <span class="ab-u"><i>JF</i><b>Jonas Freund</b></span>
    </div>
    <div class="phead">
      <IconTile :icon="FileJson2" size="xl" />
      <div class="rh"><h3 class="ptitle">Heart development in zebrafish line <span class="nw">ZH-12</span></h3><p>Persistent ID <code class="link">w3id.org/aruna/01M60WMF2Q</code></p></div>
      <span class="acts"><span class="tb px-2!"><Star /></span><span class="tb"><Bell />Watch</span><span class="tb"><Pencil />Edit</span><span class="tb px-2!"><Ellipsis /></span></span>
    </div>
    <div class="page">
      <div class="vtabs"><span class="on"><LayoutDashboard />Overview</span><span><Waypoints />Provenance</span><span><History />History</span><span><Braces />JSON-LD</span></div>
      <div class="dsg">
        <div>
          <div class="sec-h"><IconTile :icon="AlignLeft" size="xs" /><h4>About</h4></div>
          <div class="surface about">
            <p class="desc">Light-sheet time-lapse of heart development in 48 embryos from 24 to 72 hours after fertilization, with whole-genome sequencing of the 12 parent fish.</p>
            <dl class="facts">
              <FactTile :icon="Fish" label="Organism"><i>Danio rerio</i></FactTile>
              <FactTile :icon="Dna" label="Line"><i>Tg(myl7:GFP)</i></FactTile>
              <FactTile :icon="ListChecks" label="Profile">Model organism study<span class="valid"><CircleCheck />Valid</span></FactTile>
              <FactTile :icon="Microscope" label="Microscope">Zeiss Lightsheet 7</FactTile>
              <FactTile :icon="TestTubes" label="Sequencer">Illumina NovaSeq X</FactTile>
              <FactTile :icon="Scale" label="License">CC BY 4.0</FactTile>
              <FactTile :icon="Users" label="People" class="wide"><span class="names mt-1"><span class="chip-q">Jonas Freund</span><span class="chip-q">Mei Lin Tan</span><span class="chip-q">Daniel Okafor</span></span></FactTile>
            </dl>
          </div>
        </div>
        <div>
          <div class="sec-h"><IconTile :icon="Files" size="xs" /><h4>Files</h4><small>2,304 stacks and 15 files from 5 places</small></div>
          <div class="surface">
            <div class="fl-h"><span>Name</span><span class="n">Files</span><span>Place</span></div>
            <ul class="fl">
              <li v-for="(file, index) in FILES" :key="file.path.join('')" :style="{ animationDelay: `${index * 70}ms` }">
                <ObjectIcon :name="file.path[1]!" :folder="file.folder" class="size-[18px]" />
                <span><span class="dir sg">{{ file.path[0] }}</span><wbr /><b class="sg">{{ file.path[1] }}</b></span>
                <span class="n">{{ file.files }}</span><span class="loc">{{ file.place }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div class="dsp">
        <div class="sec-h"><IconTile :icon="Waypoints" size="xs" /><h4>Provenance</h4><small>2 runs</small></div>
        <div class="lanes graph-ground">
          <ProvenanceLane :delay="STEP_DELAY" label="Imaging run" :steps="IMAGING" />
          <ProvenanceLane :delay="STEP_DELAY + 3 * 70" label="Sequencing run" :steps="SEQUENCING" />
        </div>
      </div>
    </div>
  </figure>
</template>
