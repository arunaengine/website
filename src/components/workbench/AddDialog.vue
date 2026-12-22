<script setup lang="ts">
// "Add to Desk", the one way to add a window: elements, tools and ready-made windows, with a search.
// A window goes to the first free place from the top; a tool shows once per layout. An element that
// shows data asks for its source and what to show in a second step, beside a preview.
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { Blocks, LayoutDashboard, LayoutTemplate, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import { assistantAvailable } from '@/composables/assistantState'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { ELEMENTS, readText, type ElementSettings as Settings } from './element'
import ElementSettings from './ElementSettings.vue'
import PreviewFrame from './elements/PreviewFrame.vue'
import { KINDS } from './kinds'
import { useDeskLayouts } from './layouts'
import { addLabel, READY_ENTRIES, type ReadyEntry } from './ready'
import { placeOf } from './sources'
import type { WindowKind } from './types'
import AddStep from './windows/AddStep.vue'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; added: [id: string] }>()

const ABOUT: Partial<Record<WindowKind, string>> = {
  number: 'One value from a source you choose: how many, a total, a mean, a smallest or a largest',
  chart: 'Points or bars from the rows',
  table: 'Rows and columns that you choose',
  list: 'Whole rows of runs, files, notebooks or workflows',
  note: 'Text that you write yourself',
  file: 'One file shown as it is',
  applet: 'A live applet in a labeled frame',
  files: 'Browse, select and add your files',
  start: 'Launch tools, workflows and notebooks',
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
  add: () => string | null
}

const desk = useDeskLayouts()
const { shown } = usePortalFeatures()
const query = ref('')
const groupId = computed(() => activeGroupId.value || null)
// The element being set up in the second step.
const draft = ref<{ kind: WindowKind; settings: Settings; title: string | null } | null>(null)
// The File view or Applet being chosen in its second step, and what was chosen.
const picking = ref<'file' | 'applet' | null>(null)
const picked = ref<Record<string, unknown> | null>(null)

// The assistant only where it is on and can answer; an applet only where applets are on.
const offered = (kind: WindowKind) => (kind !== 'assistant' || (shown('assistant') && assistantAvailable.value)) && (kind !== 'applet' || shown('applets'))
const onLayout = (kind: WindowKind) => Boolean(desk.current.value?.windows.some((spec) => spec.kind === kind))
const kindEntry = (kind: WindowKind): Entry => ({
  key: `kind:${kind}`,
  name: KINDS[kind].name,
  description: ABOUT[kind] ?? '',
  icon: KINDS[kind].icon,
  there: KINDS[kind].tool && onLayout(kind),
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
  const all = [
    { title: 'Elements', icon: Blocks, entries: kinds.filter((kind) => !KINDS[kind].tool).map(kindEntry) },
    { title: 'Tools', icon: Wrench, entries: kinds.filter((kind) => KINDS[kind].tool).map(kindEntry) },
    {
      title: 'Ready-made',
      icon: LayoutTemplate,
      entries: READY_ENTRIES.filter((entry) => offered(entry.kind) && readyShown(entry)).map((entry, index): Entry => ({
        key: `ready:${index}`,
        name: entry.name,
        description: entry.description,
        icon: KINDS[entry.kind].icon,
        there: false,
        label: `Add ${entry.name}`,
        add: () => desk.add(entry.kind, { title: entry.title, settings: structuredClone(entry.settings) }),
      })),
    },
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
    <DialogContent v-if="draft" class="max-w-5xl" data-add-step="2" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><component :is="KINDS[draft.kind].icon" class="size-5 text-muted-foreground" aria-hidden="true" />{{ addLabel(KINDS[draft.kind].name) }}</DialogTitle>
        <DialogDescription>First choose the source, then what to show from it. The sentence under the form says what the {{ KINDS[draft.kind].name }} will show.</DialogDescription>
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
    <DialogContent v-else-if="picking && groupId" class="max-w-5xl" data-add-step="2" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><component :is="KINDS[picking].icon" class="size-5 text-muted-foreground" aria-hidden="true" />{{ addLabel(KINDS[picking].name) }}</DialogTitle>
        <DialogDescription>{{ picking === 'file' ? 'Choose the file the window shows, in a bucket of this group.' : 'Choose a live applet of this group. It runs in a labeled frame on the Desk.' }}</DialogDescription>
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
    <DialogContent v-else class="max-w-3xl" @close-auto-focus="focusLanded">
      <DialogHeader>
        <DialogTitle :icon="LayoutDashboard">Add to Desk</DialogTitle>
        <DialogDescription>Choose an element or a tool. Elements that show data ask for their source next. A window goes to the first free place on the Desk, where you can move it.</DialogDescription>
      </DialogHeader>
      <Input v-model="query" placeholder="Find an element" aria-label="Find an element" />
      <div class="space-y-4">
        <section v-for="section in sections" :key="section.title">
          <h3 class="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
            <component :is="section.icon" class="size-3.5" aria-hidden="true" />{{ section.title }}
          </h3>
          <ul class="divide-y divide-border-subtle">
            <li v-for="entry in section.entries" :key="entry.key" class="flex items-center gap-3 px-1 py-2" :data-add="entry.key">
              <IconTile :icon="entry.icon" size="sm" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium text-foreground">{{ entry.name }}</p>
                <p class="text-xs text-muted-foreground">{{ entry.description }}</p>
              </div>
              <span v-if="entry.there" class="shrink-0 text-xs text-muted-foreground">On this layout</span>
              <Button v-else variant="outline" size="sm" class="shrink-0" :aria-label="entry.label ?? addLabel(entry.name)" @click="pick(entry)">Add</Button>
            </li>
          </ul>
        </section>
        <p v-if="!sections.length" class="px-1 text-sm text-muted-foreground">Nothing matches "{{ query.trim() }}".</p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="close">Cancel</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
