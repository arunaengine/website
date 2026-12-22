<script setup lang="ts">
// The builder's four parts. By hand one part shows at a time with Back and Next below it. With
// the assistant every part is a row: its choices in one line, and Change opens it by hand.
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import KindSelectStep, { type KindOption } from '@/components/onboarding/KindSelectStep.vue'
import { FIRST_KIND, PARTS, accessWords, partHead } from '@/lib/applets/steps'
import { GRAPH_GROUND } from '@/lib/graphGround'
import type { AppletAccess } from '@/lib/api/applets'
import type { SpecKind } from '@/lib/applets/spec'
import { AppWindow, ArrowLeft, ArrowRight, ChartColumn, FileUp, Globe, Lock, Pencil, Save, Table2, Users } from '@lucide/vue'
import AppletSketch from './AppletSketch.vue'
import DataFields from './DataFields.vue'
import LookFields from './LookFields.vue'
import NameFields from './NameFields.vue'
import WebFields from './WebFields.vue'
import { useBuilderPage } from './page'

const props = defineProps<{ taken?: boolean; locked?: boolean; savable?: boolean; saving?: boolean }>()
const emit = defineEmits<{ save: [] }>()
const { builder, done, words, groupName, change } = useBuilderPage()
const draft = builder.draft
const rows = computed(() => draft.way === 'guided' || Boolean(props.locked))
const part = computed(() => PARTS[draft.open] ?? PARTS[0]!)
const head = (index: number) => partHead(index, draft.spec.kind)
const last = computed(() => draft.open === PARTS.length - 1)
const access = computed<Array<KindOption & { value: AppletAccess }>>(() => {
  const words = accessWords(groupName.value)
  return [
    { value: 'private', title: 'Private', description: words.private, icon: Lock },
    { value: 'group_members', title: 'Group', description: words.group_members, icon: Users },
    { value: 'public', title: 'Public', description: words.public, icon: Globe },
  ]
})

const KINDS: Array<KindOption & { value: SpecKind }> = [
  { value: 'app', title: 'Web app', description: 'Your own pages and code', icon: AppWindow },
  { value: 'chart', title: 'Chart', description: 'CSV or TSV file', icon: ChartColumn },
  { value: 'table', title: 'Table', description: 'Search and filter a file', icon: Table2 },
  { value: 'form', title: 'Upload form', description: 'Files into a bucket', icon: FileUp },
]
const problem = ref<string | null>(null)
async function setKind(kind: string) {
  problem.value = await change('data', { kind: kind as SpecKind })
}
/** The draft takes the kind offered as chosen only when the person goes on with it. */
async function goOn() {
  if (draft.open === 0 && !draft.spec.kind) await setKind(FIRST_KIND)
  if (!problem.value) open(draft.open + 1)
}

function open(index: number) {
  draft.way = 'hand'
  draft.open = index
  draft.reach = Math.max(draft.reach, index)
}
</script>

<template>
  <ol v-if="rows" class="divide-y divide-border-subtle px-5" data-builder-parts>
    <li v-for="(entry, index) in PARTS" :key="entry.key" class="flex min-h-[72px] items-center gap-3 py-3.5" :data-builder-part="entry.key">
      <div class="min-w-0 flex-1">
        <h3 class="text-sm font-medium" :class="done(index) ? 'text-foreground' : 'text-muted-foreground'">{{ head(index) }}</h3>
        <p v-if="done(index)" class="mt-0.5 text-[13px] leading-[18px] text-muted-foreground" data-builder-line>{{ words(index) }}</p>
      </div>
      <Button v-if="done(index) && !locked" variant="outline" size="sm" :aria-label="`Change ${head(index).toLowerCase()}`" @click="open(index)"><Pencil class="size-3.5" /> Change</Button>
    </li>
  </ol>

  <div v-else class="flex h-full flex-col" data-builder-parts>
    <section class="flex-1 p-5" :aria-label="head(draft.open)" :data-builder-part="part.key">
      <template v-if="draft.open === 0">
        <KindSelectStep :options="KINDS" :model-value="draft.spec.kind ?? FIRST_KIND" aria-label="Type of applet" data-builder-kind @update:model-value="setKind" />
        <Notice v-if="problem" tone="error" role="alert" class="mt-3">{{ problem }}</Notice>
        <!-- On a phone the sample stands right below the choice, before Next. -->
        <div v-if="!done(1)" class="mt-3 rounded-xl border border-border-subtle p-4 lg:hidden" :class="GRAPH_GROUND"><p class="mb-3 text-xs font-medium text-muted-foreground">Preview</p><AppletSketch class="rounded-xl border border-border bg-card" :kind="draft.spec.kind ?? FIRST_KIND" small /></div>
      </template>
      <WebFields v-else-if="draft.open === 1 && draft.spec.kind === 'app'" />
      <div v-else-if="draft.open === 1" class="space-y-6">
        <DataFields />
        <LookFields />
      </div>
      <div v-else-if="draft.open === 2" class="space-y-4">
        <KindSelectStep :options="access" :model-value="draft.spec.access" aria-label="Access" data-builder-access @update:model-value="(value) => change('access', { access: value as AppletAccess })" />
        <p class="text-[13px] leading-[18px] text-muted-foreground">Takes effect with the first approval. Until then only you and approvers can open it.</p>
      </div>
      <NameFields v-else :taken="props.taken" />
    </section>
    <div class="flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-4">
      <Button v-if="draft.open > 0" variant="outline" data-builder-back @click="open(draft.open - 1)"><ArrowLeft class="size-4" /> Back</Button>
      <Button v-if="!last" class="ml-auto" :disabled="draft.open > 0 && !done(draft.open)" data-builder-continue @click="goOn">Next: {{ head(draft.open + 1) }} <ArrowRight class="size-4" /></Button>
      <Button v-else-if="savable" class="ml-auto" :disabled="saving" data-builder-save @click="emit('save')"><Save class="size-4" /> Save</Button>
    </div>
  </div>
</template>
