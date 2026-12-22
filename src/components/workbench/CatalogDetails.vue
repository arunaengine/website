<script setup lang="ts">
// One item of the Catalog in the shared centered modal: what it is, where it comes from, what the
// node says of it, and Pin, Run or Open. A start offered here is the same as in the item's row.
import StatusPill from '@/components/ui/StatusPill.vue'
import { Activity, AppWindow, Box, Calendar, CalendarClock, Code, FileInput, FileOutput, GitBranch, Globe, HardDrive, History, Library, NotebookPen, Pin, Play, Server, ShieldCheck, Star, Users, Wrench } from '@lucide/vue'
import { computed, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import FactTile from '@/components/ui/FactTile.vue'
import IconButton from '@/components/ui/IconButton.vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { languageLabel } from '@/lib/api/workflows'
import { ACCESS_WORDS, servedAt } from '@/lib/applets/access'
import { appletState } from '@/lib/applets/states'
import { triggerSummary } from '@/lib/automations/words'
import { formatLabel } from '@/lib/workflows/portCompat'
import { formatBytes, formatDateTime, truncateMiddle } from '@/lib/utils'
import { CATALOG_KINDS, CURATION_WORDS, launchRoute, type CatalogItem, type CatalogKind } from './catalog'
import { usePins } from './pins'

const KIND_ICONS: Record<CatalogKind, Component> = { workflow: GitBranch, tool: Wrench, notebook: NotebookPen, applet: AppWindow, template: Star }
/** The icon of a fact by its label; a fact without one wears that of its kind. */
const FACT_ICONS: Record<string, Component> = {
  From: Library, Group: Users, Language: Code, Version: History, 'Latest version': History, Trigger: CalendarClock, 'Checked by': ShieldCheck, Image: Box, Takes: FileInput, Gives: FileOutput,
  Node: Server, Size: HardDrive, 'Last saved': Calendar, Saved: Calendar, State: Activity, 'Last run': Calendar, Address: Globe, 'Who can open it': Users, 'Runs with': Box,
}

const props = defineProps<{
  open: boolean
  item: CatalogItem | null
  /** When it last ran, in words; only a list that read the runs hands it over. */
  lastRun?: string
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const pins = usePins()
const { displayName } = useRealmNodes()
const { myGroups } = useAruna()
const kindWord = computed(() => CATALOG_KINDS.find((entry) => entry.kind === props.item?.kind)?.one ?? '')
const launch = computed(() => (props.item ? launchRoute(props.item) : null))
const action = computed(() => (props.item?.kind === 'notebook' || props.item?.kind === 'applet' ? 'Open' : 'Run'))
const formats = (terms: readonly string[] | undefined) => (terms ?? []).map((term) => formatLabel(term)).join(', ')
const ports = (list: ReadonlyArray<{ name: string; title?: string | null; formats?: string[] }>) =>
  list.length ? list.map((port) => `${port.title || port.name}${port.formats?.length ? ` (${formats(port.formats)})` : ''}`).join(', ') : 'None'

/** The facts of the item, each with its label; a fact the node does not state says so. */
const facts = computed<Array<[string, string]>>(() => {
  const item = props.item
  if (!item) return []
  const list: Array<[string, string]> = [[myGroups.value.some((group) => group.name === item.from) ? 'Group' : 'From', item.from]]
  if (item.kind === 'workflow') {
    if (item.workflow) list.push(['Language', languageLabel(item.workflow.language)], ['Latest version', item.workflow.latest_version ?? 'Not stated'])
    if (item.automation) list.push(['Trigger', item.automation.spec.triggers.map((trigger) => triggerSummary(trigger, new Date())).join('. ')])
    if (props.lastRun) list.push(['Last run', props.lastRun])
  }
  if (item.kind === 'tool') {
    list.push(['Checked by', CURATION_WORDS[item.tool.curation ?? 'unchecked']], ['Version', item.tool.version])
    list.push(['Image', item.tool.image ? truncateMiddle(item.tool.image, 34, 20) : 'Not stated'])
    list.push(['Takes', ports(item.tool.inputs)], ['Gives', ports(item.tool.outputs)])
  }
  if (item.kind === 'notebook') {
    list.push(['Node', displayName(item.notebook.nodeId ?? null)])
    list.push(['Size', item.notebook.size !== undefined ? formatBytes(item.notebook.size) : 'Not stated'])
    list.push(['Last saved', item.notebook.lastModified ? formatDateTime(item.notebook.lastModified) : 'Not stated'])
  }
  if (item.kind === 'applet') {
    list.push(['State', appletState(item.applet).label], ['Address', servedAt(item.applet)[0] ?? item.applet.host])
    list.push(['Who can open it', ACCESS_WORDS[item.applet.access]?.label ?? 'Not stated'], ['Node', displayName(item.applet.host_node)])
  }
  if (item.kind === 'template') {
    if (item.saved) list.push(['Runs with', item.saved.task.executors?.[0]?.image ?? 'Not stated'], ['Saved', formatDateTime(item.saved.savedAt)])
    if (item.builtIn) list.push(['Runs with', item.builtIn.runsWith])
  }
  return list
})
</script>

<template>
  <DetailDialog :open="open && Boolean(item)" fit content-class="max-w-2xl" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <DialogTitle :icon="KIND_ICONS[item?.kind ?? 'workflow']">{{ item?.name }}</DialogTitle>
      <DialogDescription>{{ kindWord }}</DialogDescription>
    </template>
    <div v-if="item" class="space-y-5 text-sm" data-catalog-details>
      <StatusPill v-if="item.state" :state="item.state" />
      <p v-if="item.about" class="text-[15px] leading-6 text-foreground">{{ item.about }}</p>
      <dl class="grid gap-x-6 gap-y-5 border-t border-border-subtle pt-5 sm:grid-cols-2">
        <FactTile v-for="[label, value] in facts" :key="label" :icon="FACT_ICONS[label] ?? KIND_ICONS[item.kind]" :label="label"><span class="break-words">{{ value }}</span></FactTile>
      </dl>
    </div>
    <template #footer>
      <div class="flex items-center justify-between gap-2">
        <IconButton v-if="item && pins.ready.value" variant="outline" size="icon" :label="pins.isPinned(item.key) ? `Unpin ${item.name}` : `Pin ${item.name}`" :aria-pressed="pins.isPinned(item.key)" :class="pins.isPinned(item.key) ? 'text-primary' : ''" data-details-pin @click="pins.toggle(item.key)"><Pin class="size-4" :fill="pins.isPinned(item.key) ? 'currentColor' : 'none'" /></IconButton>
        <span class="ml-auto flex gap-2">
          <Button v-if="!launch" variant="outline" @click="emit('update:open', false)">Close</Button>
          <Button v-else as-child>
            <RouterLink v-if="'to' in launch" :to="launch.to"><Play v-if="action === 'Run'" class="size-4" /> {{ action }}</RouterLink>
            <a v-else :href="launch.href" target="_blank" rel="noopener">{{ action }}</a>
          </Button>
        </span>
      </div>
    </template>
  </DetailDialog>
</template>
