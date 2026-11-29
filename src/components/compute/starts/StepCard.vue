<script setup lang="ts">
// One step of a start: its state, what it did (the workflow run it made, the files it copied and
// where, who decided), what is planned while it has not started, and the decision or answer it waits for.
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Notice from '@/components/ui/Notice.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import type { AutomationRun, AutomationStage, StageRun } from '@/lib/api/automations'
import { folderRoute } from '@/lib/crate/dataIdentity'
import { formatCount } from '@/lib/formatCount'
import { mayResolveStage, stageDecision, type Access, type Features } from '@/lib/automations/rights'
import { stageState } from '@/lib/automations/states'
import { copyFolder, notStarted, stepError, stepKind } from '@/lib/automations/steps'
import { stepSummary, type Names } from '@/lib/automations/words'
import { formatBytes, formatDateTime, truncateMiddle } from '@/lib/utils'
import { Bell, CircleCheck, ClipboardCheck, Copy, Database, GitBranch, ListChecks } from '@lucide/vue'

const props = defineProps<{
  run: AutomationRun
  stage: StageRun
  step: AutomationStage | null
  hostNode: string | null
  access: Access
  features: Features
  nowMs: number
  names: Names
}>()
const emit = defineEmits<{ (e: 'decide', approve: boolean): void; (e: 'resolve'): void }>()

const ICONS = { run: GitBranch, approval: ClipboardCheck, copy: Copy, dataset: Database, notify: Bell } as const
const icon = computed(() => (props.step ? ICONS[props.step.kind] : props.stage.receipt.workflow_run_id ? GitBranch : ListChecks))
const kind = computed(() => stepKind(props.stage, props.step))
const pill = computed(() => stageState(props.stage))
const receipt = computed(() => props.stage.receipt)
const person = (id: string) => props.names.person?.(id) || truncateMiddle(id, 8, 4)
const planned = computed(() => (props.step && notStarted(props.stage) && !['cancelled', 'skipped', 'failed', 'succeeded'].includes(props.run.state) ? stepSummary(props.step, props.names) : null))
const runFolder = computed(() => {
  const step = props.step
  if (step?.kind !== 'run' || props.stage.state !== 'succeeded' || !step.output_bucket) return null
  return { text: `${step.output_bucket}/${step.output_prefix ?? ''}`, to: folderRoute(step.output_bucket, step.output_prefix ?? '', props.run.group_id) }
})
const copied = computed(() => {
  const folder = copyFolder(receipt.value.copied)
  return folder ? { text: `${folder.bucket}/${folder.prefix}`, to: folderRoute(folder.bucket, folder.prefix, props.run.group_id) } : null
})
const waits = computed(() => props.stage.state === 'waiting_for_approval')
const decision = computed(() => stageDecision(props.run, props.stage, props.access, props.features, props.nowMs))
const expired = computed(() => waits.value && Boolean(receipt.value.expires_at) && props.nowMs >= Date.parse(receipt.value.expires_at!))
const message = computed(() => (props.step?.kind === 'approval' ? props.step.message : receipt.value.preview) || 'A group admin decides whether the next steps run.')
// A rejection without a note is said by the pill and "Rejected by" already.
const failure = computed(() => (props.stage.receipt.rejected_by && props.stage.error === 'rejected by approver' ? null : stepError(props.stage)))
const resolvable = computed(() => mayResolveStage(props.run, props.stage, props.access))
const runLink = computed(() => receipt.value.workflow_run_id && {
  name: 'workflow-run',
  params: { runId: receipt.value.workflow_run_id },
  query: props.hostNode ? { node: props.hostNode } : {},
})
</script>

<template>
  <section class="surface px-5 py-4" :data-step="stage.name">
    <header class="flex flex-wrap items-center gap-2">
      <component :is="icon" class="size-4 text-muted-foreground" aria-hidden="true" />
      <h3 class="font-medium">{{ stage.name }}</h3>
      <span v-if="kind" class="text-xs text-muted-foreground">{{ kind }}</span>
      <span class="flex-1" />
      <StatusPill v-if="pill.tone === 'done'" :state="pill.label" :icon="CircleCheck" class="border-transparent bg-status-ok/10 text-status-ok" />
      <StatusPill v-else :state="pill.label" :tone="pill.tone" />
    </header>

    <dl class="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
      <div v-if="stage.started_at"><dt class="text-xs text-muted-foreground">Started</dt><dd>{{ formatDateTime(stage.started_at) }}</dd></div>
      <div v-if="stage.started_at && stage.finished_at"><dt class="text-xs text-muted-foreground">Ended</dt><dd>{{ formatDateTime(stage.finished_at) }}</dd></div>
      <div v-if="step?.kind === 'run'"><dt class="text-xs text-muted-foreground">Runs</dt><dd>{{ names.workflow?.(step.workflow_id) || 'A workflow' }}, version {{ step.version }}</dd></div>
      <div v-if="runLink">
        <dt class="text-xs text-muted-foreground">Workflow run</dt>
        <dd><RouterLink :to="runLink" class="text-primary hover:underline" data-step-run>Open the workflow run</RouterLink></dd>
      </div>
      <div v-if="receipt.workflow_run_id && stage.state === 'succeeded'"><dt class="text-xs text-muted-foreground">Outputs</dt><dd class="tabular-nums">{{ formatCount(receipt.outputs_count) }}</dd></div>
      <div v-if="runFolder" class="min-w-0">
        <dt class="text-xs text-muted-foreground">Written to</dt>
        <dd class="flex min-w-0 items-center gap-1"><RouterLink :to="runFolder.to" class="truncate font-mono text-xs text-primary hover:underline" :title="runFolder.text" data-step-written>{{ truncateMiddle(runFolder.text, 14, 14) }}</RouterLink><CopyButton :value="runFolder.text" label="Copy the results folder" /></dd>
      </div>
      <div v-if="copied" class="min-w-0">
        <dt class="text-xs text-muted-foreground">Copied to</dt>
        <dd class="flex min-w-0 items-center gap-1"><RouterLink :to="copied.to" class="truncate font-mono text-xs text-primary hover:underline" :title="copied.text" data-step-folder>{{ truncateMiddle(copied.text, 14, 14) }}</RouterLink><CopyButton :value="copied.text" label="Copy the folder" /></dd>
      </div>
      <div v-if="receipt.dataset_id">
        <dt class="text-xs text-muted-foreground">Dataset</dt>
        <dd><RouterLink :to="{ name: 'dataset', params: { id: receipt.dataset_id } }" class="text-primary hover:underline">Open the dataset</RouterLink></dd>
      </div>
      <div v-if="receipt.notified !== null"><dt class="text-xs text-muted-foreground">People notified</dt><dd class="tabular-nums">{{ formatCount(receipt.notified) }}</dd></div>
      <div v-if="receipt.approved_by"><dt class="text-xs text-muted-foreground">Approved by</dt><dd>{{ person(receipt.approved_by) }}</dd></div>
      <div v-if="receipt.rejected_by"><dt class="text-xs text-muted-foreground">Rejected by</dt><dd>{{ person(receipt.rejected_by) }}</dd></div>
      <div v-if="stage.attempt > 1"><dt class="text-xs text-muted-foreground">Attempt</dt><dd class="tabular-nums">{{ stage.attempt }}</dd></div>
      <div v-if="planned" class="sm:col-span-2 xl:col-span-4"><dt class="text-xs text-muted-foreground">Planned</dt><dd>{{ planned }}</dd></div>
    </dl>

    <div v-if="waits" class="mt-4 rounded-md border border-border bg-muted/30 px-4 py-3" data-decision>
      <h4 class="flex items-center gap-2 text-sm font-medium"><ClipboardCheck class="size-4" aria-hidden="true" /> Decision</h4>
      <p class="mt-1 text-sm">{{ message }}</p>
      <p class="mt-2 text-xs text-muted-foreground">
        <template v-if="expired">The time to decide passed on {{ formatDateTime(receipt.expires_at!) }}. Nobody can decide it now.</template>
        <template v-else-if="receipt.expires_at">Decide by {{ formatDateTime(receipt.expires_at) }}.</template>
        <template v-else>No time limit.</template>
      </p>
      <div v-if="decision.approve || decision.reject" class="mt-3 flex flex-wrap gap-2">
        <Button v-if="decision.approve" size="sm" @click="emit('decide', true)">Approve</Button>
        <Button v-if="decision.reject" variant="outline" size="sm" @click="emit('decide', false)">Reject</Button>
      </div>
      <p v-else-if="!expired && access.admin !== true" class="mt-2 text-xs text-muted-foreground">An admin of this group decides.</p>
      <p v-else-if="!expired && features.automations !== true" class="mt-2 text-xs text-muted-foreground">Automatic starts are off for this group, so it cannot be approved now.</p>
    </div>

    <template v-if="failure">
      <Notice :tone="stage.state === 'needs_attention' ? 'warning' : 'error'" class="mt-3">{{ failure.text }}</Notice>
      <details v-if="failure.reported" class="mt-2 text-xs text-muted-foreground">
        <summary class="cursor-pointer">What the node reported</summary>
        <p class="mt-1 break-words font-mono">{{ failure.reported }}</p>
      </details>
    </template>

    <div v-if="receipt.copied.length" class="mt-3 overflow-x-auto">
      <table class="data-table">
        <thead><tr><th>Copied from</th><th>Copied to</th><th class="num">Size</th></tr></thead>
        <tbody>
          <tr v-for="file in receipt.copied" :key="file.dest_key + file.dest_version">
            <td class="font-mono text-xs" :title="file.source_key">{{ truncateMiddle(file.source_key, 30, 28) }}</td>
            <td class="font-mono text-xs" :title="`${file.dest_bucket}/${file.dest_key}`">{{ truncateMiddle(`${file.dest_bucket}/${file.dest_key}`, 30, 30) }}</td>
            <td class="num whitespace-nowrap text-xs">{{ formatBytes(file.bytes) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="resolvable" class="mt-3"><Button size="sm" @click="emit('resolve')">Resolve</Button></div>
  </section>
</template>
