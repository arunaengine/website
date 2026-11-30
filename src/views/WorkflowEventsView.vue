<script setup lang="ts">
// The events of one workflow (`?node=` is the node that hosts it): files, submissions and runs that
// matched a trigger and what came of each, the starts they made and the events the node kept. Kept
// events can be chosen and started while the workflow is on.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import Input from '@/components/ui/Input.vue'
import ListPager from '@/components/ui/ListPager.vue'
import ListShell from '@/components/ui/ListShell.vue'
import Notice from '@/components/ui/Notice.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import KindTile from '@/components/compute/KindTile.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { KEPT_LIMIT, useWorkflowEvents } from '@/components/compute/starts/events'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { useStartNames } from '@/components/compute/starts/names'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'
import { useNow } from '@/composables/useNow'
import type { TriggerEvent, TriggerKind } from '@/lib/api/automations'
import { hasEvents, keptReason } from '@/lib/automations/listing'
import { featureText } from '@/lib/automations/refusals'
import { mayResume, mayStartKept } from '@/lib/automations/rights'
import { againLead, studioTo } from '@/lib/automations/starting'
import { TRIGGER_NAMES } from '@/lib/automations/words'
import { formatCount } from '@/lib/formatCount'
import { formatBytes, formatDateTime, truncateMiddle } from '@/lib/utils'
import MiddleText from '@/components/compute/starts/MiddleText.vue'
import { Archive, CircleCheck, FileUp, GitBranch, Send } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const automationId = computed(() => String(route.params.automationId ?? ''))
const nodeId = computed(() => (typeof route.query.node === 'string' && route.query.node ? route.query.node : null))
const events = useWorkflowEvents(automationId, nodeId)
const { access, features } = useStartAccess()
const { names, want } = useStartNames()

const automation = computed(() => events.automation.value)
const rights = computed(() => (automation.value ? access(automation.value.group_id) : { write: null, admin: null }))
const flags = computed(() => (automation.value ? features(automation.value.group_id, nodeId.value) : { automations: null, applets: null }))
const canStart = computed(() => Boolean(automation.value && mayStartKept(automation.value, rights.value, flags.value)))
const canResume = computed(() => Boolean(automation.value && mayResume(automation.value, rights.value, flags.value)))
// The other workflows of the group that events start, to go to their events from here.
const hosted = useHostedWorkflows(computed(() => automation.value?.group_id ?? ''))
const others = computed(() => hosted.items.value.filter((entry) => entry.automation_id !== automationId.value && hasEvents(entry.spec)))
const workflowOptions = computed(() => (automation.value ? [{ value: automation.value.automation_id, label: automation.value.name }, ...others.value.map((entry) => ({ value: entry.automation_id, label: entry.name }))] : []))
function showWorkflow(id: string) {
  const next = others.value.find((entry) => entry.automation_id === id)
  if (next) void router.push({ name: 'workflow-events', params: { automationId: next.automation_id }, query: next.host_node ? { node: next.host_node } : {} })
}
const startsOff = computed(() => {
  const found = automation.value ? featureAnswer(automation.value.group_id, nodeId.value)?.features?.automations : null
  return found?.state === 'off' ? featureText('automations', found.reason) : null
})

type Outcome = 'started' | 'skipped' | 'kept'
interface Row { key: string; kind: TriggerKind; event: TriggerEvent | null; resource: string; actor: string | null; outcome: Outcome; reason: string | null; at: string; eventId: string | null; runId: string | null }
const rows = computed<Row[]>(() => [
  ...events.kept.value.map((entry): Row => ({ key: `kept:${entry.event_id}`, kind: entry.kind, event: entry.event, resource: entry.resource, actor: entry.actor, outcome: 'kept', reason: keptReason(entry.reason), at: entry.kept_at, eventId: entry.event_id, runId: null })),
  ...events.runs.value.map((run): Row => ({ key: `run:${run.firing_id}`, kind: run.trigger_kind, event: run.trigger_event, resource: '', actor: null, outcome: run.state === 'skipped' ? 'skipped' : 'started', reason: run.reason, at: run.created_at, eventId: null, runId: run.firing_id })),
].sort((left, right) => right.at.localeCompare(left.at)))
watch(rows, (found) => void want(found.map((row) => row.actor), found.map((row) => (row.event?.kind === 'run_finished' ? row.event.workflow_id : null))))

const ICONS = { data_uploaded: FileUp, applet_submission: Send, run_finished: GitBranch } as const
function what(row: Row): { main: string; sub: string | null } {
  const event = row.event
  if (event?.kind === 'data_uploaded') return { main: `${event.bucket}/${event.key}`, sub: event.size_bytes === null ? 'Size not known' : formatBytes(event.size_bytes) }
  if (event?.kind === 'applet_submission') return { main: `${event.guest ? 'A guest submission' : 'A submission'} to an applet`, sub: `${formatCount(event.files_count)} ${event.files_count === 1 ? 'file' : 'files'}` }
  if (event?.kind === 'run_finished') return { main: `A ${event.status === 'failed' ? 'failed' : 'completed'} run of ${names.workflow?.(event.workflow_id) || `Workflow ${truncateMiddle(event.workflow_id, 10, 6)}`}`, sub: null }
  return { main: row.resource || 'Not stated', sub: null }
}
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)

const OUTCOMES: Array<{ value: Outcome | ''; label: string }> = [{ value: '', label: 'All' }, { value: 'started', label: 'Started a run' }, { value: 'skipped', label: 'Skipped' }, { value: 'kept', label: 'Kept' }]
const outcome = ref<Outcome | ''>('')
const text = ref('')
// The period counts back from now: the last day, week or 30 days.
const SINCE = [{ value: '', label: 'Any time' }, { value: '1', label: 'Last 24 hours' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]
const since = ref('')
const now = useNow(60_000)
const inPeriod = (row: Row) => !since.value || Date.parse(row.at) >= now.value - Number(since.value) * 86_400_000
const found = (row: Row) => {
  const words = text.value.trim().toLowerCase()
  if (!inPeriod(row)) return false
  return !words || [what(row).main, row.actor ? person(row.actor) : '', row.reason ?? '', row.eventId ?? '', row.runId ?? ''].join(' ').toLowerCase().includes(words)
}
const chips = computed(() => OUTCOMES.map((entry) => ({ value: entry.value, label: entry.label, count: rows.value.filter((row) => found(row) && (!entry.value || row.outcome === entry.value)).length })))
const filtered = computed(() => rows.value.filter((row) => found(row) && (!outcome.value || row.outcome === outcome.value)))
const page = ref(1)
const pageSize = ref(10)
watch([outcome, text, since], () => (page.value = 1))
const shown = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

// Only kept events the filters show can be chosen, so Start never acts on rows nobody sees.
const picked = ref<string[]>([])
const shownKept = computed(() => filtered.value.filter((row) => row.outcome === 'kept').map((row) => row.eventId!))
const chosen = computed(() => picked.value.filter((id) => shownKept.value.includes(id)))
function toggle(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((entry) => entry !== id) : [...picked.value, id]
}
function toggleAll(on: boolean) {
  picked.value = on ? [...shownKept.value] : []
}

// One start leads to its run; several lead to the runs of this workflow, as do several skipped ones.
const said = ref<{ ok: boolean; text: string; runId: string | null; skippedId: string | null; many: boolean } | null>(null)
async function startChosen() {
  const result = await events.start(chosen.value)
  const { started, skipped } = result
  said.value = { ok: result.ok && !skipped.length, text: result.text, runId: started.length === 1 ? started[0]!.firing_id : null, skippedId: !started.length && skipped.length === 1 ? skipped[0]!.firing_id : null, many: started.length > 1 || (!started.length && skipped.length > 1) }
  if (result.ok) picked.value = []
}
async function resume() {
  const result = await events.resume()
  said.value = { ...result, runId: null, skippedId: null, many: false }
}
watch(automationId, () => {
  said.value = null
  picked.value = []
})
// Run again of a start an event made opens the launch page while the node keeps that event.
function againOf(runId: string | null) {
  const run = events.runs.value.find((entry) => entry.firing_id === runId)
  const lead = run && automation.value ? againLead(run, automation.value, events.kept.value, rights.value, flags.value, '') : null
  return lead && lead.kind !== 'why' ? lead.to : null
}
// The launch page of the whole workflow for one kept event; it starts nothing until Start is pressed.
const reviewRoute = (eventId: string) => ({ name: 'automation-launch', params: { automationId: automationId.value }, query: { ...(nodeId.value ? { node: nodeId.value } : {}), event: eventId } })
const runsRoute = computed(() => ({ name: 'compute', query: { tab: 'monitor', workflow: automationId.value }, hash: '#monitor-runs' }))
const startRoute = (id: string) => ({ name: 'workflow-start', params: { startId: id }, query: nodeId.value ? { node: nodeId.value } : {} })
</script>

<template>
  <div>
    <PageHeader
      title="Events"
      :description="automation ? `Files, submissions and runs that matched a trigger of ${automation.name}, and what came of each.` : undefined"
      :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' } }, { label: automation?.name ?? 'Workflow', to: automation ? studioTo(automation.automation_id, automation.host_node ?? nodeId) : undefined }, { label: 'Events' }]"
      :docs="{ topic: 'compute-run', section: 'Follow the run' }"
    >
      <template v-if="others.length" #actions>
        <SearchableSelect :model-value="automationId" :options="workflowOptions" label="Workflow" aria-label="Workflow" class="h-8 w-auto max-w-72 text-xs" data-events-workflow @update:model-value="showWorkflow" />
      </template>
    </PageHeader>

    <div class="w-full space-y-4 px-4 py-6 sm:px-6">
      <EmptyState v-if="events.loadState.value === 'missing'" title="No workflow with this ID" description="It may have been deleted, or it is hosted on another node.">
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' }">All workflows</RouterLink></Button>
      </EmptyState>
      <ErrorPanel v-else-if="events.loadState.value === 'error'" :message="events.error.value || 'The events could not be read.'" @retry="events.reload" />
      <template v-else>
        <Notice v-if="said" :tone="said.ok ? 'success' : 'warning'" role="status" data-events-said>
          {{ said.text }}
          <RouterLink v-if="said.runId" :to="startRoute(said.runId)" class="ml-1 text-primary hover:underline">Open the run</RouterLink>
          <RouterLink v-if="said.skippedId" :to="startRoute(said.skippedId)" class="ml-1 text-primary hover:underline">Open the skipped start</RouterLink>
          <RouterLink v-if="said.many" :to="runsRoute" class="ml-1 text-primary hover:underline" data-events-runs>Open the runs</RouterLink>
        </Notice>
        <Notice v-if="automation?.lifecycle === 'paused'" tone="warning" class="flex flex-wrap items-center gap-2">
          <span class="flex-1"><b>{{ automation.name }} is paused.</b> {{ canResume ? 'Resume it to start runs for kept events. Resuming does not start them by itself.' : 'Kept events wait until a member resumes it and starts them.' }}</span>
          <Button v-if="canResume" variant="outline" size="sm" :disabled="Boolean(events.acting.value)" @click="resume">Resume</Button>
        </Notice>
        <Notice v-if="automation?.lifecycle === 'draft' || automation?.lifecycle === 'waiting_for_approval'">Runs start only after a group admin approves {{ automation.name }}.</Notice>
        <Notice v-if="startsOff">{{ startsOff }}</Notice>
        <p v-if="events.kept.value.length >= KEPT_LIMIT" class="text-xs text-muted-foreground">The node lists the newest {{ KEPT_LIMIT }} kept events.</p>

        <ListShell
          :state="events.loadState.value === 'loading' ? 'loading' : rows.length ? 'ready' : 'empty'"
          empty-title="No events yet"
          empty-description="Nothing has matched a trigger of this workflow so far."
        >
          <template #filters>
            <div class="flex flex-wrap items-center gap-3">
              <Input v-model="text" class="h-8 w-full text-xs sm:w-64" placeholder="Find an event" aria-label="Find an event" />
              <FilterChips v-model="outcome" :options="chips" aria-label="Filter events by outcome" />
              <Select v-model="since" :options="SINCE" aria-label="When" class="h-8 w-40 text-xs" data-since />
            </div>
          </template>
          <template #tools>
            <span v-if="chosen.length" class="text-xs text-muted-foreground">{{ formatCount(chosen.length) }} of {{ formatCount(shownKept.length) }} kept events chosen</span>
            <Button v-if="canStart && chosen.length" size="sm" :disabled="Boolean(events.acting.value)" data-start-kept @click="startChosen">Start {{ formatCount(chosen.length) }} {{ chosen.length === 1 ? 'run' : 'runs' }}</Button>
          </template>
          <EmptyState v-if="!filtered.length" compact class="rounded-none border-0 shadow-none" title="No event matches these filters.">
            <Button variant="outline" size="sm" @click="text = ''; outcome = ''; since = ''">Clear filters</Button>
          </EmptyState>
          <div v-else class="overflow-x-auto">
            <table class="data-table data-table-tall">
              <thead>
                <tr>
                  <th v-if="canStart && shownKept.length" class="w-10 pl-5"><input type="checkbox" :checked="chosen.length === shownKept.length" aria-label="Choose every kept event shown" @change="toggleAll(($event.target as HTMLInputElement).checked)" /></th>
                  <th class="hidden w-12 pl-5 pr-0 sm:table-cell">Kind</th>
                  <th class="pl-5">What</th>
                  <th>Outcome</th>
                  <th class="hidden text-right sm:table-cell">When</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in shown" :key="row.key" :data-event-row="row.outcome">
                  <td v-if="canStart && shownKept.length" class="w-10 pl-5">
                    <input v-if="row.eventId" type="checkbox" :checked="picked.includes(row.eventId)" aria-label="Choose this kept event" @change="toggle(row.eventId)" />
                  </td>
                  <td class="hidden w-12 pl-5 pr-0 sm:table-cell"><KindTile :icon="ICONS[row.kind as keyof typeof ICONS] ?? FileUp" tone="aqua" :label="TRIGGER_NAMES[row.kind] ?? 'Event'" /></td>
                  <td class="w-full max-w-0 pl-5 text-[13px]">
                    <MiddleText :text="what(row).main" :tail="22" class="font-mono text-xs text-foreground" />
                    <span v-if="what(row).sub" class="block text-xs text-muted-foreground">{{ what(row).sub }}</span>
                    <span v-if="row.actor" class="block text-xs text-muted-foreground">By {{ person(row.actor) }}</span>
                  </td>
                  <td class="text-[13px] sm:min-w-56">
                    <StatusPill v-if="row.outcome === 'started'" state="Started a run" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
                    <StatusPill v-else-if="row.outcome === 'skipped'" state="Skipped" tone="idle" />
                    <StatusPill v-else state="Kept" tone="idle" :icon="Archive" />
                    <span class="mt-1 block text-xs text-muted-foreground">
                      <template v-if="row.outcome !== 'started'">{{ row.reason || 'No reason was recorded.' }}</template>
                      <RouterLink v-if="row.runId" :to="startRoute(row.runId)" class="ml-1 text-primary hover:underline">{{ row.outcome === 'skipped' ? 'Open the skipped start' : 'Open the run' }}</RouterLink>
                      <RouterLink v-if="againOf(row.runId)" :to="againOf(row.runId)!" class="ml-2 text-primary hover:underline" data-again>{{ row.outcome === 'skipped' ? 'Run now' : 'Run again' }}</RouterLink>
                      <RouterLink v-if="row.eventId && canStart" :to="reviewRoute(row.eventId)" class="ml-1 text-primary hover:underline" data-review>Review and start</RouterLink>
                    </span>
                    <span class="mt-1 block whitespace-nowrap text-xs text-muted-foreground sm:hidden">{{ formatDateTime(row.at) }}</span>
                  </td>
                  <td class="hidden whitespace-nowrap text-right text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(row.at) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <template #footer>
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
              <ListPager v-if="filtered.length > 10" class="w-full px-0 py-0" :page="page" :page-size="pageSize" :total="filtered.length" @update:page="(next: number) => (page = next)" @update:page-size="(size: number) => (pageSize = size)" />
              <span v-else>{{ formatCount(filtered.length) }} of {{ formatCount(rows.length) }} {{ rows.length === 1 ? 'event' : 'events' }}</span>
            </div>
          </template>
        </ListShell>
      </template>
    </div>
  </div>
</template>
