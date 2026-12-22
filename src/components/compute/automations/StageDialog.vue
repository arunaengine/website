<script setup lang="ts">
// The form of one step around the tools: what it does, when it runs and after which steps. With
// `own` it edits the step of the workflow's own tools: where its results go and what it waits for.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import BucketField from '@/components/compute/workflows/BucketField.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import type { AutomationStage, StageWhen } from '@/lib/api/automations'
import { getWorkflowSchema } from '@/lib/api/workflows'
import { eventKeys, inputsSchema } from '@/lib/automations/bindings'
import { OWN, stageProblem, type OwnRun, type Plan } from '@/lib/automations/plan'
import type { ModelInput } from '@/lib/workflows/composedModel'
import { buildForm, type FormField, type Schema } from '@/lib/workflows/schemaForm'
import { AUDIENCE_WORDS, STEP_NAMES, WHEN_WORDS } from '@/lib/automations/words'
import { HOUR_MS, numberOf, plainCopy } from './fields'
import { STEP_ICONS } from './icons'
import PartDialog from './PartDialog.vue'
import StageInputs from './StageInputs.vue'
import type { WorkflowChoice } from './parts'
import { Wrench } from '@lucide/vue'

const props = defineProps<{
  open: boolean
  /** The step to change, or a new one to add; null with `own`. */
  stage: AutomationStage | null
  adding: boolean
  own: OwnRun | null
  plan: Plan
  hasOwn: boolean
  editable: boolean
  groupId: string
  /** The node that holds a bucket of the group, when known. */
  nodeOf: (bucket: string) => string | null
  workflows: readonly WorkflowChoice[]
  /** The inputs of the workflow's own tools, which the `own` step runs. */
  ownInputs?: readonly ModelInput[]
}>()
const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'bucket', choice: { bucket: string; nodeId: string; groupId: string }): void
  (e: 'apply', stage: AutomationStage, previous: string | null): void
  (e: 'apply-own', own: OwnRun): void
  (e: 'remove'): void
}>()

type Draft = Record<string, unknown> & { name: string; needs: string[]; when: StageWhen }
const draft = ref<Draft>({ name: '', needs: [], when: 'passed' })
const tried = ref(false)
watch(() => [props.open, props.stage, props.own] as const, ([open]) => {
  if (!open) return
  draft.value = plainCopy(props.own ?? props.stage ?? { name: '', needs: [], when: 'passed' }) as Draft
  draft.value.needs ??= []
  draft.value.when ??= 'passed'
  tried.value = false
}, { immediate: true })

const kind = computed(() => (props.own ? 'own' : props.stage?.kind ?? 'notify'))
const label = (name: string) => (name === OWN ? 'Its tools' : name)
const myName = computed(() => (props.own ? OWN : props.stage?.name ?? ''))
const others = computed(() => [...(props.hasOwn && !props.own ? [OWN] : []), ...props.plan.stages.map((stage) => stage.name).filter((name) => name !== myName.value)])
const runSteps = computed(() => [...(props.hasOwn ? [OWN] : []), ...props.plan.stages.filter((stage) => stage.kind === 'run' && stage.name !== myName.value).map((stage) => stage.name)])
const workflowOptions = computed(() => [{ value: '', label: 'Choose a workflow' }, ...props.workflows.map((entry) => ({ value: entry.id, label: entry.name }))])
const chosen = computed(() => props.workflows.find((entry) => entry.id === draft.value.workflow_id) ?? null)
const versionOptions = computed(() => Array.from({ length: chosen.value?.latest ?? 0 }, (_, index) => chosen.value!.latest - index)
  .map((version) => ({ value: String(version), label: `Version ${version}${version === chosen.value!.latest ? ', newest' : ''}` })))
const WHEN = (Object.keys(WHEN_WORDS) as StageWhen[]).map((value) => ({ value, label: WHEN_WORDS[value] }))
const AUDIENCES = Object.entries(AUDIENCE_WORDS).map(([value, text]) => ({ value, label: text }))
const LICENSES = [{ value: '', label: 'Not stated' }, { value: 'CC-BY-4.0', label: 'CC BY 4.0' }, { value: 'CC0-1.0', label: 'CC0 1.0' }, { value: 'CC-BY-SA-4.0', label: 'CC BY-SA 4.0' }]
const fromOptions = computed(() => runSteps.value.map((name) => ({ value: name, label: label(name) })))

const text = (key: string) => String(draft.value[key] ?? '')
function patch(values: Record<string, unknown>) {
  draft.value = { ...draft.value, ...values }
}
function toggleNeed(name: string) {
  const needs = draft.value.needs
  patch({ needs: needs.includes(name) ? needs.filter((entry) => entry !== name) : [...needs, name] })
}
function chooseWorkflow(id: string) {
  const found = props.workflows.find((entry) => entry.id === id)
  patch({ workflow_id: id, version: found?.latest ?? 0 })
}

const taken = computed(() => [props.plan.own.name, ...props.plan.stages.map((stage) => stage.name)].filter((name) => name !== (props.own ? props.plan.own.name : props.stage?.name)))
const problem = computed(() => {
  if (props.own) {
    if (!/^[a-z0-9_-]{1,64}$/.test(draft.value.name)) return 'The step name may use only lower case letters, digits, "-" and "_".'
    if (taken.value.includes(draft.value.name)) return `Another step is called ${draft.value.name} already.`
    if (!draft.value.output_bucket) return 'Choose a bucket for the results.'
    try {
      JSON.parse(text('values_json') || '{}')
    } catch {
      return 'The values are not valid JSON.'
    }
    return null
  }
  return stageProblem(draft.value as unknown as AutomationStage, taken.value)
})
const newer = computed(() => (chosen.value && Number(draft.value.version) < chosen.value.latest ? `Version ${chosen.value.latest} is newer. Choosing it changes the steps, so it waits for approval.` : null))

function apply() {
  tried.value = true
  if (problem.value) return
  if (props.own) emit('apply-own', draft.value as unknown as OwnRun)
  else emit('apply', draft.value as unknown as AutomationStage, props.adding ? null : props.stage?.name ?? null)
  emit('update:open', false)
}

// The inputs of the chosen workflow version, read once per version; a later answer for another
// version, session or a closed dialog is dropped.
const schemas = new Map<string, Schema>()
const schemaRetry = ref(0)
const schema = shallowRef<Schema | null | undefined>(undefined)
let reading = 0
onScopeDispose(() => reading++)
watch(() => [props.open, kind.value, draft.value.workflow_id, draft.value.version, sessionEpoch.value, schemaRetry.value] as const, async ([open, which, workflow, version]) => {
  const turn = ++reading
  if (!open || which !== 'run' || !workflow || !Number(version)) return void (schema.value = undefined)
  const key = `${workflow}@${version}#${sessionEpoch.value}`
  if (schemas.has(key)) return void (schema.value = schemas.get(key))
  schema.value = undefined
  const epoch = sessionEpoch.value
  let found: Schema | null = null
  try {
    found = await getWorkflowSchema(String(workflow), String(version), await nodeClientReady(null, epoch))
  } catch {
    found = null
  }
  if (epoch !== sessionEpoch.value) return
  if (found) schemas.set(key, found)
  if (turn === reading) schema.value = found
}, { immediate: true })
const inputFields = computed<FormField[] | null>(() => {
  const source = kind.value === 'own' ? (props.ownInputs ? inputsSchema(props.ownInputs) : null) : schema.value
  if (!source) return null
  try {
    return buildForm(source).children
  } catch {
    return null
  }
})
const inputsNote = computed(() => {
  if (inputFields.value) return ''
  if (kind.value === 'own') return 'The inputs of the tools are not known here. Use the raw JSON.'
  if (!draft.value.workflow_id) return 'Choose a workflow to see its inputs.'
  return schema.value === undefined ? 'Reading the inputs of the workflow.' : 'The inputs of this workflow could not be read. Use the raw JSON.'
})
const earlierRuns = computed(() => runSteps.value.map((name) => (name === OWN ? props.plan.own.name : name)))

const HANDOVER = 'Default: {}. Use {{trigger.key}} or {{stages.<step>.output.<name>}} to hand files over.'
const title = computed(() => (props.own ? 'Its tools' : STEP_NAMES[props.stage?.kind ?? 'notify']))
const icon = computed(() => (props.own ? Wrench : STEP_ICONS[props.stage?.kind ?? 'notify']))
</script>

<template>
  <PartDialog
    :open="open"
    :title="title"
    :icon="icon"
    :description="own ? 'The tools on the canvas run as one step. Choose where their results go and what they wait for.' : undefined"
    :primary="editable ? (adding ? 'Add' : 'Done') : null"
    :problem="tried ? problem : null"
    :removable="!own && !adding"
    remove-label="Remove step"
    wide
    @update:open="(value: boolean) => emit('update:open', value)"
    @primary="apply"
    @remove="emit('remove'); emit('update:open', false)"
  >
    <fieldset :disabled="!editable" class="space-y-4">
      <section v-if="kind === 'run' || kind === 'own'" class="space-y-2">
        <h3 class="text-xs font-semibold text-foreground">{{ kind === 'own' ? 'Where results go' : 'What it runs' }}</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <template v-if="kind === 'run'">
            <label class="space-y-1 text-xs font-medium text-foreground">Workflow<Select :model-value="text('workflow_id')" :options="workflowOptions" aria-label="Workflow" @update:model-value="chooseWorkflow" /></label>
            <label v-if="chosen" class="space-y-1 text-xs font-medium text-foreground">
              Version<Select :model-value="String(draft.version)" :options="versionOptions" aria-label="Version" @update:model-value="(value: string) => patch({ version: Number(value) })" />
              <span v-if="newer" class="block font-normal text-muted-foreground">{{ newer }}</span>
            </label>
          </template>
          <BucketField label="Output bucket" :model-value="text('output_bucket')" :node-id="nodeOf(text('output_bucket'))" :group-id="groupId" :disabled="!editable" @update:model-value="(value: string) => patch({ output_bucket: value })" @choose="(choice) => emit('bucket', choice)" />
          <label class="space-y-1 text-xs font-medium text-foreground">
            Output folder<Input :model-value="text('output_prefix')" placeholder="results/" @update:model-value="(value: string | number) => patch({ output_prefix: String(value) })" />
            <span class="block font-normal text-muted-foreground">Empty writes into the bucket's top folder.</span>
          </label>
        </div>
      </section>

      <section v-else-if="kind === 'approval'" class="space-y-2">
        <h3 class="text-xs font-semibold text-foreground">The request</h3>
        <p class="text-xs text-muted-foreground">A group admin decides before the next step runs.</p>
        <label class="block space-y-1 text-xs font-medium text-foreground">Message to the approver<Textarea :model-value="text('message')" @update:model-value="(value: string) => patch({ message: value })" /></label>
        <label class="block max-w-xs space-y-1 text-xs font-medium text-foreground">
          Time limit, hours<Input type="number" min="1" placeholder="No limit" :model-value="draft.timeout_ms ? Number(draft.timeout_ms) / HOUR_MS : ''" @update:model-value="(value: string | number) => patch({ timeout_ms: numberOf(value) === null ? undefined : Math.round(numberOf(value)! * HOUR_MS) })" />
          <span class="block font-normal text-muted-foreground">Without a decision in time, the step fails. Empty means no limit.</span>
        </label>
      </section>

      <section v-else-if="kind === 'copy' || kind === 'dataset'" class="space-y-2">
        <h3 class="text-xs font-semibold text-foreground">{{ kind === 'copy' ? 'What it copies' : 'What it records' }}</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-xs font-medium text-foreground">
            Files from
            <Select v-if="fromOptions.length" :model-value="text('from_stage')" :options="fromOptions" aria-label="Files from" @update:model-value="(value: string) => patch({ from_stage: value, needs: draft.needs.includes(value) ? draft.needs : [...draft.needs, value] })" />
            <span v-else class="block font-normal text-muted-foreground">Add a tool or a workflow step first.</span>
          </label>
          <label v-if="kind === 'copy'" class="space-y-1 text-xs font-medium text-foreground">
            Output of that step<Input :model-value="text('file')" placeholder="All outputs" @update:model-value="(value: string | number) => patch({ file: String(value) || undefined })" />
          </label>
          <label v-else class="space-y-1 text-xs font-medium text-foreground">
            Metadata folder<Input :model-value="text('metadata_path')" placeholder="reports" @update:model-value="(value: string | number) => patch({ metadata_path: String(value) })" />
          </label>
        </div>
        <template v-if="kind === 'copy'">
          <h3 class="pt-2 text-xs font-semibold text-foreground">Where to</h3>
          <div class="grid gap-3 sm:grid-cols-2">
            <BucketField label="Target bucket" :model-value="text('dest_bucket')" :node-id="nodeOf(text('dest_bucket'))" :group-id="groupId" :disabled="!editable" @update:model-value="(value: string) => patch({ dest_bucket: value })" @choose="(choice) => emit('bucket', choice)" />
            <label class="space-y-1 text-xs font-medium text-foreground">
              Target path<Input :model-value="text('dest_template')" placeholder="{date}/{filename}" @update:model-value="(value: string | number) => patch({ dest_template: String(value) })" />
              <span class="block font-normal text-muted-foreground">May use {date}, {run_id} and {filename}.</span>
            </label>
          </div>
          <label class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="draft.allow_downgrade === true" @change="patch({ allow_downgrade: !draft.allow_downgrade })" />May copy to a bucket with less protection</label>
        </template>
        <template v-else>
          <h3 class="pt-2 text-xs font-semibold text-foreground">The dataset</h3>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs font-medium text-foreground">Name<Input :model-value="text('name_template')" placeholder="Report {date}" @update:model-value="(value: string | number) => patch({ name_template: String(value) })" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground">License<Select :model-value="text('license')" :options="LICENSES" aria-label="License" @update:model-value="(value: string) => patch({ license: value || undefined })" /></label>
            <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Description<Textarea :model-value="text('description')" @update:model-value="(value: string) => patch({ description: value })" /></label>
          </div>
          <label class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="draft.public === true" @change="patch({ public: !draft.public })" />Public dataset</label>
        </template>
      </section>

      <section v-else-if="kind === 'notify'" class="space-y-2">
        <h3 class="text-xs font-semibold text-foreground">The message</h3>
        <p class="text-xs text-muted-foreground">Shown in the bell of the people it tells.</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-xs font-medium text-foreground">Who<Select :model-value="text('audience')" :options="AUDIENCES" aria-label="Who" @update:model-value="(value: string) => patch({ audience: value })" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground sm:col-span-2">Message<Textarea :model-value="text('message')" @update:model-value="(value: string) => patch({ message: value })" /></label>
        </div>
      </section>

      <section class="space-y-2 border-t border-border-subtle pt-3">
        <h3 class="text-xs font-semibold text-foreground">When it runs</h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-xs font-medium text-foreground">Runs when<Select :model-value="draft.when" :options="WHEN" aria-label="Runs when" @update:model-value="(value: string) => patch({ when: value })" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">
            Step name<Input :model-value="draft.name" class="font-mono" @update:model-value="(value: string | number) => patch({ name: String(value) })" />
            <span class="block font-normal text-muted-foreground">Lower case letters, digits, "-" and "_".</span>
          </label>
        </div>
        <div class="space-y-1">
          <p class="text-xs font-medium text-foreground">Runs after</p>
          <div v-if="others.length" class="flex flex-wrap gap-x-4 gap-y-1">
            <label v-for="name in others" :key="name" class="flex items-center gap-1.5 text-xs text-foreground">
              <input type="checkbox" :checked="draft.needs.includes(name)" @change="toggleNeed(name)" />{{ label(name) }}
            </label>
          </div>
          <p class="text-xs text-muted-foreground">{{ draft.needs.length ? 'It waits for the checked steps.' : 'Nothing checked: it starts once a trigger fires and the conditions hold.' }}</p>
        </div>
      </section>

      <section v-if="kind === 'run' || kind === 'own'" class="space-y-2 border-t border-border-subtle pt-3">
        <h3 class="text-xs font-semibold text-foreground">Step inputs</h3>
        <StageInputs
          :values-json="text('values_json') || '{}'"
          :fields="inputFields"
          :note="inputsNote"
          :events="eventKeys(plan.triggers)"
          :stages="earlierRuns"
          @update:values-json="(value: string) => patch({ values_json: value })"
        />
        <button v-if="kind === 'run' && schema === null" type="button" class="text-xs text-primary" @click="schemaRetry++">Retry</button>
        <details class="text-xs">
          <summary class="cursor-pointer font-medium text-foreground">Raw JSON (advanced)</summary>
          <label class="mt-2 block space-y-1 font-medium text-foreground">
            Values (JSON)<Textarea class="font-mono" :model-value="text('values_json') || '{}'" @update:model-value="(value: string) => patch({ values_json: value })" />
            <span class="block font-normal text-muted-foreground">{{ HANDOVER }}</span>
          </label>
        </details>
        <label class="flex items-center gap-2 text-xs text-foreground"><input type="checkbox" :checked="draft.provenance_crate === true" @change="patch({ provenance_crate: !draft.provenance_crate })" />Write a run record for each run</label>
      </section>
    </fieldset>
  </PartDialog>
</template>
