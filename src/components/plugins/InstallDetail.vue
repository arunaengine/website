<script setup lang="ts">
// One installed plugin: what it is and may do, its runs, its native work and its event delivery.
// The node that runs the install keeps runs, work and delivery; each tab says when it does not answer.
import { computed, ref, watch } from 'vue'
import { Activity, Briefcase, CircleCheck, Inbox, List, RotateCcw, Settings2, SkipForward, Workflow } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DetailList from '@/components/ui/DetailList.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FilterChips from '@/components/ui/FilterChips.vue'
import IconButton from '@/components/ui/IconButton.vue'
import ListPager from '@/components/ui/ListPager.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Tabs from '@/components/ui/Tabs.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import KindTile from '@/components/compute/KindTile.vue'
import ActionMenu, { type MenuAction } from './ActionMenu.vue'
import RunDialog from './RunDialog.vue'
import StatePill from './StatePill.vue'
import SummaryView from './SummaryView.vue'
import { pluginClient, useLoaded, usePersonName } from './usePlugins'
import { sessionEpoch } from '@/composables/aruna/state'
import { useRouteTab } from '@/composables/useRouteTab'
import { dropJob, getDelivery, getInstall, listRuns, listWork, retryRun, type InstallView, type RunView, type WorkView } from '@/lib/api/plugins'
import { formatCount } from '@/lib/formatCount'
import { belowGroup } from '@/lib/plugins/rules'
import { gapReason, INSTALL_STATES, installKey, refusalText, runState, RUN_CHIPS, slotName, triggerList, triggerWord, uncertain, workKind } from '@/lib/plugins/words'
import { formatDateTime, formatDuration, truncateMiddle } from '@/lib/utils'

const props = defineProps<{ open: boolean; installId: string; group: string; groupName: string; line: string; actions: MenuAction[][]; primary: MenuAction | null; refresh: number }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'act', key: string, install: InstallView): void }>()
const personName = usePersonName()

const tab = useRouteTab(['summary', 'runs', 'work', 'delivery'], 'summary', 'pview')
const runRound = ref(0)
const workRound = ref(0)
const sameInstall = (key: readonly [string, ...unknown[]]) => key[0]
const installKeyed = () => (props.open ? [props.installId, props.refresh] as const : null)
const install = useLoaded(installKeyed, ([id], client) => getInstall(id, client), sameInstall)
const work = useLoaded(() => (props.open && tab.value === 'work' ? [props.installId, props.refresh, workRound.value] as const : null), ([id], client) => listWork(id, client), sameInstall)
// The Work tab reads the runs too while a finished job waits for one, to word that run's state.
const waiting = computed(() => (work.value.value ?? []).some((entry) => entry.waits_for))
const runs = useLoaded(() => (props.open && (tab.value === 'runs' || (tab.value === 'work' && waiting.value)) ? [props.installId, props.refresh, runRound.value] as const : null), ([id], client) => listRuns(id, client), sameInstall)
const delivery = useLoaded(() => (props.open && tab.value === 'delivery' ? [props.installId, props.refresh] as const : null), ([id], client) => getDelivery(id, client), sameInstall)
const view = computed(() => install.value.value)
const state = computed(() => (view.value ? INSTALL_STATES[installKey(view.value)] : null))

const facts = computed(() => {
  const found = view.value
  if (!found) return []
  const rows = [
    { label: 'Version', value: found.version },
    { key: 'node', label: 'Runs on', value: found.receiver },
    { key: 'account', label: 'Account ID', value: truncateMiddle(found.account, 10, 8), mono: true },
    { label: 'Active since', value: found.active_since_ms ? formatDateTime(found.active_since_ms) : 'Not active yet' },
    { label: 'Granted by', value: personName(found.granted_by) },
    { label: 'Revision', value: String(found.revision) },
  ]
  if (found.webhook) rows.push({ key: 'webhook', label: 'Webhook path', value: found.webhook, mono: true })
  return rows
})
const settings = computed(() => Object.entries(view.value?.settings ?? {}).map(([key, value]) => ({ label: slotName(key), value: value === '' || value === null ? 'Not set' : String(value) })))

// ---- Runs: newest first, with state chips once there are more than ten; page and chip stay after an action.
const chip = ref('')
const page = ref(1)
const size = ref(10)
watch(() => props.installId, () => {
  chip.value = ''
  page.value = 1
})
const allRuns = computed(() => [...(runs.value.value ?? [])].reverse())
const many = computed(() => allRuns.value.length > 10)
const shownRuns = computed(() => allRuns.value.filter((run) => !many.value || !chip.value || run.state === chip.value))
const pageRuns = computed(() => (shownRuns.value.length > 10 ? shownRuns.value.slice((page.value - 1) * size.value, page.value * size.value) : shownRuns.value))
const chips = computed(() => [{ value: '', label: 'All', count: allRuns.value.length }, ...RUN_CHIPS.filter((key) => key === chip.value || allRuns.value.some((run) => run.state === key)).map((key) => ({ value: key, label: runState(key).label, count: allRuns.value.filter((run) => run.state === key).length }))])
watch(shownRuns, (list) => {
  const last = Math.max(1, Math.ceil(list.length / size.value))
  if (list.length && page.value > last) page.value = last
})

const paneNote = ref<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null)
watch([tab, () => props.installId], () => (paneNote.value = null))
const openRun = ref('')
const runOpen = ref(false)
const skipping = ref<WorkView | null>(null)
const busy = ref(false)

function showRun(id: string) {
  openRun.value = id
  runOpen.value = true
}

async function retry(run: RunView) {
  if (busy.value) return
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    await retryRun(props.installId, run.id, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    paneNote.value = { tone: 'success', text: 'Queued the run again. It makes the same calls in the same order.' }
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    paneNote.value = uncertain(cause) ? { tone: 'warning', text: 'The node did not confirm the retry. The runs show whether it was queued.' } : { tone: 'error', text: refusalText(cause) }
  } finally {
    busy.value = false
    runRound.value++
    workRound.value++
  }
}

async function skip() {
  const target = skipping.value
  if (!target || busy.value) return
  busy.value = true
  const epoch = sessionEpoch.value
  try {
    await dropJob(props.installId, target.job ?? target.id, await pluginClient())
    if (epoch !== sessionEpoch.value) return
    paneNote.value = { tone: 'success', text: 'Skipped the follow-up run of this job.' }
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    paneNote.value = uncertain(cause) ? { tone: 'warning', text: 'The node did not confirm the skip. The work shows where it stands.' } : { tone: 'error', text: refusalText(cause) }
  } finally {
    busy.value = false
    skipping.value = null
    workRound.value++
  }
}

// The node keeps the runs of a plugin it removes to be read; none runs again (plugin_runs.rs retry).
const removing = computed(() => view.value?.status === 'removing')
const mayRetry = (run: RunView) => !removing.value && (run.state === 'failed' || run.state === 'cancelled')

function runActions(run: RunView): MenuAction[][] {
  const more: MenuAction[] = []
  if (run.state === 'needs-attention') more.push({ key: 'resolve', label: 'Resolve', icon: CircleCheck })
  if (mayRetry(run)) more.push({ key: 'retry', label: 'Retry', icon: RotateCcw })
  return [[{ key: 'details', label: 'Details', icon: List }], more]
}

function pickRun(run: RunView, key: string) {
  if (key === 'retry') void retry(run)
  else showRun(run.id)
}

function runDone(tone: 'success' | 'warning' | 'error', text: string) {
  paneNote.value = { tone, text }
  runRound.value++
  workRound.value++
}

/** The line of a finished job whose follow-up run waits, around the ID of the run it waits for. */
function waitWords(runId: string): { before: string; after: string } {
  const found = runs.value.value?.find((run) => run.id === runId)
  switch (found?.state) {
    case 'needs-attention':
      return { before: 'Its job finished, but run', after: ' needs attention, so the follow-up run waits. Resolve that run, or skip the follow-up.' }
    case 'failed':
    case 'cancelled':
      return { before: 'Its job finished, but run', after: ` did not succeed, so the follow-up run waits. ${removing.value ? 'The plugin is being removed, so no run starts again.' : 'Retry that run, or skip the follow-up.'}` }
    case 'queued':
    case 'running':
      return { before: 'Its job finished. Run', after: ` ${found.state === 'queued' ? 'is queued again' : 'runs again'}, and the follow-up run waits for it. You can still skip the follow-up.` }
    case 'succeeded':
      return { before: 'Its job finished. Run', after: ' is completed, so the follow-up run can run now. You can still skip the follow-up.' }
    default:
      return { before: 'Its job finished, and the follow-up run waits for run', after: '. Open that run, or skip the follow-up.' }
  }
}

const unreadable = (error: string) => `${error} The node that runs this plugin keeps its runs, work and delivery.`
const headerActions = computed(() => props.actions.map((group) => group.filter((action) => action.key !== props.primary?.key)))
</script>

<template>
  <DetailDialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <template #header>
      <h2 class="text-base font-semibold text-foreground">{{ view?.summary.title || view?.plugin || 'Plugin' }}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">{{ view ? `${view.plugin} in ${groupName}` : 'Reading the install' }}</p>
      <StatePill v-if="state" :word="state" class="mt-2" />
    </template>
    <template v-if="view && headerActions.some((group) => group.length)" #actions>
      <ActionMenu :name="view.summary.title || view.plugin" :groups="headerActions" @pick="(key) => emit('act', key, view!)" />
    </template>

    <SectionSkeleton v-if="install.state.value === 'loading' && !view" :lines="5" :header="false" />
    <ErrorPanel v-else-if="install.state.value === 'error'" :message="install.error.value" @retry="install.reload" />
    <Tabs v-else-if="view" v-model="tab">
      <TabsList>
        <TabsTrigger value="summary" :icon="List">Summary</TabsTrigger>
        <TabsTrigger value="runs" :icon="Workflow">Runs</TabsTrigger>
        <TabsTrigger value="work" :icon="Briefcase">Work</TabsTrigger>
        <TabsTrigger value="delivery" :icon="Activity">Delivery</TabsTrigger>
      </TabsList>

      <TabsContent value="summary" class="mt-5 space-y-5">
        <Notice v-if="line" :tone="view.status === 'active' ? 'info' : 'warning'">{{ line }}</Notice>
        <DetailList :items="facts" class="lg:grid-cols-3">
          <template #node><NodeLabel :node-id="view.receiver" /></template>
          <template #account><span :title="view.account">{{ truncateMiddle(view.account, 10, 8) }}</span><CopyButton :value="view.account" label="Copy the account ID" class="ml-1" /></template>
          <template #webhook><span class="break-all">{{ view.webhook }}</span><CopyButton :value="view.webhook ?? ''" label="Copy the webhook path" class="ml-1" /></template>
        </DetailList>
        <section v-if="settings.length" class="space-y-2" aria-label="Settings">
          <h3 class="flex items-center gap-1.5 text-sm font-semibold"><Settings2 class="size-4 text-muted-foreground" aria-hidden="true" />Settings</h3>
          <DetailList :items="settings" class="lg:grid-cols-3" />
        </section>
        <SummaryView :summary="view.summary" :group="group" :group-name="groupName" />
      </TabsContent>

      <TabsContent value="runs" class="mt-5 space-y-3">
        <Notice v-if="paneNote" :tone="paneNote.tone">{{ paneNote.text }}</Notice>
        <SectionSkeleton v-if="runs.state.value === 'loading' && !runs.value.value" :lines="4" :header="false" />
        <ErrorPanel v-else-if="runs.state.value === 'error'" :message="unreadable(runs.error.value)" @retry="runs.reload" />
        <EmptyState :icon="Workflow" v-else-if="!allRuns.length" title="No runs yet" :description="`Runs appear here ${view.summary.triggers.length === 1 && view.summary.triggers[0] === 'manual' ? 'when someone starts one by hand' : triggerList(view.summary.triggers).toLowerCase()}.`" />
        <div v-else class="surface overflow-hidden">
          <div v-if="many" class="border-b border-border-subtle px-4 py-2.5"><FilterChips v-model="chip" :options="chips" aria-label="Filter runs by state" @update:model-value="page = 1" /></div>
          <table class="data-table data-table-tall">
            <thead><tr><th class="hidden w-12 pl-4 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th><th class="pl-4">Run</th><th>State</th><th class="hidden sm:table-cell">Started</th><th class="hidden whitespace-nowrap text-right sm:table-cell">Attempts</th><th class="text-right"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              <tr v-for="run in pageRuns" :key="run.id" :data-run="run.id">
                <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="Workflow" :tone="run.state === 'cancelled' ? 'muted' : 'neutral'" label="Run" /></td>
                <td class="w-full max-w-0 pl-4">
                  <button type="button" class="block truncate text-left font-medium text-foreground hover:underline" @click="showRun(run.id)">{{ triggerWord(run.event?.kind ?? run.trigger) }}</button>
                  <p class="truncate font-mono text-xs text-muted-foreground">{{ truncateMiddle(run.id, 6, 4) }}</p>
                  <p v-if="run.message" class="truncate text-xs text-muted-foreground" :title="run.message">{{ run.message }}</p>
                </td>
                <td class="whitespace-nowrap"><StatePill :word="runState(run.state)" /></td>
                <td class="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(run.created_ms) }}</td>
                <td class="hidden text-right text-xs tabular-nums sm:table-cell">{{ run.attempts }}</td>
                <td class="whitespace-nowrap pr-3 text-right">
                  <IconButton v-if="run.state === 'needs-attention'" label="Resolve" @click="showRun(run.id)"><CircleCheck class="size-4" /></IconButton>
                  <IconButton v-else-if="mayRetry(run)" label="Retry" :disabled="busy" @click="retry(run)"><RotateCcw class="size-4" /></IconButton>
                  <ActionMenu :name="`run ${truncateMiddle(run.id, 6, 4)}`" :groups="runActions(run)" @pick="(key) => pickRun(run, key)" />
                </td>
              </tr>
              <tr v-if="!pageRuns.length"><td colspan="6" class="py-6 text-center text-xs text-muted-foreground">No run in this state.</td></tr>
            </tbody>
          </table>
          <div v-if="shownRuns.length > 10" class="border-t border-border-subtle px-4 py-2"><ListPager v-model:page="page" v-model:page-size="size" :total="shownRuns.length" /></div>
        </div>
      </TabsContent>

      <TabsContent value="work" class="mt-5 space-y-3">
        <Notice v-if="paneNote" :tone="paneNote.tone">{{ paneNote.text }}</Notice>
        <SectionSkeleton v-if="work.state.value === 'loading' && !work.value.value" :lines="3" :header="false" />
        <ErrorPanel v-else-if="work.state.value === 'error'" :message="unreadable(work.error.value)" @retry="work.reload" />
        <EmptyState :icon="Briefcase" v-else-if="!(work.value.value ?? []).length" title="No work yet" />
        <template v-else>
          <p class="text-xs text-muted-foreground">Copies, transfers and container tasks the plugin started. Their arguments and answers stay hidden.</p>
          <div class="surface overflow-hidden">
            <table class="data-table data-table-tall">
              <thead><tr><th class="hidden w-12 pl-4 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th><th class="pl-4">Work</th><th>State</th><th class="hidden md:table-cell">Writes to</th><th class="hidden sm:table-cell">Started</th><th class="text-right"><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                <tr v-for="entry in work.value.value ?? []" :key="entry.id" :data-work="entry.id">
                  <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="Briefcase" :tone="entry.state === 'cancelled' ? 'muted' : 'neutral'" label="Work" /></td>
                  <td class="w-full max-w-0 pl-4">
                    <p class="font-medium text-foreground">{{ workKind(entry.kind) }}</p>
                    <p class="truncate font-mono text-xs text-muted-foreground">{{ truncateMiddle(entry.id, 6, 4) }}</p>
                    <p v-if="entry.waits_for" class="text-xs text-muted-foreground" data-waits>
                      {{ waitWords(entry.waits_for).before }}
                      <button type="button" class="font-mono text-primary hover:underline" :title="`Open run ${entry.waits_for}`" @click="showRun(entry.waits_for)">{{ truncateMiddle(entry.waits_for, 6, 4) }}</button>{{ waitWords(entry.waits_for).after }}
                    </p>
                  </td>
                  <td class="whitespace-nowrap"><StatePill :word="runState(entry.state)" /></td>
                  <td class="hidden whitespace-nowrap font-mono text-xs md:table-cell" :title="entry.target ?? undefined">{{ entry.target ? truncateMiddle(belowGroup(entry.target, group), 14, 18) : 'Not stated' }}</td>
                  <td class="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(entry.created_ms) }}</td>
                  <td class="whitespace-nowrap pr-3 text-right">
                    <ActionMenu :name="`work ${truncateMiddle(entry.id, 6, 4)}`" :groups="[[{ key: 'run', label: 'Open the run', icon: Workflow }], entry.waits_for ? [{ key: 'skip', label: 'Skip the follow-up run', icon: SkipForward }] : []]" @pick="(key) => (key === 'skip' ? (skipping = entry) : showRun(entry.run))" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </TabsContent>

      <TabsContent value="delivery" class="mt-5 space-y-4">
        <SectionSkeleton v-if="delivery.state.value === 'loading' && !delivery.value.value" :lines="3" :header="false" />
        <ErrorPanel v-else-if="delivery.state.value === 'error'" :message="unreadable(delivery.error.value)" @retry="delivery.reload" />
        <template v-else-if="delivery.value.value">
          <DetailList
            class="lg:grid-cols-3"
            :items="[
              { label: 'Events waiting', value: formatCount(delivery.value.value.waiting) },
              { label: 'Oldest waits for', value: delivery.value.value.oldest_age_ms == null ? 'Nothing waits' : formatDuration(delivery.value.value.oldest_age_ms) },
              { label: 'Replay note', value: delivery.value.value.note || 'None' },
            ]"
          />
          <h3 class="flex items-center gap-1.5 text-sm font-semibold"><Inbox class="size-4 text-muted-foreground" aria-hidden="true" />Events not delivered</h3>
          <div v-if="delivery.value.value.gaps.length" class="surface overflow-hidden">
            <table class="data-table">
              <thead><tr><th class="hidden w-12 pl-4 pr-0 sm:table-cell"><span class="sr-only">Kind</span></th><th class="pl-4">Event</th><th>Why</th><th class="text-right">Events</th><th class="hidden sm:table-cell">From</th><th class="hidden sm:table-cell">To</th></tr></thead>
              <tbody>
                <tr v-for="(gap, index) in delivery.value.value.gaps" :key="index">
                  <td class="hidden w-12 pl-4 pr-0 sm:table-cell"><KindTile :icon="Inbox" label="Event" /></td>
                  <td class="pl-4">{{ triggerWord(gap.kind) }}</td>
                  <td class="text-xs">{{ gapReason(gap.reason) }}</td>
                  <td class="text-right text-xs tabular-nums">{{ gap.unknown ? 'At least ' : '' }}{{ formatCount(gap.count) }}</td>
                  <td class="hidden text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(gap.earliest_ms) }}</td>
                  <td class="hidden text-xs text-muted-foreground sm:table-cell">{{ formatDateTime(gap.latest_ms) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="text-xs text-muted-foreground">{{ delivery.value.value.gaps.length ? 'These events will not run. Counts are summed over the nodes that reported them.' : 'Every event was delivered.' }}</p>
        </template>
      </TabsContent>
    </Tabs>

    <template #footer>
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" @click="emit('update:open', false)">Close</Button>
        <Button v-if="view && primary" size="sm" @click="emit('act', primary.key, view)"><component :is="primary.icon" class="size-3.5" /> {{ primary.label }}</Button>
      </div>
    </template>
  </DetailDialog>
  <RunDialog v-model:open="runOpen" :install-id="installId" :run-id="openRun" :removing="removing" @done="runDone" />
  <ConfirmDialog
    :open="Boolean(skipping)"
    title="Skip the follow-up run"
    description="When a job finishes, the plugin runs once more to handle it. This skips that run for this job. It cannot be undone."
    confirm-label="Skip"
    typed="skip"
    :busy="busy"
    @update:open="(value: boolean) => !value && (skipping = null)"
    @confirm="skip"
  />
</template>
