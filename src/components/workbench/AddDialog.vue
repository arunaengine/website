<script setup lang="ts">
// "Add to Desk", the one way to add a window: ready-made windows, elements and tools, with a search.
// A window goes to the first free place from the top; a tool shows once per layout. An element that
// shows data asks for its source and what to show in a second step, beside a preview.
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { Check, LayoutDashboard, Package, Plus } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import { assistantAvailable } from '@/composables/assistantState'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { ELEMENTS, readText, type ElementSettings as Settings } from './element'
import ElementSettings from './ElementSettings.vue'
import PreviewFrame from './elements/PreviewFrame.vue'
import { KINDS } from './kinds'
import { useDeskLayouts } from './layouts'
import { useMyFiles } from './myfiles'
import { addLabel, READY_ENTRIES, type ReadyEntry, type Sketch } from './ready'
import { placeOf } from './sources'
import type { WindowKind } from './types'
import AddStep from './windows/AddStep.vue'
import WindowSketch from './WindowSketch.vue'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; added: [id: string] }>()

const ABOUT: Partial<Record<WindowKind, string>> = {
  number: 'One value from a source you choose: how many, a total, a mean, a smallest or a largest',
  chart: 'Points or bars from the rows',
  table: 'Rows and columns that you choose',
  list: 'Runs, files, notebooks or workflows',
  note: 'Text that you write yourself',
  file: 'One file shown as it is',
  applet: 'A live applet in a labeled frame',
  files: 'Browse, select and add your files',
  start: 'Workflows, tools and notebooks to start',
  create: 'Start a new workflow, applet or notebook',
  assistant: 'The chat with the assistant, which builds elements with you',
}

interface Entry {
  key: string
  name: string
  description: string
  icon: Component
  there: boolean
  /** The name of its Add button where "Add a" does not fit, as for a ready-made window. */
  label?: string
  /** What the small drawing of a ready-made window shows. */
  sketch?: Sketch
  add: () => string | null
}

const desk = useDeskLayouts()
const { shown } = usePortalFeatures()
const query = ref('')
// A phone shows one section at a time; a search looks through all of them.
const part = ref('Ready-made')
const groupId = computed(() => activeGroupId.value || null)
// The element being set up in the second step.
const draft = ref<{ kind: WindowKind; settings: Settings; title: string | null } | null>(null)
// The File view or Applet being chosen in its second step, and what was chosen.
const picking = ref<'file' | 'applet' | null>(null)
const picked = ref<Record<string, unknown> | null>(null)

// The assistant only where it is on and can answer; an applet only where applets are on.
const offered = (kind: WindowKind) => (kind !== 'assistant' || (shown('assistant') && assistantAvailable.value)) && (kind !== 'applet' || shown('applets'))
const onLayout = (kind: WindowKind) => Boolean(desk.current.value?.windows.some((spec) => spec.kind === kind))
// Until files are linked the Files window lists the group's buckets, so it goes by that name here too.
const files = useMyFiles()
const listsBuckets = computed(() => files.ready.value && !files.links.value.length && !files.collections.value.length)
const kindEntry = (kind: WindowKind): Entry => ({
  key: `kind:${kind}`,
  name: kind === 'files' && listsBuckets.value ? 'Buckets' : KINDS[kind].name,
  description: ABOUT[kind] ?? '',
  icon: kind === 'files' && listsBuckets.value ? Package : KINDS[kind].icon,
  there: KINDS[kind].tool && onLayout(kind),
  label: kind === 'start' ? `Add ${KINDS[kind].name}` : undefined,
  add: () => {
    if (kind === 'file' || kind === 'applet') {
      picking.value = kind
      picked.value = null
      return null
    }
    if (!ELEMENTS[kind]) return desk.add(kind)
    draft.value = { kind, settings: KINDS[kind].defaults() as Settings, title: null }
    return null
  },
})
// A ready-made element over a source that is off for the group is not offered.
function readyShown(entry: ReadyEntry): boolean {
  const read = typeof entry.settings.expr === 'string' ? readText(entry.settings.expr) : null
  const place = read?.model ? placeOf(read.model.from) : null
  return place?.type !== 'named' || place.source.feature === null || shown(place.source.feature)
}

const sections = computed(() => {
  const kinds = (Object.keys(KINDS) as WindowKind[]).filter(offered)
  const all: Array<{ title: string; entries: Entry[] }> = [
    {
      title: 'Ready-made',
      entries: READY_ENTRIES.filter((entry) => offered(entry.kind) && readyShown(entry)).map((entry, index): Entry => ({
        key: `ready:${index}`,
        name: entry.name,
        description: entry.description,
        icon: KINDS[entry.kind].icon,
        there: false,
        label: `Add ${entry.name}`,
        sketch: entry.sketch,
        add: () => desk.add(entry.kind, { title: entry.title, settings: structuredClone(entry.settings) }),
      })),
    },
    { title: 'Elements', entries: kinds.filter((kind) => !KINDS[kind].tool).map(kindEntry) },
    { title: 'Tools', entries: kinds.filter((kind) => KINDS[kind].tool).map(kindEntry) },
  ]
  const words = query.value.trim().toLowerCase()
  return all
    .map((section) => ({ ...section, entries: section.entries.filter((entry) => !words || `${entry.name} ${entry.description}`.toLowerCase().includes(words)) }))
    .filter((section) => section.entries.length)
})

// The window just added takes the focus once the dialog has closed: a Note's editor, else the window.
let landed: string | null = null
function focusLanded(event: Event) {
  const id = landed
  landed = null
  if (!id) return
  event.preventDefault()
  void nextTick(() => {
    const frame = document.querySelector<HTMLElement>(`[data-window="${id}"]`)
    ;(frame?.querySelector<HTMLElement>('[data-note-text]') ?? frame)?.focus({ preventScroll: true })
  })
}

function pick(entry: Entry) {
  const id = entry.add()
  if (draft.value || picking.value) return
  landed = id
  emit('update:open', false)
  if (id) emit('added', id)
}

function addDraft() {
  const chosen = draft.value
  if (!chosen) return
  const id = desk.add(chosen.kind, { title: chosen.title, settings: JSON.parse(JSON.stringify(chosen.settings)) })
  landed = id
  close()
  if (id) emit('added', id)
}

function addPicked() {
  const kind = picking.value
  if (!kind || !picked.value) return
  const id = desk.add(kind, { settings: JSON.parse(JSON.stringify(picked.value)) })
  landed = id
  close()
  if (id) emit('added', id)
}

function close() {
  query.value = ''
  draft.value = null
  picking.value = null
  picked.value = null
  emit('update:open', false)
}

watch(() => desk.currentId.value, () => {
  query.value = ''
  draft.value = null
  picking.value = null
})
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => (value ? emit('update:open', true) : close())">
    <DialogContent v-if="draft" class="max-w-6xl" data-add-step="2" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle :icon="KINDS[draft.kind].icon">{{ addLabel(KINDS[draft.kind].name) }}</DialogTitle>
        <DialogDescription class="sr-only">First choose the source, then what to show from it. The sentence under the form says what the {{ KINDS[draft.kind].name }} will show.</DialogDescription>
      </DialogHeader>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <ElementSettings v-model:settings="draft.settings" v-model:title="draft.title" :kind="draft.kind" :group-id="groupId" />
        <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-1.5">
          <span class="text-xs font-medium text-muted-foreground">Preview</span>
          <PreviewFrame :kind="draft.kind" :settings="draft.settings" :title="draft.title" :group-id="groupId" @settings="(patch) => draft && (draft.settings = { ...draft.settings, ...patch })" />
        </div>
      </div>
      <DialogFooter class="sm:justify-between">
        <Button variant="outline" data-back @click="draft = null">Back</Button>
        <div class="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" @click="close">Cancel</Button>
          <Button data-add-go @click="addDraft">Add to Desk</Button>
        </div>
      </DialogFooter>
    </DialogContent>
    <DialogContent v-else-if="picking && groupId" class="max-w-6xl" data-add-step="2" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle :icon="KINDS[picking].icon">{{ addLabel(KINDS[picking].name) }}</DialogTitle>
        <DialogDescription class="sr-only">{{ picking === 'file' ? 'Choose the file the window shows, in a bucket of this group.' : 'Choose a live applet of this group. It runs in a labeled frame on the Desk.' }}</DialogDescription>
      </DialogHeader>
      <AddStep v-model:settings="picked" :kind="picking" :group-id="groupId" />
      <DialogFooter class="sm:justify-between">
        <Button variant="outline" data-back @click="picking = null">Back</Button>
        <div class="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" @click="close">Cancel</Button>
          <Button :disabled="!picked" data-add-go @click="addPicked">Add to Desk</Button>
        </div>
      </DialogFooter>
    </DialogContent>
    <DialogContent v-else class="max-w-4xl" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle :icon="LayoutDashboard">Add to Desk</DialogTitle>
        <DialogDescription class="sr-only">Elements and tools for this layout.</DialogDescription>
      </DialogHeader>
      <div class="space-y-4 sm:space-y-5">
        <Input v-model="query" placeholder="Search" aria-label="Find an element" />
        <OptionToggle v-if="!query.trim()" v-model="part" :options="sections.map(({ title }) => ({ value: title, label: title }))" aria-label="Kind of window" class="sm:hidden" />
        <section v-for="section in sections" :key="section.title" :class="!query.trim() && section.title !== part ? 'max-sm:hidden' : ''">
          <h3 class="mb-2 text-sm font-medium text-foreground" :class="query.trim() ? '' : 'max-sm:sr-only'">{{ section.title }}</h3>
          <ul class="grid grid-cols-2 gap-2 sm:grid-cols-3" :class="section.entries[0]?.sketch ? 'lg:grid-cols-5' : 'lg:grid-cols-4'">
            <li v-for="entry in section.entries" :key="entry.key" class="max-sm:last:odd:col-span-2" :title="entry.description" :data-add="entry.key">
              <button
                type="button"
                :aria-label="entry.there ? `${entry.name}, on this layout` : entry.label ?? addLabel(entry.name)"
                :disabled="entry.there"
                class="flex h-full w-full flex-col overflow-hidden rounded-lg border border-border-subtle bg-card text-left transition-colors hover:border-chosen-edge focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:hover:border-border-subtle"
                @click="pick(entry)"
              >
                <span v-if="entry.sketch" class="grid h-14 w-full shrink-0 sm:h-[72px] place-items-center border-b border-border-subtle px-3"><WindowSketch :sketch="entry.sketch" /></span>
                <span class="flex w-full flex-1 items-center gap-2.5 px-3" :class="entry.sketch ? 'py-2' : 'min-h-12'">
                  <IconTile v-if="!entry.sketch" :icon="entry.icon" size="xs" />
                  <span class="min-w-0 flex-1 text-[13px] font-medium leading-[18px] text-foreground">{{ entry.name }}</span>
                  <Check v-if="entry.there" class="size-4 shrink-0 text-status-ok" aria-hidden="true" />
                  <Plus v-else class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </button>
            </li>
          </ul>
        </section>
        <p v-if="!sections.length" class="text-sm text-muted-foreground">Nothing matches "{{ query.trim() }}".</p>
      </div>
    </DialogContent>
  </Dialog>
</template>
