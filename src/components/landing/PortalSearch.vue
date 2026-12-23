<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, Copy, Dna, FileJson2, KeyRound, Link, Lock, Search, Share2, Workflow } from '@lucide/vue'
import IconTile from '@/components/ui/IconTile.vue'
import { createTimers, reducedMotion } from '@/lib/landing/timers'

const props = defineProps<{ play: number }>()

type Role = 'member' | 'guest'
const ITEMS = [
  { kind: FileJson2, name: 'Heart development in zebrafish line ZH-12', meta: 'Dataset of Zebrafish heart network on imaging', open: false, shared: true },
  { kind: Workflow, name: 'Cellpose segmentation of zebrafish line ZH-12', meta: 'Run of cellpose 3.1.1 on imaging', open: false },
  { kind: Dna, name: 'ZH-12_P01.cram', meta: 'File in tokyo-sequencing/ZH-12_P01-P12', open: false },
  { kind: FileJson2, name: 'Zebrafish fin regeneration, light-sheet atlas', meta: 'Dataset on imaging, CC BY 4.0', open: true },
  { kind: FileJson2, name: 'Zebrafish reference panel 2026, 96 genomes', meta: 'Dataset on genomics, CC BY 4.0', open: true },
  { kind: FileJson2, name: 'Line ZH-14 crosses and genotypes', meta: 'Dataset of Zebrafish heart network on fish-lab', open: false },
  { kind: FileJson2, name: 'Zebrafish larval brain activity imaging', meta: 'Dataset on imaging, CC BY 4.0', open: true },
]
const ROLES: { role: Role; label: string }[] = [
  { role: 'member', label: 'As a member' },
  { role: 'guest', label: 'As a guest' },
]

const query = ref('')
const role = ref<Role>('member')
const sparql = ref(false)
// Phones show three hits until the visitor asks for all.
const all = ref(false)
const input = ref<HTMLInputElement | null>(null)
const roleButtons: (HTMLButtonElement | null)[] = []
const timers = createTimers()
let run = 0

// Search filters by text and by who is searching; guests see public datasets only.
const hits = computed(() => {
  const text = query.value.trim().toLowerCase()
  return ITEMS.filter(
    (item) => (role.value === 'member' || item.open) && (!text || `${item.name} ${item.meta}`.toLowerCase().includes(text)),
  ).map((item) => {
    const at = text ? item.name.toLowerCase().indexOf(text) : -1
    const parts = at < 0 ? [item.name, '', ''] : [item.name.slice(0, at), item.name.slice(at, at + text.length), item.name.slice(at + text.length)]
    return { ...item, parts }
  })
})

function step(event: KeyboardEvent) {
  const forward = event.key === 'ArrowRight'
  if (!forward && event.key !== 'ArrowLeft') return
  const index = ROLES.findIndex((item) => item.role === role.value)
  const next = (index + (forward ? 1 : ROLES.length - 1)) % ROLES.length
  role.value = ROLES[next]!.role
  roleButtons[next]?.focus()
}

// The query types itself, unless the visitor is already typing.
async function play() {
  const mine = ++run
  query.value = ''
  await timers.wait(400)
  for (const letter of 'zebrafish') {
    if (mine !== run || document.activeElement === input.value) return
    query.value += letter
    await timers.wait(120)
  }
}

onMounted(() => {
  if (reducedMotion()) query.value = 'zebrafish'
})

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
  <div class="fs">
    <div class="fs-a">
      <h3>Search the realm</h3>
      <p>One search covers the connected nodes and shows only what your permissions allow. SPARQL answers deeper questions.</p>
      <figure class="card search">
        <div class="sec-h"><IconTile :icon="Search" size="xs" /><h4>Connected nodes</h4><small>5 nodes, 1 realm</small></div>
        <label class="field">
          <Search />
          <input ref="input" v-model="query" aria-label="Search the realm" autocomplete="off" placeholder="Search the realm" type="search" /><kbd>Ctrl K</kbd>
        </label>
        <div class="find-row">
          <div class="vtabs">
            <button :class="{ on: !sparql }" type="button" @click="sparql = false">Results <small>{{ hits.length }}</small></button>
            <button :class="{ on: sparql }" type="button" @click="sparql = true">SPARQL</button>
          </div>
          <div aria-label="Search as" class="seg" role="radiogroup" @keydown="step">
            <button
              v-for="(item, index) in ROLES"
              :key="item.role"
              :ref="(el) => (roleButtons[index] = el as HTMLButtonElement | null)"
              :aria-checked="role === item.role"
              role="radio"
              type="button"
              @click="role = item.role"
            >{{ item.label }}</button>
          </div>
        </div>
        <ul class="res" :class="{ all }" :hidden="sparql">
          <template v-if="hits.length">
            <li v-for="hit in hits" :key="hit.name" :class="{ 'on surface-chosen': hit.shared }">
              <IconTile :icon="hit.kind" size="sm" />
              <span class="nm"><b>{{ hit.parts[0] }}<mark v-if="hit.parts[1]">{{ hit.parts[1] }}</mark>{{ hit.parts[2] }}</b><small>{{ hit.meta }}</small></span>
              <span v-if="hit.shared" class="chip-q">Sharing</span>
              <small v-else>{{ hit.open ? 'Public' : 'Your groups' }}</small>
            </li>
            <li v-if="hits.length > 3" class="rest"><button class="link" type="button" @click="all = true">View all {{ hits.length }}</button></li>
          </template>
          <li v-else class="none">No results</li>
        </ul>
        <pre class="sparql" :hidden="!sparql"><code><b>SELECT</b> ?run ?tool <b>WHERE</b> {
  ?run a schema:CreateAction ;
       schema:instrument ?tool ;
       schema:object ?input .
  ?input schema:name <s>"ZH-12_P01.cram"</s> .
}</code></pre>
      </figure>
    </div>
    <div class="fs-b">
      <h3>Share with a link</h3>
      <p>Links grant read access to chosen folders and never more than your own. Encrypted buckets stay locked.</p>
      <figure class="card share">
        <div class="f-h"><IconTile :icon="Share2" size="xl" /><div><b>Share dataset ZH-12</b><p>Anyone with the link can open it without an account. It works with your access.</p></div></div>
        <div class="share-b">
          <div class="shds">
            <IconTile :icon="FileJson2" size="sm" />
            <span class="nm"><b>Heart development in zebrafish line <span class="nw">ZH-12</span></b><small>Selected in search</small></span>
          </div>
          <label>Access</label>
          <div class="seg"><b>Read only</b><span>Download and upload</span><span>Upload only</span></div>
          <label>Policy</label>
          <div class="field"><span>Only files in <code>heidelberg-imaging/</code></span></div>
          <label>Link</label>
          <div class="lnk">
            <div class="field"><Link /><code><span class="a">v3.aruna-engine.org/s/</span><span class="b">ZH-12-q7Kx2</span></code></div>
            <span class="tb main"><Copy />Copy link</span>
          </div>
          <p class="disc">Link settings: expiry and password<ChevronDown /></p>
        </div>
        <div class="keys">
          <IconTile :icon="KeyRound" size="sm" />
          <span class="nm"><b>Not in this share: unpublished-lines</b><small>Encrypted bucket, keys stay with Mei Lin Tan and Jonas Freund</small></span>
          <span class="pill"><Lock />Locked</span>
        </div>
      </figure>
    </div>
  </div>
</template>
