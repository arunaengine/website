<script setup lang="ts">
// Starting a whole workflow by hand or from a kept event (`?node=` is the node that hosts it): what
// starts, its steps, the conditions that skip a start and the limits that refuse one, the values a start
// by hand takes, then Start once. ?again=<start> fills the values in; ?event=<kept event> starts from it.
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Input from '@/components/ui/Input.vue'
import RunBar from '@/components/compute/run/RunBar.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import StatusPill from '@/components/ui/StatusPill.vue'
import Switch from '@/components/ui/Switch.vue'
import SchemaPathField from '@/components/compute/workflows/SchemaPathField.vue'
import { useStartAccess } from '@/components/compute/starts/access'
import { useStartNames } from '@/components/compute/starts/names'
import { valueField, valueInput } from '@/components/compute/starts/values'
import { useWholeStart } from '@/components/compute/starts/whole'
import { placeFiles, useLaunchFiles, type LeftFile } from '@/components/workbench/launch'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useNow } from '@/composables/useNow'
import { refuseLine, skipLine } from '@/lib/automations/forecast'
import { keptReason } from '@/lib/automations/listing'
import { startFields, startWhy, studioTo, type StartField } from '@/lib/automations/starting'
import { workflowState } from '@/lib/automations/states'
import { conditionLines, limitConditions, limitConditionText, startedText, STEP_NAMES, stepSummary, triggerSummary } from '@/lib/automations/words'
import type { PinnedInput } from '@/lib/api/workflows'
import { readFieldText, type FieldKind } from '@/lib/workflows/schemaForm'
import { formatDateTime } from '@/lib/utils'
import { CircleCheck, Filter, ListOrdered, Play, Radio, SlidersHorizontal, Server, Workflow } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const text = (key: string) => (typeof route.query[key] === 'string' ? (route.query[key] as string) : '')
const automationId = computed(() => String(route.params.automationId ?? ''))
const nodeId = computed(() => text('node') || null)
const againId = computed(() => text('again'))
const eventId = computed(() => text('event'))
const whole = useWholeStart(automationId, nodeId, againId, eventId)
const { access, features } = useStartAccess()
const { names, want } = useStartNames()
const { myGroups } = useAruna()
const now = useNow(30_000)

const automation = computed(() => whole.automation.value)
const name = computed(() => automation.value?.name ?? 'Workflow')
const from = computed<'hand' | 'event'>(() => (eventId.value ? 'event' : 'hand'))
const groupName = computed(() => (automation.value ? myGroups.value.find((group) => group.id === automation.value!.group_id)?.name ?? 'this group' : ''))
const rights = computed(() => (automation.value ? access(automation.value.group_id) : { write: null, admin: null }))
const flags = computed(() => (automation.value ? features(automation.value.group_id, automation.value.host_node) : { automations: null, applets: null }))
const why = computed(() => (automation.value ? startWhy(automation.value, rights.value, flags.value, groupName.value, from.value) : null))
const pill = computed(() => (automation.value ? workflowState(automation.value) : null))
const kept = computed(() => (whole.kept.value ? whole.kept.value.find((entry) => entry.event_id === eventId.value) ?? null : null))
const keptGone = computed(() => from.value === 'event' && whole.kept.value !== null && !kept.value)

watch(automation, (found) => void want([], (found?.spec.stages ?? []).map((stage) => (stage.kind === 'run' ? stage.workflow_id : null))), { immediate: true })

const at = computed(() => new Date(now.value))
const conditions = computed(() => (automation.value ? conditionLines({ conditions: automation.value.spec.conditions }, at.value) : []))
const limits = computed(() => (automation.value ? limitConditions(automation.value.spec.scope.limits).map(limitConditionText) : []))
const nowLine = computed(() => {
  const found = automation.value
  if (!found || (from.value === 'event' && !kept.value)) return ''
  return skipLine(found.spec.conditions, at.value, kept.value?.event ?? null) || (whole.recent.value ? refuseLine(found.spec.scope.limits, whole.recent.value, at.value) : '')
})
const after = (when: string | undefined) => (when === 'failed' ? ' Only when a step before it failed.' : when === 'always' ? ' Also when a step before it failed.' : '')

// Each `{{trigger.<key>}}` of the steps is a required value, titled by the input it fills.
const fields = computed(() => (automation.value && from.value === 'hand' ? startFields(automation.value.spec) : []))
const inputOf = (field: StartField) => valueInput(field, whole.schemas.value)
const formOf = (field: StartField) => valueField(field, whole.schemas.value)
const values = ref<Record<string, unknown>>({})
const touched = ref(false)
// The earlier start by hand gives its values once it is read; nothing starts from them.
// A refused start reads that run again, which keeps what was edited since.
let filledFrom = ''
watch(() => whole.earlier.value, (run) => {
  const event = run?.trigger_event
  if (event?.kind !== 'manual' || filledFrom === run!.firing_id) return
  filledFrom = run!.firing_id
  values.value = { ...(event.values ?? {}) }
}, { immediate: true })
const PATHS: ReadonlySet<FieldKind> = new Set(['file', 'directory', 'path', 'pattern', 'sample-sheet'])
// A value not given yet is the schema default; a switch without one starts off.
function valueOf(field: StartField): unknown {
  if (field.key in values.value) return values.value[field.key]
  const form = formOf(field)
  return form?.default ?? (form?.kind === 'boolean' ? false : undefined)
}
const empty = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !value.trim())
const textOf = (field: StartField) => {
  const value = valueOf(field)
  return value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
}
function setValue(field: StartField, value: unknown) {
  values.value = { ...values.value, [field.key]: value }
}
const choiceOptions = (field: StartField) => (formOf(field)?.choices ?? []).map((choice, index) => ({ value: String(index), label: choice === null ? 'None' : String(choice) }))
const choiceIndex = (field: StartField) => {
  const index = (formOf(field)?.choices ?? []).findIndex((choice) => choice === valueOf(field))
  return index < 0 ? '' : String(index)
}
// A pick sends its address, as a typed path does; a start by hand pins no version.
// The host reads the address on its own node, so a file of another node is refused here.
function pick(field: StartField, pins: PinnedInput[]) {
  const pin = pins[0]
  const host = automation.value?.host_node
  const elsewhere = Boolean(pin?.source_node_id && host && pin.source_node_id !== host)
  deskLeft.value = elsewhere ? [{ name: pin!.key, reason: `It is on ${displayName(pin!.source_node_id!)}, and this workflow runs on ${displayName(host!)}.` }] : []
  if (!elsewhere) setValue(field, pin ? `s3://${pin.bucket}/${pin.key}` : undefined)
}
const missing = computed(() => fields.value.filter((field) => empty(valueOf(field))))
// Files from the Desk's Start window fill the values that take a file here, once the schemas are read;
// the others are named with their reason. Nothing starts until the person presses Start.
const fromDesk = useLaunchFiles().take({ automationId: automationId.value })
const { displayName } = useRealmNodes()
const deskLeft = ref<LeftFile[]>([])
let placed = false
watch([automation, () => whole.schemas.value.size], ([found]) => {
  if (!fromDesk || !found || placed || fields.value.some((field) => !whole.schemas.value.has(`${field.workflowId}@${field.version}`))) return
  placed = true
  const result = placeFiles(found.spec, fields.value, whole.schemas.value, found.host_node, fromDesk, displayName)
  values.value = { ...values.value, ...result.values }
  deskLeft.value = result.left
}, { immediate: true })
const filledText = computed(() => (whole.earlier.value?.trigger_event?.kind === 'manual' && fields.value.length ? `From ${formatDateTime(whole.earlier.value.created_at)}. Review before starting.` : ''))

const said = ref<{ tone: 'error'; text: string } | null>(null)
const unconfirmed = ref(false)
function showValue(key: string) {
  if (typeof document !== 'undefined') document.getElementById(`value-${key}`)?.focus()
}
const canStart = computed(() => why.value === '' && whole.loadState.value === 'ready' && !keptGone.value && (from.value === 'hand' || Boolean(kept.value)))
async function start() {
  const found = automation.value
  if (!found || whole.sending.value) return
  if (missing.value.length) {
    touched.value = true
    return
  }
  said.value = null
  unconfirmed.value = false
  const body = fields.value.length ? Object.fromEntries(fields.value.map((field) => {
    const value = valueOf(field)
    if (typeof value !== 'string') return [field.key, value]
    const kind = formOf(field)?.kind ?? inputOf(field).type
    return [field.key, kind === 'integer' || kind === 'number' ? readFieldText(kind, value.trim()) : value.trim()]
  })) : null
  const result = await whole.start(body)
  if (result.kind === 'opened') {
    void router.push({ name: 'workflow-start', params: { startId: result.run.firing_id }, query: { node: found.host_node } })
    return
  }
  if (result.kind === 'unconfirmed') unconfirmed.value = true
  else said.value = { tone: 'error', text: result.text }
}
const runsRoute = computed(() => ({ name: 'compute', query: { tab: 'monitor', workflow: automationId.value }, hash: '#monitor-runs' }))
</script>

<template>
  <div>
    <PageHeader
      :icon="Workflow"
      title="New run"
      :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' } }, { label: name, to: studioTo(automationId, automation?.host_node ?? nodeId) }, { label: 'Run' }]"
      :docs="{ topic: 'compute-run', section: 'Set up the run' }"
    />

    <div class="w-full page-x py-6">
      <SectionSkeleton v-if="whole.loadState.value === 'loading'" />
      <EmptyState v-else-if="whole.loadState.value === 'missing'" title="Workflow unavailable" description="Possibly deleted or inaccessible">
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' }">All workflows</RouterLink></Button>
      </EmptyState>
      <ErrorPanel v-else-if="whole.loadState.value === 'error'" :message="whole.error.value || 'Workflow unavailable'" @retry="whole.reload" />
      <div v-else-if="automation" class="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div class="min-w-0 space-y-8">
          <section data-about>
            <div class="surface p-5">
            <h2 class="type-card-title" data-launch-name>{{ name }}</h2>
            <p class="mt-1 text-sm text-muted-foreground">{{ automation.description || 'Runs the entire saved workflow' }}</p>
            <dl class="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
              <div>
                <dt class="text-xs text-muted-foreground">State</dt>
                <dd class="mt-0.5">
                  <StatusPill v-if="pill?.tone === 'done'" :state="pill.label" tone="done" />
                  <StatusPill v-else-if="pill" :state="pill.label" :tone="pill.tone" />
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted-foreground">Trigger</dt>
                <dd v-for="(trigger, index) in automation.spec.triggers" :key="index">{{ triggerSummary(trigger, at, names) }}</dd>
              </div>
            </dl>
            </div>
          </section>

          <section data-steps>
            <SectionHeading title="Steps" :icon="ListOrdered" />
            <div class="surface p-5">
            <ol class="list-decimal space-y-1 pl-5 text-sm">
              <li v-for="stage in automation.spec.stages" :key="stage.name">
                <span class="font-medium">{{ stage.name }}</span>, {{ STEP_NAMES[stage.kind]?.toLowerCase() ?? 'a step' }}: {{ stepSummary(stage, names).replace(/\.$/, '') }}.{{ after(stage.when) }}
              </li>
            </ol>
            <p v-if="whole.earlier.value && whole.earlier.value.revision !== automation.revision" class="mt-3 text-xs text-muted-foreground" data-revision>
              Workflow changed. This start uses the current version.
            </p>
            </div>
          </section>

          <section data-conditions>
            <SectionHeading title="Conditions" :icon="Filter" />
            <div class="surface p-5">
            <template v-if="conditions.length">
              <p class="text-sm">Unmet conditions skip the entire start</p>
              <ul class="mt-2 list-disc space-y-1 pl-5 text-sm"><li v-for="line in conditions" :key="line">{{ line }}</li></ul>
            </template>
            <p v-else class="text-sm">No conditions</p>
            <template v-if="limits.length">
              <p class="mt-3 text-sm">Starts over the limit are refused</p>
              <ul class="mt-2 list-disc space-y-1 pl-5 text-sm"><li v-for="line in limits" :key="line">{{ line }}</li></ul>
            </template>
            </div>
          </section>

          <section v-if="from === 'event'"  data-event>
            <SectionHeading title="What starts it" :icon="Radio" />
            <div class="surface p-5">
            <Notice v-if="keptGone" tone="warning" data-event-gone>
              Event already started or removed
              <RouterLink :to="{ name: 'workflow-events', params: { automationId }, query: { node: automation.host_node } }" class="ml-1 text-primary hover:underline">Open the events of {{ automation.name }}</RouterLink>
            </Notice>
            <template v-else-if="kept">
              <p class="text-sm">{{ startedText({ trigger_kind: kept.kind, trigger_event: kept.event }, at, names) }}.</p>
              <dl class="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div><dt class="text-xs text-muted-foreground">Kept since</dt><dd>{{ formatDateTime(kept.kept_at) }}</dd></div>
                <div><dt class="text-xs text-muted-foreground">Kept because</dt><dd>{{ keptReason(kept.reason) }}</dd></div>
              </dl>
              <p class="mt-3 text-xs text-muted-foreground">Runs this event now and removes it from kept events.</p>
            </template>
            <p v-else class="text-sm text-muted-foreground">Kept events unavailable</p>
            </div>
          </section>

          <section v-else-if="fields.length || whole.earlierMissing.value || filledText || deskLeft.length"  data-values>
            <SectionHeading title="Values" :icon="SlidersHorizontal" />
            <div class="surface p-5">
            <Notice v-if="whole.earlierMissing.value" tone="warning" class="mb-4">Previous start unavailable. Form empty.</Notice>
            <p v-else-if="filledText" class="mb-3 text-xs text-muted-foreground" data-again>{{ filledText }}</p>
            <Notice v-if="deskLeft.length" tone="warning" class="mb-4" :lines="deskLeft.map((file) => `${file.name}: ${file.reason}`)" data-desk-left>
              {{ deskLeft.length }} selected {{ deskLeft.length === 1 ? 'file is' : 'files are' }} not used here.
            </Notice>
            <div v-if="fields.length" class="space-y-4">
              <div v-for="field in fields" :key="field.key" class="grid gap-x-6 gap-y-1 sm:grid-cols-[14rem_minmax(0,1fr)] sm:items-start" :data-value="field.key">
                <label :for="`value-${field.key}`" class="pt-1.5 text-sm text-foreground">
                  {{ inputOf(field).title }}
                  <span class="block text-xs" :class="touched && empty(valueOf(field)) ? 'text-destructive' : 'text-muted-foreground'">{{ touched && empty(valueOf(field)) ? 'Fill this in' : 'Required' }}</span>
                </label>
                <div class="min-w-0 space-y-1">
                  <label v-if="formOf(field)?.kind === 'boolean'" class="flex items-center gap-2 pt-1.5 text-sm">
                    <Switch :id="`value-${field.key}`" :checked="valueOf(field) === true" :disabled="why !== ''" :aria-label="inputOf(field).title" @update:checked="(on: boolean) => setValue(field, on)" />
                    {{ valueOf(field) === true ? 'On' : 'Off' }}
                  </label>
                  <Select
                    v-else-if="formOf(field)?.kind === 'choice'"
                    :model-value="choiceIndex(field)"
                    :options="choiceOptions(field)"
                    :aria-label="inputOf(field).title"
                    :invalid="touched && empty(valueOf(field)) ? 'error' : undefined"
                    :disabled="why !== ''"
                    placeholder="Choose"
                    class="h-8 text-sm"
                    @update:model-value="(index: string) => setValue(field, formOf(field)?.choices?.[Number(index)])"
                  />
                  <SchemaPathField
                    v-else-if="formOf(field) && PATHS.has(formOf(field)!.kind)"
                    :field="formOf(field)!"
                    :value="textOf(field)"
                    :invalid="touched && empty(valueOf(field))"
                    typed
                    @bind="(pins: PinnedInput[]) => pick(field, pins)"
                    @text="(text: string) => setValue(field, text)"
                  />
                  <Input
                    v-else
                    :id="`value-${field.key}`"
                    :model-value="textOf(field)"
                    :inputmode="formOf(field)?.kind === 'integer' || formOf(field)?.kind === 'number' ? 'decimal' : undefined"
                    :invalid="touched && empty(valueOf(field)) ? 'error' : undefined"
                    :disabled="why !== ''"
                    class="h-8 text-sm"
                    @update:model-value="(next: string | number) => setValue(field, String(next))"
                  />
                  <p class="text-xs text-muted-foreground">{{ inputOf(field).hint ? `${inputOf(field).hint} ` : '' }}Used by the step {{ field.stage }} ({{ names.workflow?.(field.workflowId) || 'its workflow' }}).</p>
                  <details v-if="formOf(field)?.helpText" class="text-xs">
                    <summary class="cursor-pointer text-primary">More details</summary>
                    <p class="mt-1 whitespace-pre-line text-muted-foreground">{{ formOf(field)!.helpText }}</p>
                  </details>
                </div>
              </div>
            </div>
            </div>
          </section>
        </div>

        <aside class="surface space-y-4 p-5 lg:sticky lg:top-[4.5rem]">
          <SectionHeading title="Where it runs" :icon="Server" />
          <p v-if="groupName" class="text-xs text-muted-foreground" data-group>Group: <span class="text-foreground">{{ groupName }}</span></p>
          <p class="text-sm">Runs on <NodeLabel :node-id="automation.host_node" />, the node of this workflow.</p>
          <Notice v-if="said" :tone="said.tone" data-start-said>{{ said.text }}</Notice>
          <Notice v-if="unconfirmed" tone="error" data-unconfirmed>
            The node did not answer, so the start is not confirmed. It may have started. Look at the runs of {{ automation.name }} before you start again.
            <RouterLink :to="runsRoute" class="ml-1 text-primary hover:underline">Open the runs</RouterLink>
          </Notice>
          <Notice v-if="why" data-why>{{ why }}</Notice>
          <template v-else-if="canStart">
            <p v-if="nowLine" class="text-xs text-status-warn" data-now>{{ nowLine }}</p>
            <p v-if="touched && missing.length" class="text-xs text-destructive" data-fill>Fill in {{ missing.map((field) => inputOf(field).title).join(', ') }} to run it.</p>
            <Button class="w-full max-lg:hidden" :disabled="whole.sending.value" data-start @click="start">
              <Spinner v-if="whole.sending.value" label="Starting" class="text-current" />
              <Play v-else class="size-4" />
              Run
            </Button>
          </template>
        </aside>
        <RunBar v-if="canStart && !why" :next="missing[0] && inputOf(missing[0]).title" :refused="touched" :running="whole.sending.value" :waits="missing.length > 0" @go="showValue(missing[0]!.key)" @run="start" />
      </div>
    </div>
  </div>
</template>
