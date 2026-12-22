<script setup lang="ts">
// The Monitor of the group in the top bar: a cell per kind with the counts of its section, then the
// runs, notebooks, applets, workflows and system jobs. Each section is the Compute page's own panel;
// a feature that is off for the group leaves its cell and section out.
import Button from '@/components/ui/Button.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import ShareBar, { type Share } from '@/components/ui/ShareBar.vue'
import { computed, nextTick, onUnmounted, ref, watch, type Component } from 'vue'
import { RouterLink, useRoute, type RouteLocationRaw } from 'vue-router'
import OverviewCell from '@/components/dashboard/OverviewCell.vue'
import Notice from '@/components/ui/Notice.vue'
import AppletsPanel from '@/components/applets/AppletsPanel.vue'
import TasksPanel from '@/components/compute/TasksPanel.vue'
import WorkflowsPanel from '@/components/compute/WorkflowsPanel.vue'
import JobsPanel from '@/components/jobs/JobsPanel.vue'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useNotifications } from '@/composables/useNotifications'
import { onPortalEvent, PORTAL_EVENT_DELAY_MS } from '@/composables/usePortalEvents'
import type { Applet } from '@/lib/api/applets'
import { appletState } from '@/lib/applets/states'
import { listPart, type ListRow } from '@/lib/automations/listing'
import type { PortalFeature } from '@/lib/features'
import { waitingFor } from '@/lib/automations/states'
import { formatCount } from '@/lib/formatCount'
import { AppWindow, CircleX, ClipboardCheck, Clock, GitBranch, ListTodo, NotebookPen, TriangleAlert, Workflow } from '@lucide/vue'
import SessionsCard from './SessionsCard.vue'
import { clearProgress, reportProgress, useMonitorShown, type RunTally, type SessionTally } from './monitor'
import { useOffWords } from './switched'

const props = defineProps<{ refreshRevision?: number }>()
// Runs, sessions and system jobs also follow changes made elsewhere and the node's notification
// stream; the applet and workflow lists follow their own signals.
const live = ref(0)
onPortalEvent(['runs', 'notebooks', 'workbench'], () => live.value++, { delay: PORTAL_EVENT_DELAY_MS })
watch(useNotifications().dashboardRevision, () => live.value++)
const runsRevision = computed(() => (props.refreshRevision ?? 0) + live.value)
const route = useRoute()
const shown = useMonitorShown()
const { myGroups } = useAruna()
const groupId = computed(() => activeGroupId.value ?? '')
const groupName = computed(() => myGroups.value.find((group) => group.id === groupId.value)?.name ?? '')
// An address of a section whose feature is off for the group says so, instead of showing nothing.
const SECTION_FEATURES: Record<string, PortalFeature> = { '#monitor-notebooks': 'notebooks', '#monitor-applets': 'applets', '#monitor-workflows': 'workflows' }
const offWords = useOffWords(() => SECTION_FEATURES[route.hash] ?? null)

// What each section hands up; null while it loads or after the group changed.
const runs = ref<RunTally | null>(null)
const sessions = ref<SessionTally | null>(null)
const applets = ref<{ applets: Applet[]; missing: string[] } | null>(null)
const jobs = ref<{ total: number; active: number; more: boolean; missing: string[] } | null>(null)
const flows = ref<{ rows: ListRow[]; missing: string[] } | null>(null)
watch(groupId, () => {
  runs.value = null
  sessions.value = null
  applets.value = null
  flows.value = null
})

const known = (part: { missing: string[] } | null) => Boolean(part && !part.missing.length)
// A count is a number only when every node answered: "Loading" first, "Not known" after a node failed.
const figure = (part: { missing: string[] } | null, count: number) => (known(part) ? formatCount(count) : part ? 'Not known' : 'Loading')

const toSection = (id: string, query: Record<string, string> = {}): RouteLocationRaw => ({ query: { ...route.query, ...query }, hash: `#${id}` })
// One list stands open, the one the address names or else the first; the cards above switch it.
const sections = computed(() => (['runs', 'notebooks', 'applets', 'workflows', 'jobs'] as const).filter((key) => shown[key].value).map((key) => `monitor-${key}`))
const open = computed(() => (sections.value.includes(route.hash.slice(1)) ? route.hash.slice(1) : sections.value[0]))

const inUse = computed(() => (applets.value?.applets ?? []).filter((applet) => applet.lifecycle !== 'taken_down'))
const appletCount = (label: string) => inUse.value.filter((applet) => appletState(applet).label === label).length
const flowCount = (state: string) => (flows.value?.rows ?? []).filter((row) => listPart(row) === state).length

// The tab's count is the overview's runs in progress, given only when known. Notebook sessions count
// under Notebooks only.
const inProgress = computed<number | null | undefined>(() => {
  if (!groupId.value || !shown.runs.value) return null
  if (!runs.value) return undefined
  return runs.value.missing.length ? null : runs.value.active
})
watch([inProgress, groupId], ([value, group]) => (value === undefined ? clearProgress() : reportProgress(group, value)), { immediate: true })
onUnmounted(clearProgress)

// An address that names a section scrolls there once the lists above it have their rows.
const settled = computed(() => [[shown.runs.value, runs.value], [shown.notebooks.value, sessions.value], [shown.applets.value, applets.value], [shown.workflows.value, flows.value]].every(([on, part]) => !on || part))
watch(settled, async (ready) => {
  if (!ready || !route.hash.startsWith('#monitor-')) return
  await nextTick()
  document.getElementById(route.hash.slice(1))?.scrollIntoView()
}, { immediate: true })

// Every row of the overview is full, however many sections the group and the place have.
const cells = computed(() => {
  const count = sections.value.length
  return count === 5 ? 'grid-cols-2 max-xl:[&>:last-child]:col-span-2 xl:grid-cols-5' : count === 4 ? 'grid-cols-2 xl:grid-cols-4' : count === 3 ? 'sm:grid-cols-3' : count === 2 ? 'grid-cols-2' : ''
})

// Whose runs the list holds, in the info of its heading.
const runsNote = computed(() => [
  shown.workflows.value ? `Workflow runs of ${groupName.value || 'this group'}.` : '',
  shown.tes.value ? 'Of tool runs and sessions, only your own.' : '',
].filter(Boolean).join(' ') || undefined)
// What a person has to decide or look at, one row each.
const waiting = computed(() => {
  if (!known(flows.value)) return []
  const review = (row: ListRow): RouteLocationRaw => ({ name: 'group', params: { id: groupId.value }, query: { tab: 'approvals', open: `workflow:${row.automation!.automation_id}` } })
  const rows = (flows.value?.rows ?? []).filter((row) => row.automation && waitingFor(row.automation)).map((row) => {
    const change = waitingFor(row.automation!) === 'change'
    return {
      key: row.key,
      title: row.name,
      text: change ? 'Changed workflow' : 'New workflow',
      act: 'Review',
      to: review(row),
    }
  })
  // More than three share one line that opens the group's approvals, so the lists stay in view.
  if (rows.length > 3) {
    const rest = rows.splice(2).length
    rows.push({ key: 'more', title: `${formatCount(rest)} more workflows`, text: '', act: 'Review', to: { name: 'group', params: { id: groupId.value }, query: { tab: 'approvals' } } })
  }
  return rows
})
// The runs that ask for a person, each part with the filter of the list that shows exactly them.
const runParts = computed(() => {
  const tally = runs.value
  if (!known(tally)) return []
  return [
    { state: 'waiting', label: 'Waiting for approval', count: tally!.waiting, icon: Clock, ink: 'text-status-warn' },
    { state: 'attention', label: 'Needs attention', count: tally!.attention, icon: TriangleAlert, ink: 'text-status-warn' },
    { state: 'failed', label: 'Failed', count: tally!.failed, icon: CircleX, ink: 'text-status-failed' },
  ].filter((part) => part.count > 0)
})
// One tile per section, each with its count, a bar of its parts and the parts in words. The parts of
// a tile add up to its count; a count no node gave whole shows neither bar nor parts.
type Key = 'runs' | 'notebooks' | 'applets' | 'workflows' | 'jobs'
interface Tile {
  key: Key
  label: string
  icon: Component
  value: string
  parts?: Share[]
  /** What the tile says when it counts nothing. */
  none: string
  /** Whose entries the list holds, or what it is for. */
  info?: string
}
const share = (label: string, value: number, tone: Share['tone']): Share => ({ label, value, tone })
const tiles = computed<Tile[]>(() => {
  const run = runs.value
  const session = sessions.value
  const job = jobs.value
  const all: Tile[] = [
    { key: 'runs', label: 'Runs', icon: Workflow, value: figure(run, run?.total ?? 0), none: 'None yet', info: runsNote.value,
      parts: known(run) ? [share('in progress', run!.active, 'running'), share('failed', run!.failed, 'failed'), share('completed', run!.completed, 'ok'), share('canceled', run!.canceled, 'navy'), share('other', Math.max(0, run!.total - run!.active - run!.failed - run!.completed - run!.canceled), 'muted')] : undefined },
    { key: 'notebooks', label: 'Notebooks', icon: NotebookPen, value: figure(session, session?.total ?? 0), none: 'None running',
      parts: known(session) ? [share('running', session!.running, 'running'), share('starting', session!.starting, 'indigo'), share('stopped', session!.stopped, 'muted')] : undefined },
    { key: 'applets', label: 'Applets', icon: AppWindow, value: figure(applets.value, inUse.value.length), none: 'None live',
      parts: known(applets.value) ? [share('live', appletCount('Live'), 'royal'), share('paused', appletCount('Paused'), 'muted'), share('waiting for approval', appletCount('Waiting for approval'), 'warn'), share('not served', appletCount('Not served'), 'failed'), share('private', appletCount('Private'), 'navy')] : undefined },
    { key: 'workflows', label: 'Workflows', icon: GitBranch, value: figure(flows.value, flows.value?.rows.length ?? 0), none: 'None yet',
      parts: known(flows.value) ? [share('on', flowCount('on'), 'royal'), share('paused', flowCount('paused'), 'navy'), share('draft', flowCount('draft'), 'muted'), share('to approve', flowCount('waiting_for_approval'), 'warn')] : undefined },
    { key: 'jobs', label: 'System jobs', icon: ListTodo, value: `${job?.more && known(job) ? 'at least ' : ''}${figure(job, job?.total ?? 0)}`, none: 'None in progress', info: 'Staging, provenance and maintenance jobs',
      parts: known(job) ? [share('in progress', job!.active, 'running'), ...(job!.more ? [] : [share('ended', Math.max(0, job!.total - job!.active), 'muted')])] : undefined },
  ]
  return all.filter((tile) => shown[tile.key].value)
})
// Only a number that asks for something has a color.
const INKS: Partial<Record<Share['tone'], string>> = { failed: '!text-status-failed', warn: '!text-status-warn' }
const facts = (tile: Tile) => (tile.parts ?? []).filter((part) => part.value > 0)
const chosenTile = computed(() => tiles.value.find((tile) => `monitor-${tile.key}` === open.value) ?? null)
</script>

<template>
  <Notice v-if="!groupId" tone="info" title="No group chosen">Choose a group above</Notice>
  <!-- A scroll area holds its own hidden labels, which would otherwise widen the page. -->
  <div v-else class="space-y-4 sm:space-y-6 [&_.overflow-x-auto]:relative" data-monitor>
    <Notice v-if="offWords" tone="info" data-feature-off>{{ offWords }}</Notice>
    <section v-if="waiting.length || runParts.length" class="surface overflow-hidden border-status-warn-edge sm:flex" aria-labelledby="monitor-waiting-heading" data-monitor-waiting>
      <h2 id="monitor-waiting-heading" class="flex shrink-0 items-center gap-2.5 border-border-subtle px-4 py-2.5 type-card-title max-sm:border-b sm:w-60 sm:border-r sm:px-5"><IconTile :icon="ClipboardCheck" tone="warn" size="xs" /> To review</h2>
      <ul class="min-w-0 flex-1 divide-y divide-border-subtle">
        <li v-for="item in waiting" :key="item.key" class="flex min-h-11 items-center gap-3 px-4 py-1.5 sm:px-5">
          <GitBranch class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
          <span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span class="text-sm font-medium text-foreground">{{ item.title }}</span>
            <span v-if="item.text" class="text-xs text-muted-foreground">{{ item.text }}</span>
          </span>
          <Button variant="outline" size="sm" as-child><RouterLink :to="item.to">{{ item.act }}</RouterLink></Button>
        </li>
        <li v-if="runParts.length" class="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-1.5 max-sm:py-2.5 sm:px-5" data-waiting-runs>
          <Workflow class="size-4 shrink-0 text-tone-neutral" aria-hidden="true" />
          <span class="min-w-0 flex-1 text-sm font-medium text-foreground">Runs</span>
          <span class="flex flex-wrap gap-2 max-sm:w-full">
            <Button v-for="part in runParts" :key="part.state" variant="outline" size="sm" as-child>
              <RouterLink :to="toSection('monitor-runs', { 'run-state': part.state })"><component :is="part.icon" class="size-3.5" :class="part.ink" aria-hidden="true" />{{ part.label }} <span class="tabular-nums text-muted-foreground">{{ formatCount(part.count) }}</span></RouterLink>
            </Button>
          </span>
        </li>
      </ul>
    </section>

    <section aria-labelledby="monitor-overview">
      <h2 id="monitor-overview" class="sr-only">Overview</h2>
      <div class="grid gap-4 max-sm:hidden" :class="cells">
        <OverviewCell v-for="tile in tiles" :key="tile.key" :label="tile.label" :icon="tile.icon" :info="tile.info" :parts="tile.parts" :to="toSection(`monitor-${tile.key}`)" :chosen="open === `monitor-${tile.key}`" :data-monitor-cell="tile.key">
          <template #value>{{ tile.value }}</template>
          <template v-if="tile.parts">
            <span v-for="part in facts(tile)" :key="part.label"><b :class="INKS[part.tone]">{{ formatCount(part.value) }}</b> {{ part.label }}</span>
            <span v-if="!facts(tile).length">{{ tile.none }}</span>
          </template>
        </OverviewCell>
      </div>
      <!-- A phone has one row to choose from, and the parts of the chosen one below it. -->
      <div class="surface overflow-hidden sm:hidden">
        <nav class="flex gap-1 p-1.5" aria-label="Sections">
          <RouterLink
            v-for="tile in tiles"
            :key="tile.key"
            :to="toSection(`monitor-${tile.key}`)"
            class="flex min-w-0 flex-1 flex-col items-center rounded-lg py-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="chosenTile?.key === tile.key ? 'bg-chosen text-foreground ring-1 ring-inset ring-chosen-edge' : 'text-muted-foreground'"
            :aria-current="chosenTile?.key === tile.key ? 'true' : undefined"
            :data-monitor-pick="tile.key"
          >
            <span class="font-display text-lg font-semibold leading-6 text-foreground tabular-nums">{{ tile.parts ? tile.value.replace(/^at least (.+)$/, '$1+') : '-' }}</span>
            <span class="whitespace-nowrap text-[11px] font-medium leading-4 tracking-tight">{{ tile.label }}</span>
          </RouterLink>
        </nav>
        <div v-if="chosenTile" class="border-t border-border-subtle px-4 py-3">
          <div class="flex items-center gap-3">
            <ShareBar v-if="chosenTile.parts" :parts="chosenTile.parts" class="flex-1" />
            <InfoHint v-if="chosenTile.info" :label="chosenTile.info" :name="`About ${chosenTile.label}`" class="ml-auto" />
          </div>
          <p class="flex flex-wrap gap-x-4 text-[13px] leading-[18px] text-muted-foreground" :class="chosenTile.parts ? 'mt-2' : ''">
            <template v-if="!chosenTile.parts">{{ chosenTile.value }}</template>
            <span v-for="part in facts(chosenTile)" :key="part.label"><b class="font-medium" :class="INKS[part.tone]">{{ formatCount(part.value) }}</b> {{ part.label }}</span>
            <span v-if="chosenTile.parts && !facts(chosenTile).length">{{ chosenTile.none }}</span>
          </p>
        </div>
      </div>
    </section>

    <section v-if="shown.runs.value" v-show="open === 'monitor-runs'" id="monitor-runs" class="scroll-mt-20" aria-labelledby="monitor-runs-heading">
      <h2 id="monitor-runs-heading" class="sr-only">Runs</h2>
      <p v-if="runs?.partial" class="mb-3 type-secondary">Loaded runs only</p>
      <TasksPanel in-place :refresh-revision="runsRevision" :group-id="groupId" :sessions="false" :overview="false" :tes="shown.tes.value" :workflows="shown.workflows.value" @tally="(value) => (runs = value)" />
    </section>

    <section v-if="shown.notebooks.value" v-show="open === 'monitor-notebooks'" id="monitor-notebooks" class="scroll-mt-20" aria-labelledby="monitor-notebooks-heading">
      <h2 id="monitor-notebooks-heading" class="sr-only">Notebooks</h2>
      <SessionsCard :group-id="groupId" :refresh-revision="runsRevision" @tally="(value) => (sessions = value)" />
    </section>

    <section v-if="shown.applets.value" v-show="open === 'monitor-applets'" id="monitor-applets" class="scroll-mt-20" aria-labelledby="monitor-applets-heading">
      <h2 id="monitor-applets-heading" class="sr-only">Applets</h2>
      <AppletsPanel :refresh-revision="props.refreshRevision" :heading="false" reviews :group-name="groupName" @listed="(value) => (applets = value)" />
    </section>

    <section v-if="shown.workflows.value" v-show="open === 'monitor-workflows'" id="monitor-workflows" class="scroll-mt-20" aria-labelledby="monitor-workflows-heading">
      <h2 id="monitor-workflows-heading" class="sr-only">Workflows</h2>
      <WorkflowsPanel :refresh-revision="props.refreshRevision" :heading="false" @listed="(value) => (flows = value)" />
    </section>

    <section v-if="shown.jobs.value" v-show="open === 'monitor-jobs'" id="monitor-jobs" class="scroll-mt-20" aria-labelledby="monitor-jobs-heading">
      <h2 id="monitor-jobs-heading" class="sr-only">System jobs</h2>
      <JobsPanel in-place :refresh-revision="runsRevision" :runs="false" @tally="(value) => (jobs = value)" />
    </section>
  </div>
</template>
