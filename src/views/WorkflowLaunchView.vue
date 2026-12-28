<script setup lang="ts">
// Starting a workflow: what it is and which version, its data inputs and settings as a form from the
// version's JSON Schema, where the results go, and beside them where the run would go, planned while
// the form changes. ?again=<run>&node=<holder> fills the form from an earlier run; nothing starts.
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Input from '@/components/ui/Input.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import FactTile from '@/components/ui/FactTile.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import SearchableSelect from '@/components/ui/SearchableSelect.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import RunBar from '@/components/compute/run/RunBar.vue'
import OutputTargetCard from '@/components/compute/workflows/OutputTargetCard.vue'
import SampleSheetPreviewDialog from '@/components/compute/workflows/SampleSheetPreviewDialog.vue'
import SchemaForm from '@/components/compute/workflows/SchemaForm.vue'
import WorkflowPlanPreview from '@/components/compute/workflows/WorkflowPlanPreview.vue'
import SecretBindingPicker from '@/components/secrets/SecretBindingPicker.vue'
import { launchBridge } from '@/components/compute/workflows/launchBridge'
import { bucketNode } from '@/composables/groupBuckets'
import { provideWorkflowLaunchBridge } from '@/composables/useAssistantWorkflowLaunch'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useAruna } from '@/composables/useAruna'
import { useDeviceSync } from '@/composables/useDeviceSync'
import { useWorkflowLaunch } from '@/composables/useWorkflowLaunch'
import { useWorkflowLaunchContext } from '@/composables/useWorkflowLaunchContext'
import { fileName, useLaunchFiles } from '@/components/workbench/launch'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import type { PinnedInput } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { inInputs } from '@/lib/workflows/runFill'
import { runStateLabel } from '@/lib/workflows/runState'
import { formFields, joinPointer, type FormField } from '@/lib/workflows/schemaForm'
import { isDesktop } from '@/lib/desktop'
import { formatDateTime, formatDuration } from '@/lib/utils'
import { ArrowRight, CircleDashed, ClipboardList, FileInput, FileOutput, Key, Play, Plus, Server, SlidersHorizontal, Trash2, Workflow } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const workflowId = computed(() => String(route.params.workflowId ?? ''))
const version = computed(() => (typeof route.query.version === 'string' ? route.query.version : ''))
// Data picked in Data or a dataset arrives once, for this workflow, and fills the matching inputs.
// Files from the Desk's Start window come the same way; those not used are named with their reason.
const fromDesk = useLaunchFiles().take({ workflowId: workflowId.value })
const handoff = useWorkflowLaunchContext().take(workflowId.value)
const again = computed(() => (typeof route.query.again === 'string' && route.query.again
  ? { runId: route.query.again, node: typeof route.query.node === 'string' && route.query.node ? route.query.node : null }
  : null))
const { targets, displayName } = useRealmNodes()
const otherNodes = computed(() => (isDesktop() ? [] : targets.value.filter((node) => !node.isLocal && node.apiBase).map((node) => node.nodeId)))
const launch = useWorkflowLaunch({ workflowId, version, groupId: computed(() => activeGroupId.value), handoff, again, otherNodes })
const { runTarget } = launch
const deskLeft = computed(() => (fromDesk ? [...fromDesk.left, ...launch.unmatched.value.map((item) => ({ name: fileName(item), reason: 'No compatible input' }))] : []))
// The run belongs to the header group and is counted against it.
const { myGroups, sessionEpoch } = useAruna()
const groupName = computed(() => myGroups.value.find((group) => group.id === activeGroupId.value)?.name ?? activeGroupId.value)

// The desktop says when the realm cannot be reached, so a realm run would not start.
const desktop = isDesktop()
const sync = desktop ? useDeviceSync({ poll: false }) : null
onMounted(() => void sync?.load())
const realmOffline = computed(() => Boolean(sync && sync.state.value === 'ready' && !sync.status.value.realmReachable))

const TARGETS = [
  { value: 'realm', label: 'Realm' },
  { value: 'local', label: 'This computer' },
]
const versionOptions = computed(() => launch.versions.value.map((entry) => ({
  value: entry.version,
  label: `Version ${entry.version}${entry.version === launch.workflow.value?.latest_version ? ' (latest)' : ''}`,
})))
const hasSettings = computed(() => Boolean(launch.form.value?.children.some((field) => !inInputs(field))))

// Every value the run needs, through required groups, and whether it is filled in yet. What an
// optional group or a list needs shows only while it is missing.
const needed = computed(() => {
  const missing = new Set(launch.missing.value.map((entry) => joinPointer(entry.instance_path ?? '', entry.params?.missingProperty ?? '')))
  const found: Array<{ pointer: string; title: string; ready: boolean }> = []
  const walk = (field: FormField) => field.children.filter((child) => child.required).forEach((child) => {
    if (child.kind === 'object' && !missing.has(child.pointer)) walk(child)
    else found.push({ pointer: child.pointer, title: child.title, ready: !missing.has(child.pointer) })
  })
  if (launch.form.value) walk(launch.form.value)
  for (const field of launch.form.value ? formFields(launch.form.value) : []) {
    if (missing.has(field.pointer) && !found.some((entry) => entry.pointer === field.pointer)) found.push({ pointer: field.pointer, title: field.title, ready: false })
  }
  return found
})
const stillNeeded = computed(() => needed.value.filter((entry) => !entry.ready).map((entry) => entry.title))
const firstOpen = computed(() => needed.value.find((entry) => !entry.ready) ?? null)
function showField(pointer: string) {
  if (typeof document === 'undefined') return
  const row = [...document.querySelectorAll<HTMLElement>('[data-pointer]')].find((node) => node.dataset.pointer === pointer)
  const section = row?.closest('details')
  if (section) section.open = true
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  document.getElementById(`field-${pointer}`)?.focus({ preventScroll: true })
}

// The node checks WRITE in the run's group when a run starts; a member who may only read hears
// it here. Groups not known yet claim nothing.
const roles = useWorkflowGroups()
const readOnly = computed(() => roles.groups.value.some((group) => group.group_id === activeGroupId.value) && !roles.canWrite(activeGroupId.value))

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '')
const filledText = computed(() => {
  const from = launch.filledFrom.value
  if (!from) return ''
  const when = from.created ? formatDateTime(from.created) : 'an earlier date'
  if (from.withInputs) return `Inputs from ${when}. Review before running.`
  const kept = from.kept.length ? ` ${list(from.kept)} ${from.kept.length === 1 ? 'is' : 'are'} taken over.` : ' Default settings'
  return `Settings of the run of ${when}.${kept}`
})
const lostText = computed(() => {
  const lost = launch.filledFrom.value?.lost ?? []
  return lost.length ? `${list(lost)} ${lost.length === 1 ? 'does' : 'do'} not exist in version ${launch.version.value} or ${lost.length === 1 ? 'has' : 'have'} other choices there, so ${lost.length === 1 ? 'it is' : 'they are'} back at the default.` : ''
})
const versionText = computed(() => {
  const note = launch.versionNote.value
  if (!note) return ''
  const parts: string[] = []
  if (note.lost.length) parts.push(`${list(note.lost)} ${note.lost.length === 1 ? 'does' : 'do'} not exist in version ${note.version}, so ${note.lost.length === 1 ? 'it is' : 'they are'} left out.`)
  if (note.left.length) parts.push(`${formatCount(note.left.length)} chosen ${note.left.length === 1 ? 'input fits' : 'inputs fit'} no input of version ${note.version}.`)
  return parts.join(' ')
})

const earlierOptions = computed(() => [
  { value: '', label: 'Use previous settings' },
  ...launch.earlier.value.map((entry) => ({
    value: entry.run.run_id,
    label: `${entry.run.created_at ? formatDateTime(entry.run.created_at) : 'Date unknown'}, version ${entry.run.version}, ${runStateLabel(entry.run.state).toLowerCase()}`,
  })),
])
// The completed runs of the workflow and how long they took, from the runs the nodes hold.
const earlierText = computed(() => {
  const done = launch.earlier.value.filter((entry) => entry.run.state === 'succeeded')
  const spans = done.map((entry) => Date.parse(entry.run.finished_at ?? '') - Date.parse(entry.run.started_at ?? entry.run.created_at ?? ''))
    .filter((ms) => Number.isFinite(ms) && ms >= 0).sort((left, right) => left - right)
  if (!done.length) return launch.earlier.value.length ? 'No completed runs' : ''
  const holders = new Set(done.map((entry) => entry.run.node_id ?? entry.holder))
  const where = holders.size === 1 && [...holders][0] ? ` on ${displayName([...holders][0]!)}` : ''
  const runs = done.length === 1 ? `1 completed run${where}` : `${formatCount(done.length)} completed runs${where}`
  if (!spans.length) return `${runs}.`
  const took = spans.length === 1 || spans[0] === spans[spans.length - 1] ? formatDuration(spans[0]) : `${formatDuration(spans[0])} to ${formatDuration(spans[spans.length - 1])}`
  return `${runs} took ${took}.`
})
function chooseVersion(next: string) {
  // With a run to fill from, the newest version is named too, or the run's version would open again.
  void router.replace({ query: { ...route.query, version: next === launch.workflow.value?.latest_version && !again.value ? undefined : next } })
}

const name = computed(() => launch.workflow.value?.name ?? 'Workflow')
const SECRETS_INFO = 'Maps workflow names to stored secrets. Runs receive references only.'

// A sample sheet field filled from picked FASTQ files: the user reviews the sheet before it is written.
const sheet = ref<{ pointer: string; files: PinnedInput[] } | null>(null)
const sheetField = computed(() => {
  const pointer = sheet.value?.pointer
  return pointer !== undefined && launch.form.value ? formFields(launch.form.value).find((field) => field.pointer === pointer) ?? null : null
})
const offerField = computed(() => {
  const offer = launch.sheetOffer.value
  return offer && launch.form.value ? formFields(launch.form.value).find((field) => field.pointer === offer.pointer) ?? null : null
})
function reviewSheet(pointer: string, files: PinnedInput[]) {
  sheet.value = { pointer, files }
}
function useSheet(written: PinnedInput, files: PinnedInput[]) {
  if (sheet.value) launch.bindSheet(sheet.value.pointer, written, files)
  sheet.value = null
}
// The assistant reads and fills this form while it is open; the person picks the data and presses Run.
provideWorkflowLaunchBridge(launchBridge({
  state: () => launch.loadState.value,
  workflow: () => ({ workflow_id: workflowId.value, name: name.value, group: groupName.value ?? '' }),
  version: () => launch.version.value,
  versions: () => launch.versions.value.map((entry) => entry.version),
  form: () => launch.form.value,
  values: () => launch.values.value,
  setField: launch.setField,
  output: () => launch.output.value,
  chooseOutput: launch.chooseOutput,
  secrets: () => launch.secretRows.value,
  setSecrets: (rows) => (launch.secretRows.value = rows),
  issues: () => [
    ...stillNeeded.value.map((title) => `${title} required`),
    launch.outputProblem.value,
    launch.secretsProblem.value,
    launch.datasetProblem.value,
  ].filter((entry): entry is string => Boolean(entry)),
  bucketNode,
  scope: () => `${sessionEpoch.value} ${workflowId.value} ${launch.version.value}`,
}))
const blocked = computed(() => launch.loadState.value !== 'ready' || launch.submitting.value || launch.filling.value || launch.missing.value.length > 0 || Boolean(launch.outputProblem.value) || Boolean(launch.secretsProblem.value) || (!runTarget.local.value && realmOffline.value))

async function run() {
  const started = await launch.submit()
  if (!started) return
  void router.push({
    name: 'workflow-run',
    params: { runId: started.run.run_id },
    query: { ...(started.node ? { node: started.node } : {}), ...(started.local ? { place: 'local' } : {}) },
  })
}
</script>

<template>
  <div>
    <PageHeader
      :icon="Workflow"
      title="New run"
      :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-workflows' } }, { label: name, to: { name: 'workflow-detail', params: { workflowId } } }, { label: 'Run' }]"
      :docs="{ topic: 'compute-run', section: 'Set up the run' }"
    />

    <div class="w-full page-x py-6">
      <SectionSkeleton v-if="launch.loadState.value === 'loading'" />
      <ErrorPanel v-else-if="launch.loadState.value === 'error'" :message="launch.loadError.value || 'Workflow unavailable'" @retry="launch.reload" />
      <div v-else class="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div class="min-w-0 space-y-8">
          <div class="space-y-3" data-about>
            <div class="surface flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
              <div class="min-w-0 flex-1 basis-72">
                <h2 class="type-card-title" data-launch-name>{{ name }}</h2>
                <p v-if="launch.workflow.value?.description" class="mt-1 text-sm text-muted-foreground">{{ launch.workflow.value.description }}</p>
              </div>
              <span v-if="versionOptions.length === 1" class="text-[13px] text-muted-foreground">Version {{ launch.version.value }}</span>
              <Select v-else-if="versionOptions.length > 1" :model-value="launch.version.value" :options="versionOptions" aria-label="Version" class="h-8 w-44 text-xs" @update:model-value="chooseVersion" />
            </div>
            <Notice v-if="launch.unknownVersion.value" tone="warning">Version {{ launch.unknownVersion.value }} of this workflow is not known. The newest version shows instead.</Notice>
            <Notice v-if="route.query.automation" tone="info" data-on-its-own>{{ name }} runs on its own here, without the triggers, conditions and other steps of the workflow it belongs to.</Notice>
          </div>
          <section>
            <SectionHeading title="Inputs" :icon="FileInput" />
            <div class="surface p-5">
            <!-- A single required input says so itself; several get a way to each field. -->
            <div v-if="needed.length > 1" class="mb-4 flex flex-wrap items-center gap-2" data-needed>
              <span class="text-xs text-muted-foreground">Required inputs</span>
              <button
                v-for="entry in needed"
                :key="entry.pointer"
                type="button"
                class="rounded-full border px-2 py-0.5 text-xs"
                :class="entry.ready ? 'border-status-ok-edge bg-status-ok-ground text-status-ok' : 'border-status-warn-edge bg-status-warn-ground text-status-warn'"
                @click="showField(entry.pointer)"
              >
                {{ entry.title }}: {{ entry.ready ? 'Ready' : 'Needed' }}
              </button>
            </div>
            <Notice v-if="launch.fillError.value" tone="warning" class="mb-4" data-fill-error>{{ launch.fillError.value }}</Notice>
            <Notice v-if="filledText && launch.filledFrom.value?.withInputs" tone="info" class="mb-4" data-again>{{ filledText }}</Notice>
            <Notice v-if="launch.filledFrom.value?.withInputs && launch.filledFrom.value.left.length" tone="warning" class="mb-4" data-left>
              {{ formatCount(launch.filledFrom.value.left.length) }} {{ launch.filledFrom.value.left.length === 1 ? 'input of the run fits' : 'inputs of the run fit' }} no input of version {{ launch.version.value }}: {{ launch.filledFrom.value.left.join(', ') }}.
            </Notice>
            <Notice v-if="launch.gone.value.length" tone="warning" class="mb-4" data-gone-notice>
              {{ list(launch.gone.value.map((pin) => `s3://${pin.bucket}/${pin.key}`)) }} {{ launch.gone.value.length === 1 ? 'is' : 'are' }} no longer found. Remove {{ launch.gone.value.length === 1 ? 'it' : 'them' }} and choose other data.
            </Notice>
            <p v-if="launch.unchecked.value.length" class="mb-4 text-xs text-muted-foreground">Whether {{ list(launch.unchecked.value) }} still {{ launch.unchecked.value.length === 1 ? 'exists' : 'exist' }} could not be checked.</p>
            <Notice v-if="versionText" tone="info" class="mb-4" data-version-note>{{ versionText }}</Notice>
            <p v-if="lostText && !hasSettings" class="mb-4 text-xs text-muted-foreground" data-lost>{{ lostText }}</p>
            <Notice v-if="launch.sheetOffer.value && offerField" tone="info" class="mb-4 flex flex-wrap items-center gap-2" data-sheet-offer>
              <span class="flex-1">{{ formatCount(launch.sheetOffer.value.files.length) }} picked FASTQ {{ launch.sheetOffer.value.files.length === 1 ? 'file fits' : 'files fit' }} {{ offerField.title }} as a sample sheet.</span>
              <Button variant="outline" size="sm" @click="reviewSheet(launch.sheetOffer.value.pointer, launch.sheetOffer.value.files)">Review sample sheet</Button>
            </Notice>
            <Notice v-if="deskLeft.length" tone="warning" class="mb-4" :lines="deskLeft.map((file) => `${file.name}: ${file.reason}`)" data-desk-left>
              {{ formatCount(deskLeft.length) }} selected {{ deskLeft.length === 1 ? 'file is' : 'files are' }} not used here.
            </Notice>
            <Notice v-else-if="launch.unmatched.value.length && !fromDesk" tone="warning" class="mb-4" data-unmatched>
              {{ formatCount(launch.unmatched.value.length) }} picked {{ launch.unmatched.value.length === 1 ? 'item fits' : 'items fit' }} no input of this workflow.
            </Notice>
            <SchemaForm
              v-if="launch.form.value"
              :form="launch.form.value"
              :values="launch.values.value"
              :bindings="launch.bindings.value"
              :diagnostics="launch.byField.value"
              :gone="launch.gone.value"
              part="inputs"
              @set="launch.setField"
              @bind="(pointer: string, pins: PinnedInput[], many: boolean) => launch.bind(pointer, pins, many)"
              @sheet="reviewSheet"
            />
            </div>
          </section>
          <section v-if="hasSettings"  data-settings>
            <SectionHeading title="Settings" :icon="SlidersHorizontal">
              <template v-if="launch.earlier.value.length || launch.earlierMore.value" #actions>
                <SearchableSelect
                  model-value=""
                  :options="earlierOptions"
                  aria-label="Use the settings of an earlier run"
                  class="w-72 text-xs"
                  :disabled="launch.filling.value"
                  @update:model-value="(value: string) => value && launch.fillSettings(value)"
                />
                <Button v-if="launch.earlierMore.value" variant="outline" size="sm" :disabled="launch.earlierLoading.value" @click="launch.loadOlderRuns()">Read older runs</Button>
              </template>
            </SectionHeading>
            <div class="surface p-5">
            <p v-if="filledText && launch.filledFrom.value && !launch.filledFrom.value.withInputs" class="mb-3 text-xs text-muted-foreground" data-carry>{{ filledText }}</p>
            <p v-if="lostText" class="mb-3 text-xs text-muted-foreground" data-lost>{{ lostText }}</p>
            <SchemaForm
              v-if="launch.form.value"
              :form="launch.form.value"
              :values="launch.values.value"
              :bindings="launch.bindings.value"
              :diagnostics="launch.byField.value"
              part="settings"
              @set="launch.setField"
              @bind="(pointer: string, pins: PinnedInput[], many: boolean) => launch.bind(pointer, pins, many)"
              @sheet="reviewSheet"
            />
            </div>
          </section>
          <section>
            <SectionHeading title="Results" :icon="FileOutput" />
            <div class="surface p-5">
            <Notice v-if="launch.outputProblem.value && !launch.missing.value.length" tone="warning" class="mb-4">{{ launch.outputProblem.value }}</Notice>
            <OutputTargetCard
              :target="launch.output.value"
              :crate="launch.crate.value"
              :dataset="launch.dataset.value"
              :group-id="activeGroupId"
              :dataset-problem="launch.datasetProblem.value"
              :local-client="runTarget.localClient.value"
              :local-node="runTarget.local.value ? launch.runNode.value : null"
              @update:target="launch.chooseOutput"
              @update:crate="(on: boolean) => (launch.crate.value = on)"
              @update:dataset="(next) => (launch.dataset.value = next)"
            />
            </div>
          </section>
          <section data-vault-secrets>
            <!-- Most runs need no secret, so without one the section is a single row. -->
            <div v-if="!launch.secretRows.value.length && !launch.secretsProblem.value" class="surface flex items-center gap-3 px-5 py-3" data-no-secrets>
              <IconTile :icon="Key" size="sm" />
              <h2 class="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground">Vault secrets <InfoHint :label="SECRETS_INFO" name="About Vault secrets" /></h2>
              <span class="flex-1 text-sm text-muted-foreground">None</span>
              <Button variant="outline" size="sm" data-add-secret @click="launch.secretRows.value.push({ name: '', binding: null })"><Plus class="size-3.5" /> Add secret</Button>
            </div>
            <template v-else>
            <SectionHeading title="Vault secrets" :icon="Key" :info="SECRETS_INFO">
              <template #actions>
                <Button variant="outline" size="sm" data-add-secret @click="launch.secretRows.value.push({ name: '', binding: null })"><Plus class="size-3.5" /> Add secret</Button>
              </template>
            </SectionHeading>
            <div class="surface p-5">
            <div v-for="(row, index) in launch.secretRows.value" :key="index" class="mb-3 flex flex-wrap items-start gap-2 last:mb-0" data-secret-row>
              <Input v-model="row.name" class="w-48 font-mono" autocomplete="off" placeholder="Name in the workflow" :aria-label="`Secret name ${index + 1}`" />
              <SecretBindingPicker :model-value="row.binding" :group-id="activeGroupId" :label="`Stored secret ${index + 1}`" class="min-w-0 flex-1" @update:model-value="(value) => (row.binding = value)" />
              <IconButton label="Remove secret" @click="launch.secretRows.value.splice(index, 1)"><Trash2 class="size-3.5" /></IconButton>
            </div>
            <Notice v-if="launch.secretsProblem.value" tone="warning" data-secrets-problem>{{ launch.secretsProblem.value }}</Notice>
            </div>
            </template>
          </section>
        </div>

        <aside class="surface space-y-4 p-5 lg:sticky lg:top-[4.5rem]">
          <div>
            <h2 class="flex items-center gap-2.5 type-card-title">
              <IconTile :icon="stillNeeded.length && !readOnly ? ClipboardList : Server" size="xs" />{{ stillNeeded.length && !readOnly ? `${formatCount(stillNeeded.length)} ${stillNeeded.length === 1 ? 'input' : 'inputs'} missing` : 'Where it runs' }}
            </h2>
            <ul v-if="stillNeeded.length && !readOnly" class="mt-3 space-y-2" data-still-needed>
              <li v-for="entry in needed.filter((item) => !item.ready)" :key="entry.pointer">
                <button type="button" class="group/open flex w-full items-start gap-2 text-left text-sm text-foreground" @click="showField(entry.pointer)"><CircleDashed class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span class="flex-1 group-hover/open:underline">{{ entry.title }}</span><ArrowRight class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /></button>
              </li>
            </ul>
          </div>
          <dl v-if="!runTarget.local.value && launch.planState.value === 'incomplete' && !launch.pinnedNode.value" class="border-t border-border-subtle pt-4">
            <FactTile :icon="Server" label="Node"><span class="font-normal text-muted-foreground">Pending</span></FactTile>
          </dl>
          <OptionToggle
            v-if="runTarget.available.value"
            :model-value="runTarget.target.value"
            :options="TARGETS"
            aria-label="Run on"
            @update:model-value="(value: string) => (runTarget.target.value = value === 'local' ? 'local' : 'realm')"
          />
          <Notice v-if="desktop && !runTarget.local.value && realmOffline" tone="warning" title="Realm unreachable" data-offline>
            Realm unreachable. Run unavailable.{{ runTarget.available.value ? ' Run locally' : '' }}
          </Notice>
          <p v-if="runTarget.local.value" class="text-xs text-muted-foreground">The run reads the pinned versions from the realm and keeps its results on this computer until you publish them.</p>
          <Notice v-if="readOnly" tone="info" data-read-only>You may read this workflow but not start runs in {{ groupName }}.</Notice>
          <WorkflowPlanPreview
            :plan="launch.plan.value"
            :state="launch.planState.value"
            :error="launch.planError.value"
            :pinned-node="launch.pinnedNode.value"
            :placeable="!runTarget.local.value"
            :earlier="runTarget.local.value ? '' : earlierText"
            :startable="!readOnly"
            :can-run="launch.offersRuns"
            @update:pinned-node="(node: string) => (launch.pinnedNode.value = node)"
          />
          <Notice v-if="launch.submitError.value" tone="error">{{ launch.submitError.value }}</Notice>
          <label v-if="!readOnly && (Object.keys(launch.bindings.value).length || launch.startedRemembered.value)" class="flex items-center gap-2 text-xs text-foreground">
            <input v-model="launch.rememberInputs.value" type="checkbox" />Save input defaults
          </label>
          <Button v-if="!readOnly" class="w-full max-lg:hidden" :disabled="blocked" @click="run">
            <Spinner v-if="launch.submitting.value" label="Starting" class="text-current" />
            <Play v-else class="size-4" />
            Run
          </Button>
        </aside>
        <RunBar v-if="!readOnly" :next="firstOpen?.title" :running="launch.submitting.value" :disabled="blocked" @go="firstOpen && showField(firstOpen.pointer)" @run="run" />
      </div>
    </div>

    <SampleSheetPreviewDialog
      v-if="sheet && sheetField"
      :open="Boolean(sheet)"
      :field="sheetField"
      :files="sheet.files"
      :group-id="activeGroupId ?? ''"
      :target-node="launch.runNode.value"
      @update:open="(open: boolean) => { if (!open) sheet = null }"
      @bind="useSheet"
    />
  </div>
</template>
