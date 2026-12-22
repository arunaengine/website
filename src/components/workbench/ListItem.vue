<script setup lang="ts">
// One row of a List window: the thing's tile, its name that opens it, one line of facts, its state, and
// the actions the portal's own lists offer for it. A row of a table file stands for nothing and only reads.
import type { TileTone } from '@/components/ui/IconTile.vue'
import { computed } from 'vue'
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import { AppWindow, FileJson2, FileText, GitBranch, NotebookPen, RotateCcw, Workflow } from '@lucide/vue'
import IconButton from '@/components/ui/IconButton.vue'
import Badge from '@/components/ui/Badge.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import WorkflowActions from '@/components/compute/starts/WorkflowActions.vue'
import AppletActions from '@/components/applets/AppletActions.vue'
import { useAppletAccess } from '@/components/applets/access'
import { useStartAccess } from '@/components/compute/starts/access'
import { againRun, useWorkflowStarts } from './monitor'
import { formatBytes, formatDateTime, relativeTime, truncateMiddle } from '@/lib/utils'
import { columnWriter } from './element'
import type { Fields, Naming, Row } from './expression'
import type { RowThing } from './sources'

const props = defineProps<{ row: Row; thing: RowThing | null; fields: Fields; naming: Naming; steps: string | null }>()
const emit = defineEmits<{ details: [id: string, nodeId: string | null]; preview: [thing: Extract<RowThing, { kind: 'file' }>]; record: [id: string] }>()

const router = useRouter()
const starts = useStartAccess()
const workflowStarts = useWorkflowStarts()
const applets = useAppletAccess()

const text = (field: string) => (props.row[field] === null || props.row[field] === undefined ? '' : String(props.row[field]))
const name = computed(() => text('name') || text(Object.keys(props.fields)[0] ?? '') || 'Untitled')
// A word as long as an ID shortens in the middle, so it never runs over the state; the title keeps it whole.
const shortName = computed(() => name.value.split(' ').map((word) => (word.length > 24 ? truncateMiddle(word, 12, 8) : word)).join(' '))
const state = computed(() => (props.fields.state && props.thing ? text('state') : ''))
const session = computed(() => props.thing?.kind === 'task' && (text('kind') === 'Notebook session' || props.naming.unit[0] === 'session'))

const TILES: Record<RowThing['kind'], { icon: typeof Workflow; tone: TileTone; label: string }> = {
  task: { icon: Workflow, tone: 'indigo', label: 'Tool run' },
  run: { icon: GitBranch, tone: 'indigo', label: 'Workflow run' },
  start: { icon: GitBranch, tone: 'indigo', label: 'Workflow start' },
  workflow: { icon: GitBranch, tone: 'indigo', label: 'Workflow' },
  applet: { icon: AppWindow, tone: 'indigo', label: 'Applet' },
  dataset: { icon: FileJson2, tone: 'aqua', label: 'Dataset' },
  file: { icon: FileText, tone: 'royal', label: 'File' },
}
const tile = computed(() => {
  if (!props.thing) return null
  if (session.value) return { icon: NotebookPen, tone: 'indigo' as const, label: 'Notebook session' }
  return TILES[props.thing.kind]
})

// Where the name leads: the thing itself. A run of a tool and a file open in place, in a dialog.
const to = computed<RouteLocationRaw | null>(() => {
  const thing = props.thing
  if (thing?.kind === 'run') return { name: 'workflow-run', params: { runId: thing.run.run_id }, query: thing.nodeId ? { node: thing.nodeId } : {} }
  if (thing?.kind === 'start') return { name: 'workflow-start', params: { startId: thing.start.firing_id }, query: thing.nodeId ? { node: thing.nodeId } : {} }
  if (thing?.kind === 'applet') return { name: 'applet', params: { appletId: thing.applet.applet_id }, query: { node: thing.applet.host_node } }
  if (thing?.kind === 'dataset') return { name: 'dataset', params: { id: thing.id } }
  return null
})
function open() {
  const thing = props.thing
  if (thing?.kind === 'task') emit('details', thing.id, thing.nodeId)
  else if (thing?.kind === 'file') emit('preview', thing)
}

const when = (field: string) => (text(field) ? formatDateTime(text(field)) : '')
const ago = (field: string) => (text(field) ? relativeTime(text(field)) : '')
const line = computed(() => {
  const thing = props.thing
  if (!thing) {
    // A row of a table file: its next columns, each with its name.
    return Object.keys(props.fields).slice(1, 4).filter((field) => text(field)).map((field) => `${props.naming.word(field)} ${columnWriter(props.fields[field]!, [props.row[field] ?? null])(props.row[field] ?? null)}`).join(', ')
  }
  if (thing.kind === 'task' || thing.kind === 'run' || thing.kind === 'start') {
    // The tile names the kind; the exact times are in the tooltip.
    return ago('ended') ? `Ended ${ago('ended')}` : ago('started') ? `Started ${ago('started')}` : 'Not started'
  }
  if (thing.kind === 'workflow') return when('changed') ? `Last change ${when('changed')}` : ''
  if (thing.kind === 'applet') return text('address') || 'No address yet'
  if (thing.kind === 'dataset') return [text('type'), text('license')].filter(Boolean).join(', ')
  return truncateMiddle(text('folder'), 24, 18)
})
const size = computed(() => (props.thing?.kind === 'file' && typeof props.row.size === 'number' ? formatBytes(props.row.size) : ''))

// Run again fills the launch page from the run; nothing starts from the list itself.
const again = computed<RouteLocationRaw | null>(() => {
  const thing = props.thing
  if (thing?.kind === 'task' && !session.value && ['Completed', 'Failed', 'Canceled'].includes(state.value)) return { name: 'compute-new', query: { rerun: thing.id } }
  if (thing?.kind === 'run') return againRun(thing.run, thing.nodeId, workflowStarts.value)
  return null
})
</script>

<template>
  <li class="flex min-w-0 items-center gap-3 border-b border-border-subtle px-4 py-2.5 last:border-0" data-list-row :data-thing="thing?.kind ?? 'row'" :data-state="state || undefined">
    <KindTile v-if="tile" :icon="tile.icon" :tone="tile.tone" :label="tile.label" class="hidden shrink-0 sm:inline-flex" />
    <div class="min-w-0 flex-1">
      <RouterLink v-if="to" :to="to" class="break-words text-sm font-medium text-foreground hover:underline" :title="name" data-row-open>{{ shortName }}</RouterLink>
      <button v-else-if="thing?.kind === 'task' || thing?.kind === 'file'" type="button" class="max-w-full break-words text-left text-sm font-medium text-foreground hover:underline" :title="name" data-row-open @click="open">{{ shortName }}</button>
      <span v-else class="break-words text-sm font-medium text-foreground" :title="name">{{ shortName }}</span>
      <span v-if="line" class="block break-words text-xs text-muted-foreground" :title="when('ended') || when('started') || undefined">{{ line }}</span>
      <span v-if="steps" class="block text-xs text-muted-foreground" data-steps>{{ steps }}</span>
    </div>
    <span v-if="size" class="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">{{ size }}</span>
    <Badge v-if="state === 'Completed'" state variant="success" class="shrink-0">{{ state }}</Badge>
    <StatusPill v-else-if="state" :state="state" class="shrink-0" />
    <span v-if="again || (thing?.kind === 'task' && state === 'Completed' && !session)" class="flex shrink-0 items-center gap-1">
      <IconButton v-if="again" label="Run again" @click="router.push(again)"><RotateCcw class="size-4" /></IconButton>
      <IconButton v-if="thing?.kind === 'task' && state === 'Completed' && !session" label="Open the run record" @click="emit('record', thing.id)"><FileText class="size-4" /></IconButton>
    </span>
    <!-- The states of a list stand in one column, also where a row has nothing to do. -->
    <span v-else-if="state === 'Completed' && thing" class="w-8 shrink-0 max-sm:hidden" aria-hidden="true" />
    <WorkflowActions
      v-if="thing?.kind === 'workflow'"
      class="shrink-0"
      :automation="thing.automation"
      :workflow="null"
      :access="starts.access(thing.automation.group_id)"
      :features="starts.features(thing.automation.group_id, thing.automation.host_node)"
      :busy="false"
      :changes="false"
      :starts="workflowStarts"
    />
    <AppletActions
      v-else-if="thing?.kind === 'applet'"
      class="shrink-0"
      :applet="thing.applet"
      :access="applets.access(thing.applet.group_id)"
      :workspace="{ name: 'applet', params: { appletId: thing.applet.applet_id }, query: { node: thing.applet.host_node } }"
      :changes="false"
    />
  </li>
</template>
