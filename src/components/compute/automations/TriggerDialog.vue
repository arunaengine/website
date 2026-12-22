<script setup lang="ts">
// The form of one trigger: what starts the workflow, with the fields its kind needs and the
// sentence it makes. Add refuses until the needed fields are set; nothing is filled in by itself.
import { computed, ref, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import BucketField from '@/components/compute/workflows/BucketField.vue'
import type { AutomationTrigger, TriggerKind, Weekday } from '@/lib/api/automations'
import type { StartField } from '@/lib/automations/starting'
import { triggerProblem } from '@/lib/automations/plan'
import { DAY_NAMES, DAYS, TRIGGER_LINES, TRIGGER_NAMES, triggerSummary } from '@/lib/automations/words'
import { numberOf, ownZone, plainCopy, zoneOptions } from './fields'
import { TRIGGER_ICONS } from './icons'
import PartDialog from './PartDialog.vue'

const props = defineProps<{
  open: boolean
  kind: TriggerKind
  /** The stored trigger when it is changed; null adds a new one. */
  trigger: AutomationTrigger | null
  editable: boolean
  groupId: string
  /** The node that holds a bucket of the group, when known. */
  nodeOf: (bucket: string) => string | null
  workflows: ReadonlyArray<{ id: string; name: string }>
  /** Whether input from outside the group is taken (scope.allow_outside_input). */
  outside: boolean
  removable: boolean
  now: Date
  /** What a start by hand asks for, from the `{{trigger.<key>}}` values of the steps. */
  prompts?: readonly StartField[]
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'bucket', choice: { bucket: string; nodeId: string; groupId: string }): void
  (e: 'apply', trigger: AutomationTrigger, outside: boolean): void
  (e: 'remove'): void
}>()

function blank(kind: TriggerKind): AutomationTrigger {
  switch (kind) {
    case 'manual': return { kind }
    case 'data_uploaded': return { kind, bucket: '', prefix: '' }
    case 'run_finished': return { kind, workflow_id: '' }
    case 'applet_submission': return { kind }
    case 'schedule': return { kind, every: 'day', at: '', zone: ownZone() }
  }
}

const draft = ref<AutomationTrigger>(blank(props.kind))
const outsideDraft = ref(false)
const tried = ref(false)
watch(() => [props.open, props.kind, props.trigger] as const, ([open]) => {
  if (!open) return
  draft.value = props.trigger ? plainCopy(props.trigger) : blank(props.kind)
  outsideDraft.value = props.outside
  tried.value = false
}, { immediate: true })

const problem = computed(() => triggerProblem(draft.value))
// A missing time or day is named next to its field, so the form says it once.
const missing = computed(() => {
  const value = draft.value
  if (!tried.value || value.kind !== 'schedule') return { at: null, days: null }
  return { at: value.at ? null : 'Choose a time.', days: value.every === 'week' && !value.days?.length ? 'Choose at least one day.' : null }
})
const sentence = computed(() => (problem.value ? 'Fill in the fields to see the sentence.' : `${triggerSummary(draft.value, props.now, { workflow: (id) => props.workflows.find((entry) => entry.id === id)?.name })}.`))
const workflowOptions = computed(() => [{ value: '', label: 'Choose a workflow' }, ...props.workflows.map((entry) => ({ value: entry.id, label: entry.name }))])
const NO_PROMPTS = "No {{trigger.*}} inputs yet. Bind inputs to 'Ask when started' in a step to create launch prompts."
const REPEATS = [{ value: 'day', label: 'Every day' }, { value: 'week', label: 'On chosen days' }, { value: 'hours', label: 'Every so many hours' }]
const RESULTS = [{ value: '', label: 'Completed or failed' }, { value: 'succeeded', label: 'Completed' }, { value: 'failed', label: 'Failed' }]

function patch(values: Record<string, unknown>) {
  draft.value = { ...draft.value, ...values } as AutomationTrigger
}

function setEvery(every: string) {
  if (draft.value.kind !== 'schedule') return
  const { days: _days, hours: _hours, ...rest } = draft.value
  draft.value = { ...rest, every: every as 'day' | 'week' | 'hours', ...(every === 'week' ? { days: [] as Weekday[] } : {}), ...(every === 'hours' ? { hours: 6 } : {}) }
}

function toggleDay(day: Weekday) {
  if (draft.value.kind !== 'schedule') return
  const days = draft.value.days ?? []
  patch({ days: DAYS.filter((entry) => (entry === day ? !days.includes(day) : days.includes(entry))) })
}

function apply() {
  tried.value = true
  if (problem.value) return
  const kept = draft.value.kind === 'data_uploaded' && !draft.value.pattern ? (({ pattern: _pattern, ...rest }) => rest)(draft.value) : draft.value
  emit('apply', kept as AutomationTrigger, outsideDraft.value)
  emit('update:open', false)
}

const takesOutside = computed(() => props.kind === 'run_finished' || props.kind === 'applet_submission')
</script>

<template>
  <PartDialog
    :open="open"
    :title="TRIGGER_NAMES[kind]"
    :icon="TRIGGER_ICONS[kind]"
    :description="`${TRIGGER_LINES[kind]}.`"
    :primary="editable ? (trigger ? 'Done' : 'Add') : null"
    :problem="tried && !missing.at && !missing.days ? problem : null"
    :removable="removable && Boolean(trigger)"
    remove-label="Remove trigger"
    @update:open="(value: boolean) => emit('update:open', value)"
    @primary="apply"
    @remove="emit('remove'); emit('update:open', false)"
  >
    <fieldset :disabled="!editable" class="space-y-4">
      <p v-if="draft.kind === 'manual'" class="text-xs text-muted-foreground">You start it with the Run button. A script can start it through the API too.</p>
      <div v-if="draft.kind === 'manual'" class="space-y-1 text-xs" data-prompts>
        <template v-if="prompts?.length">
          <p class="font-medium text-foreground">Asked when started</p>
          <ul class="divide-y divide-border-subtle rounded-md border border-border">
            <li v-for="field in prompts" :key="field.key" class="flex flex-wrap gap-x-2 px-3 py-1.5">
              <span class="font-mono text-foreground">{{ field.key }}</span>
              <span class="text-muted-foreground">for {{ field.input }} of the step {{ field.stage }}</span>
            </li>
          </ul>
        </template>
        <p v-else class="text-muted-foreground">{{ NO_PROMPTS }}</p>
      </div>

      <div v-else-if="draft.kind === 'data_uploaded'" class="grid gap-3 sm:grid-cols-2">
        <BucketField label="Bucket" :model-value="draft.bucket" :node-id="nodeOf(draft.bucket)" :group-id="groupId" :disabled="!editable" @update:model-value="(value: string) => patch({ bucket: value })" @choose="(choice) => emit('bucket', choice)" />
        <label class="space-y-1 text-xs font-medium text-foreground">
          Folder<Input :model-value="draft.prefix ?? ''" placeholder="reads/" @update:model-value="(value: string | number) => patch({ prefix: String(value) })" />
          <span class="block font-normal text-muted-foreground">Empty watches the whole bucket.</span>
        </label>
        <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">
          File name<Input :model-value="draft.pattern ?? ''" placeholder="*.fastq.gz" @update:model-value="(value: string | number) => patch({ pattern: String(value) || undefined })" />
          <span class="block font-normal text-muted-foreground">Empty takes every file. * stands for any text.</span>
        </label>
      </div>

      <div v-else-if="draft.kind === 'run_finished'" class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs font-medium text-foreground">Workflow<Select :model-value="draft.workflow_id" :options="workflowOptions" aria-label="Workflow" @update:model-value="(value: string) => patch({ workflow_id: value })" /></label>
        <label class="space-y-1 text-xs font-medium text-foreground">Result<Select :model-value="draft.status ?? ''" :options="RESULTS" aria-label="Result" @update:model-value="(value: string) => patch({ status: value || undefined })" /></label>
      </div>

      <p v-else-if="draft.kind === 'applet_submission'" class="text-xs text-muted-foreground">
        Any applet set to start this workflow starts it. An applet is set in its own settings, under the workflows it starts.
      </p>

      <div v-else-if="draft.kind === 'schedule'" class="space-y-3">
        <p class="text-xs text-muted-foreground">The node starts it from its own clock. A start missed while the node was down is recorded as skipped.</p>
        <div class="grid gap-3 sm:grid-cols-3">
          <label class="space-y-1 text-xs font-medium text-foreground">Repeats<Select :model-value="draft.every" :options="REPEATS" aria-label="Repeats" @update:model-value="setEvery" /></label>
          <label v-if="draft.every === 'hours'" class="space-y-1 text-xs font-medium text-foreground">
            Every, hours<Input type="number" min="1" max="24" :model-value="draft.hours ?? ''" @update:model-value="(value: string | number) => patch({ hours: numberOf(value) ?? undefined })" />
            <span class="block font-normal text-muted-foreground">A whole number from 1 to 24.</span>
          </label>
          <label class="space-y-1 text-xs font-medium text-foreground">
            {{ draft.every === 'hours' ? 'From' : 'At' }}<Input type="time" :model-value="draft.at" aria-label="Time" @update:model-value="(value: string | number) => patch({ at: String(value) })" />
            <span v-if="missing.at" class="block font-normal text-destructive" data-field-problem>{{ missing.at }}</span>
            <span v-else class="block font-normal text-muted-foreground">In the chosen time zone.</span>
          </label>
          <label class="space-y-1 text-xs font-medium text-foreground">Time zone<Select :model-value="draft.zone" :options="zoneOptions(draft.zone)" aria-label="Time zone" @update:model-value="(value: string) => patch({ zone: value })" /></label>
        </div>
        <div v-if="draft.every === 'week'" class="space-y-1">
          <p class="text-xs font-medium text-foreground">Days</p>
          <div class="flex flex-wrap gap-x-4 gap-y-1">
            <label v-for="day in DAYS" :key="day" class="flex items-center gap-1.5 text-xs text-foreground">
              <input type="checkbox" :checked="draft.days?.includes(day)" @change="toggleDay(day)" />{{ DAY_NAMES[day] }}
            </label>
          </div>
          <p v-if="missing.days" class="text-xs text-destructive" data-field-problem>{{ missing.days }}</p>
        </div>
      </div>

      <div v-if="takesOutside" class="space-y-1">
        <label class="flex items-center gap-2 text-xs font-medium text-foreground"><input v-model="outsideDraft" type="checkbox" />Take input from outside the group</label>
        <p class="text-xs text-muted-foreground">Submissions to a public applet or by guests, and runs they started. Without it such a start is skipped. Allowing it needs approval.</p>
      </div>
    </fieldset>

    <p class="text-xs text-foreground" data-sentence>{{ sentence }}</p>
    <Notice v-if="kind !== 'manual'" tone="info">A workflow that starts by itself waits for a group admin to approve it, then runs under its own account.</Notice>
  </PartDialog>
</template>
