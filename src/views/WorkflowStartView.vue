<script setup lang="ts">
// The run page of one start of a workflow (GET /compute/automation-runs/{id} on the hosting node,
// `?node=`): what started it, the conditions checked, each step with its receipts and what is
// planned, the decisions made, and Cancel, Resume, Approve, Reject and Resolve as the node allows.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import StepCard from '@/components/compute/starts/StepCard.vue'
import StepDialog, { type StepAsk } from '@/components/compute/starts/StepDialog.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useKeptEvents } from '@/components/compute/starts/kept'
import { useStartNames } from '@/components/compute/starts/names'
import { useStartRun, type RunChange } from '@/components/compute/starts/run'
import { givenValues, useValueSchemas } from '@/components/compute/starts/values'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'
import { useAruna } from '@/composables/useAruna'
import { useNow } from '@/composables/useNow'
import { folderRoute } from '@/lib/crate/dataIdentity'
import { fromEvent } from '@/lib/automations/listing'
import { featureText } from '@/lib/automations/refusals'
import { mayCancelRun, mayResumeRun } from '@/lib/automations/rights'
import { againLead, studioTo } from '@/lib/automations/starting'
import { runRejected, runState } from '@/lib/automations/states'
import { copyFolder, runSteps, stepOf } from '@/lib/automations/steps'
import { checkResult, SKIPPED_NOTE, startedText, TRIGGER_NAMES } from '@/lib/automations/words'
import { formatDateTime, truncateMiddle } from '@/lib/utils'
import { CircleCheck, Filter, ListOrdered, Stamp } from '@lucide/vue'

const route = useRoute()
const runId = computed(() => String(route.params.startId ?? ''))
const nodeId = computed(() => (typeof route.query.node === 'string' && route.query.node ? route.query.node : null))
const start = useStartRun(runId, nodeId)
const { access, features } = useStartAccess()
const { names, want } = useStartNames()
const now = useNow(30_000)

const run = computed(() => start.run.value)
const automation = computed(() => start.automation.value)
const steps = computed(() => (run.value ? runSteps(run.value, automation.value) : null))
const shortId = computed(() => truncateMiddle(runId.value, 10, 6))
const title = computed(() => automation.value?.name ?? (start.automationGone.value ? 'Deleted workflow' : 'Workflow run'))
const rights = computed(() => (run.value ? access(run.value.group_id) : { write: null, admin: null }))
const flags = computed(() => (run.value ? features(run.value.group_id, nodeId.value) : { automations: null, applets: null }))
const pill = computed(() => (run.value ? runState(run.value) : null))
const cancellable = computed(() => Boolean(run.value && mayCancelRun(run.value, rights.value)))
const resumable = computed(() => Boolean(run.value && mayResumeRun(run.value, rights.value, flags.value)))
const schedule = computed(() => automation.value?.spec.triggers.find((trigger) => trigger.kind === 'schedule'))
const started = computed(() => (run.value ? startedText(run.value, new Date(now.value), names, schedule.value) : ''))
// What a start by hand was asked to process, labeled as the launch page labels it.
const valueSchemas = useValueSchemas()
watch(automation, (found) => found && void valueSchemas.read(found.spec), { immediate: true })
const given = computed(() => (run.value ? givenValues(run.value, automation.value?.spec ?? null, valueSchemas.schemas.value) : []))
const hasConditions = computed(() => Boolean(steps.value && automation.value?.spec.conditions.items.length))
// Run again leads to a launch page by the one rule of every page; an event start needs its kept event.
const { myGroups } = useAruna()
const kept = useKeptEvents(computed(() => run.value?.automation_id ?? null), nodeId, computed(() => Boolean(run.value && fromEvent(run.value))))
const again = computed(() => {
  if (!run.value || (!automation.value && !start.automationGone.value)) return null
  const group = myGroups.value.find((entry) => entry.id === run.value!.group_id)?.name ?? 'this group'
  return againLead(run.value, automation.value, kept.value, rights.value, flags.value, group)
})
const startsOff = computed(() => {
  const found = run.value ? featureAnswer(run.value.group_id, nodeId.value)?.features?.automations : null
  return found?.state === 'off' ? featureText('automations', found.reason) : null
})

watch(run, (found) => {
  if (!found) return
  const event = found.trigger_event
  void want(
    [event?.kind === 'manual' ? event.actor : null, ...found.stages.flatMap((stage) => [stage.receipt.approved_by, stage.receipt.rejected_by]), ...found.resolutions.map((entry) => entry.actor)],
    [event?.kind === 'run_finished' ? event.workflow_id : null, ...(automation.value?.spec.stages ?? []).map((stage) => (stage.kind === 'run' ? stage.workflow_id : null))],
  )
}, { immediate: true })
watch(automation, (found) => void want([], (found?.spec.stages ?? []).map((stage) => (stage.kind === 'run' ? stage.workflow_id : null))))

// One answer line above the page: what a change did, or why it did not.
const said = ref<{ ok: boolean; text: string } | null>(null)
const cancelOpen = ref(false)
// An answer about the run shown before the route moved on is dropped.
async function changeShown(what: RunChange) {
  const asked = runId.value
  const result = await start.change(what)
  return asked === runId.value ? result : null
}
async function cancel() {
  said.value = await changeShown({ kind: 'cancel' })
  cancelOpen.value = false
}
async function resume() {
  said.value = await changeShown({ kind: 'resume' })
}

const asking = ref<{ ask: StepAsk; stage: string } | null>(null)
const askError = ref<string | null>(null)
function ask(stage: string, what: StepAsk) {
  askError.value = null
  asking.value = { ask: what, stage }
}
async function answer(reply: { done: boolean; note: string }) {
  const open = asking.value
  if (!open) return
  const result = open.ask === 'resolve'
    ? await changeShown({ kind: 'resolve', stage: open.stage, done: reply.done, note: reply.note })
    : await changeShown({ kind: 'decide', stage: open.stage, approve: open.ask === 'approve', note: reply.note })
  if (!result) return
  if (!result.ok) {
    askError.value = result.text
    return
  }
  asking.value = null
  said.value = result
}
// A notification can open another run in this same view; what was said or asked about the last one goes.
watch(runId, () => {
  said.value = null
  askError.value = null
  asking.value = null
  cancelOpen.value = false
})
const askTarget = computed(() => {
  const stage = run.value?.stages.find((entry) => entry.name === asking.value?.stage)
  const folder = stage ? copyFolder(stage.receipt.copied) : null
  return folder && run.value ? { text: `${folder.bucket}/${folder.prefix}`, to: folderRoute(folder.bucket, folder.prefix, run.value.group_id, nodeId.value) } : null
})
const resolutionWord = (stage: string, done: boolean) => (stepOf({ name: stage }, steps.value)?.kind === 'approval' ? (done ? 'Approved' : 'Rejected') : done ? 'It happened' : 'It did not happen')
const person = (id: string) => names.person?.(id) || truncateMiddle(id, 8, 4)
</script>

<template>
  <div>
    <PageHeader :title="title" :crumbs="[{ label: 'Runs', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' } }, { label: `Run ${shortId}` }]" :docs="{ topic: 'compute-run', section: 'Follow the run' }">
      <template v-if="run" #actions>
        <div class="flex flex-nowrap items-center gap-2">
          <Button v-if="cancellable" variant="outline" size="sm" :disabled="Boolean(start.acting.value)" @click="cancelOpen = true">Cancel run</Button>
          <Button v-if="resumable" size="sm" :disabled="Boolean(start.acting.value)" @click="resume">Resume</Button>
          <Button v-if="again && again.kind !== 'why'" :variant="resumable ? 'outline' : 'default'" size="sm" as-child data-run-again>
            <RouterLink :to="again.to">{{ run.state === 'skipped' ? 'Run now' : 'Run again' }}</RouterLink>
          </Button>
        </div>
      </template>
    </PageHeader>

    <div class="w-full space-y-5 px-4 py-6 sm:px-6">
      <SectionSkeleton v-if="start.loadState.value === 'loading'" />
      <EmptyState v-else-if="start.loadState.value === 'missing'" title="No run with this ID" description="It may belong to a group you cannot read, or to another node.">
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-runs' }">All runs</RouterLink></Button>
      </EmptyState>
      <ErrorPanel v-else-if="start.loadState.value === 'error'" :message="start.error.value || 'The run could not be read.'" @retry="start.reload" />
      <template v-else-if="run && pill">
        <Notice v-if="said" :tone="said.ok ? 'success' : 'error'" role="status" data-start-said>{{ said.text }}</Notice>

        <section class="surface flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 text-sm" aria-label="Summary">
          <StatusPill v-if="pill.tone === 'done'" :state="pill.label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
          <StatusPill v-else :state="pill.label" :tone="pill.tone" />
          <span v-if="automation" class="flex items-center gap-1.5">
            <span class="text-muted-foreground">Workflow</span>
            <RouterLink :to="studioTo(automation.automation_id, automation.host_node ?? nodeId)" class="text-primary hover:underline">{{ automation.name }}</RouterLink>
          </span>
          <span class="flex flex-wrap items-center gap-1.5"><span class="text-muted-foreground">Started because</span> {{ started }}</span>
          <span v-for="value in given" :key="value.key" class="flex items-center gap-1.5" :data-value="value.key"><span class="text-muted-foreground">{{ value.label }}</span> <span :title="value.value">{{ truncateMiddle(value.value, 24, 20) }}</span></span>
          <span class="flex items-center gap-1.5"><span class="text-muted-foreground">Trigger</span> {{ TRIGGER_NAMES[run.trigger_kind] ?? 'Not stated' }}</span>
          <span class="flex items-center gap-1.5"><span class="text-muted-foreground">Created</span> {{ formatDateTime(run.created_at) }}</span>
          <span v-if="run.state !== 'skipped'" class="flex items-center gap-1.5"><span class="text-muted-foreground">Ended</span> {{ run.finished_at ? formatDateTime(run.finished_at) : 'Not yet' }}</span>
          <span v-if="run.attempt > 1" class="flex items-center gap-1.5"><span class="text-muted-foreground">Attempt</span> <span class="tabular-nums">{{ run.attempt }}</span></span>
          <span class="flex items-center gap-1.5"><span class="text-muted-foreground">Run ID</span> <span class="font-mono text-xs" :title="run.firing_id">{{ shortId }}</span><CopyButton :value="run.firing_id" label="Copy the run ID" /></span>
        </section>

        <Notice v-if="run.state === 'skipped'">{{ SKIPPED_NOTE }}</Notice>
        <Notice v-if="start.automationGone.value">This workflow was deleted. The page shows what the run recorded.</Notice>
        <Notice v-else-if="automation && !steps && run.state !== 'skipped'" data-revision-note>This workflow changed since this run started, so the steps show only what the run recorded.</Notice>
        <Notice v-if="resumable && runRejected(run)">A group admin rejected a step. Resume asks for the decision again.</Notice>
        <Notice v-else-if="resumable">Resume starts the failed steps again. Completed steps keep their receipts and do not run twice.</Notice>
        <Notice v-else-if="run.state === 'failed' && run.stages.some((stage) => stage.state === 'needs_attention')">Resolve every step that needs attention before you resume.</Notice>
        <Notice v-if="run.state === 'cancelling'">Stopping. The node asked the running workflow runs to stop and waits for their answer.</Notice>
        <Notice v-if="startsOff">{{ startsOff }}</Notice>
        <Notice v-else-if="again?.kind === 'why' && rights.write" data-again-why>{{ again.text }}</Notice>

        <section>
          <SectionHeading title="Conditions" :icon="Filter" />
          <div class="surface px-5 py-4 text-sm">
            <ul v-if="run.conditions_checked.length" class="space-y-2" data-conditions>
              <li v-for="(check, index) in run.conditions_checked" :key="index" class="flex flex-wrap gap-x-3">
                <span class="font-medium">{{ check.text }}</span>
                <span :class="check.held ? 'text-muted-foreground' : 'text-status-failed'">{{ checkResult(check) }}</span>
              </li>
            </ul>
            <p v-else class="text-muted-foreground">{{ hasConditions ? 'The node did not record which conditions it checked for this run.' : steps ? 'This workflow has no conditions, so every start goes ahead.' : 'The node recorded no conditions for this start.' }}</p>
          </div>
        </section>

        <section v-if="run.state !== 'skipped'">
          <SectionHeading title="Steps" :icon="ListOrdered" />
          <p v-if="!run.stages.length" class="surface px-5 py-4 text-sm text-muted-foreground">The node recorded no steps for this run.</p>
          <div class="space-y-3">
            <StepCard
              v-for="stage in run.stages"
              :key="stage.name"
              :run="run"
              :stage="stage"
              :step="stepOf(stage, steps)"
              :host-node="nodeId"
              :access="rights"
              :features="flags"
              :now-ms="now"
              :names="names"
              @decide="(approve: boolean) => ask(stage.name, approve ? 'approve' : 'reject')"
              @resolve="ask(stage.name, 'resolve')"
            />
          </div>
        </section>

        <section v-if="run.resolutions.length">
          <SectionHeading title="Decisions" :icon="Stamp" :count="String(run.resolutions.length)" />
          <div class="surface overflow-x-auto">
            <table class="data-table">
              <thead><tr><th class="pl-5">Step</th><th>Decision</th><th class="hidden sm:table-cell">By</th><th>Note</th><th class="hidden pr-5 sm:table-cell">When</th></tr></thead>
              <tbody>
                <tr v-for="(entry, index) in run.resolutions" :key="index">
                  <td class="pl-5 text-[13px]">{{ entry.stage }}</td>
                  <td class="text-[13px]">
                    {{ resolutionWord(entry.stage, entry.done) }}
                    <span class="block text-xs text-muted-foreground sm:hidden">By {{ person(entry.actor) }}, {{ formatDateTime(entry.at) }}</span>
                  </td>
                  <td class="hidden text-[13px] sm:table-cell">{{ person(entry.actor) }}</td>
                  <td class="text-[13px]"><span v-if="entry.note">{{ entry.note }}</span><span v-else class="text-muted-foreground">No note</span></td>
                  <td class="hidden whitespace-nowrap pr-5 text-[13px] sm:table-cell">{{ formatDateTime(entry.at) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </div>

    <ConfirmDialog
      :open="cancelOpen"
      title="Cancel this run?"
      description="Steps not started yet do not run. Running workflow runs are asked to stop. Completed steps keep their receipts."
      confirm-label="Cancel run"
      :busy="start.acting.value === 'cancel'"
      @update:open="(open: boolean) => (cancelOpen = open)"
      @confirm="cancel"
    />
    <StepDialog
      v-if="asking"
      :open="Boolean(asking)"
      :ask="asking.ask"
      :stage="asking.stage"
      :busy="Boolean(start.acting.value)"
      :error="askError"
      :target="askTarget"
      @update:open="(open: boolean) => { if (!open) asking = null }"
      @submit="answer"
    />
  </div>
</template>
