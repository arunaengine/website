<script setup lang="ts">
// "Add to Desk", the one way to add a window: elements, tools and ready-made windows, with a search.
// A window goes to the first free place from the top; a tool shows once per layout.
import { computed, ref, watch, type Component } from 'vue'
import { Blocks, LayoutTemplate, Wrench } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Input from '@/components/ui/Input.vue'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { KINDS } from './kinds'
import { useDeskLayouts } from './layouts'
import { addLabel, READY_ENTRIES } from './ready'
import type { WindowKind } from './types'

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
}

interface Entry {
  key: string
  name: string
  description: string
  icon: Component
  there: boolean
  add: () => string | null
}

const desk = useDeskLayouts()
const { shown } = usePortalFeatures()
const query = ref('')

// The assistant comes onto the Desk from its own button; an applet only where applets are on.
const offered = (kind: WindowKind) => kind !== 'assistant' && (kind !== 'applet' || shown('applets'))
const onLayout = (kind: WindowKind) => Boolean(desk.current.value?.windows.some((spec) => spec.kind === kind))
const kindEntry = (kind: WindowKind): Entry => ({
  key: `kind:${kind}`,
  name: KINDS[kind].name,
  description: ABOUT[kind] ?? '',
  icon: KINDS[kind].icon,
  there: KINDS[kind].tool && onLayout(kind),
  add: () => desk.add(kind),
})

const sections = computed(() => {
  const kinds = (Object.keys(KINDS) as WindowKind[]).filter(offered)
  const all = [
    { title: 'Elements', icon: Blocks, entries: kinds.filter((kind) => !KINDS[kind].tool).map(kindEntry) },
    { title: 'Tools', icon: Wrench, entries: kinds.filter((kind) => KINDS[kind].tool).map(kindEntry) },
    {
      title: 'Ready-made',
      icon: LayoutTemplate,
      entries: READY_ENTRIES.filter((entry) => offered(entry.kind)).map((entry, index): Entry => ({
        key: `ready:${index}`,
        name: entry.name,
        description: entry.description,
        icon: KINDS[entry.kind].icon,
        there: false,
        add: () => desk.add(entry.kind, { title: entry.title, settings: structuredClone(entry.settings) }),
      })),
    },
  ]
  const words = query.value.trim().toLowerCase()
  return all
    .map((section) => ({ ...section, entries: section.entries.filter((entry) => !words || `${entry.name} ${entry.description}`.toLowerCase().includes(words)) }))
    .filter((section) => section.entries.length)
})

function pick(entry: Entry) {
  const id = entry.add()
  emit('update:open', false)
  if (id) emit('added', id)
}

watch(() => desk.currentId.value, () => (query.value = ''))
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => { query = ''; emit('update:open', value) }">
    <DialogContent class="max-w-3xl">
      <DialogHeader>
        <DialogTitle>Add to Desk</DialogTitle>
        <DialogDescription>Choose an element or a tool. It goes to the first free place on the Desk, where you can move it.</DialogDescription>
      </DialogHeader>
      <Input v-model="query" placeholder="Find an element" aria-label="Find an element" />
      <div class="space-y-4">
        <section v-for="section in sections" :key="section.title">
          <h3 class="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
            <component :is="section.icon" class="size-3.5" aria-hidden="true" />{{ section.title }}
          </h3>
          <ul class="divide-y divide-border/60">
            <li v-for="entry in section.entries" :key="entry.key" class="flex items-center gap-3 px-1 py-2" :data-add="entry.key">
              <IconTile :icon="entry.icon" size="sm" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium text-foreground">{{ entry.name }}</p>
                <p class="text-xs text-muted-foreground">{{ entry.description }}</p>
              </div>
              <span v-if="entry.there" class="shrink-0 text-xs text-muted-foreground">On this layout</span>
              <Button v-else variant="outline" size="sm" class="shrink-0" :aria-label="addLabel(entry.name)" @click="pick(entry)">Add</Button>
            </li>
          </ul>
        </section>
        <p v-if="!sections.length" class="px-1 text-sm text-muted-foreground">Nothing matches "{{ query.trim() }}".</p>
      </div>
      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
