<script setup lang="ts">
// Starting a workflow: its inputs as a form from the version's JSON Schema, where the results go,
// and beside them where the run would go and what moves, planned while the form changes.
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import Notice from '@/components/ui/Notice.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import OutputTargetCard from '@/components/compute/workflows/OutputTargetCard.vue'
import SampleSheetPreviewDialog from '@/components/compute/workflows/SampleSheetPreviewDialog.vue'
import SchemaForm from '@/components/compute/workflows/SchemaForm.vue'
import WorkflowPlanPreview from '@/components/compute/workflows/WorkflowPlanPreview.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useAruna } from '@/composables/useAruna'
import { useDeviceSync } from '@/composables/useDeviceSync'
import { useWorkflowLaunch } from '@/composables/useWorkflowLaunch'
import { useWorkflowLaunchContext } from '@/composables/useWorkflowLaunchContext'
import type { PinnedInput } from '@/lib/api/workflows'
import { formatCount } from '@/lib/formatCount'
import { formFields } from '@/lib/workflows/schemaForm'
import { isDesktop } from '@/lib/desktop'
import { FileInput, FolderOutput, MapPin, Play } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const workflowId = computed(() => String(route.params.workflowId ?? ''))
const version = computed(() => (typeof route.query.version === 'string' ? route.query.version : ''))
// Data picked in Data or a dataset arrives once, for this workflow, and fills the matching inputs.
const handoff = useWorkflowLaunchContext().take(workflowId.value)
const launch = useWorkflowLaunch({ workflowId, version, groupId: computed(() => activeGroupId.value), handoff })
const { runTarget } = launch
// The run belongs to the header group and is counted against it.
const { myGroups } = useAruna()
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
const versionOptions = computed(() => launch.versions.value.map((entry) => ({ value: entry.version, label: entry.version })))
function chooseVersion(next: string) {
  void router.replace({ query: { ...route.query, version: next === launch.workflow.value?.latest_version ? undefined : next } })
}

const name = computed(() => launch.workflow.value?.name ?? 'Workflow')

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
const blocked = computed(() => launch.loadState.value !== 'ready' || launch.submitting.value || (!runTarget.local.value && realmOffline.value))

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
      :title="`Run ${name}`"
      :crumbs="[{ label: 'Workflows', to: { name: 'compute', query: { tab: 'workflows' } } }, { label: name, to: { name: 'workflow-detail', params: { workflowId } } }, { label: 'Run' }]"
      :docs="{ topic: 'compute-run', section: 'One page, six sections' }"
    />

    <div class="w-full px-4 py-6 sm:px-6">
      <SectionSkeleton v-if="launch.loadState.value === 'loading'" />
      <ErrorPanel v-else-if="launch.loadState.value === 'error'" :message="launch.loadError.value || 'The workflow could not be read.'" @retry="launch.reload" />
      <div v-else class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div class="min-w-0 space-y-6">
          <section class="surface p-5">
            <SectionHeading title="Inputs" :icon="FileInput">
              <template v-if="versionOptions.length > 1" #actions>
                <Select :model-value="launch.version.value" :options="versionOptions" label="Version" aria-label="Version" class="h-8 w-48 font-mono text-xs" @update:model-value="chooseVersion" />
              </template>
            </SectionHeading>
            <Notice v-if="launch.sheetOffer.value && offerField" tone="info" class="mb-4 flex flex-wrap items-center gap-2" data-sheet-offer>
              <span class="flex-1">{{ formatCount(launch.sheetOffer.value.files.length) }} picked FASTQ {{ launch.sheetOffer.value.files.length === 1 ? 'file fits' : 'files fit' }} {{ offerField.title }} as a sample sheet.</span>
              <Button variant="outline" size="sm" @click="reviewSheet(launch.sheetOffer.value.pointer, launch.sheetOffer.value.files)">Review sample sheet</Button>
            </Notice>
            <Notice v-if="launch.unmatched.value.length" tone="warning" class="mb-4" data-unmatched>
              {{ formatCount(launch.unmatched.value.length) }} picked {{ launch.unmatched.value.length === 1 ? 'item fits' : 'items fit' }} no input of this workflow.
            </Notice>
            <SchemaForm
              v-if="launch.form.value"
              :form="launch.form.value"
              :values="launch.values.value"
              :bindings="launch.bindings.value"
              :diagnostics="launch.byField.value"
              @set="launch.setField"
              @bind="(pointer: string, pins: PinnedInput[], many: boolean) => launch.bind(pointer, pins, many)"
              @sheet="reviewSheet"
            />
          </section>
          <section class="surface p-5">
            <SectionHeading title="Results" :icon="FolderOutput" />
            <OutputTargetCard
              :target="launch.output.value"
              :crate="launch.crate.value"
              :dataset="launch.dataset.value"
              :group-id="activeGroupId"
              :dataset-problem="launch.datasetProblem.value"
              @update:target="launch.chooseOutput"
              @update:crate="(on: boolean) => (launch.crate.value = on)"
              @update:dataset="(next) => (launch.dataset.value = next)"
            />
          </section>
        </div>

        <aside class="surface space-y-4 p-5 lg:sticky lg:top-4">
          <SectionHeading title="Where it runs" :icon="MapPin" />
          <p v-if="groupName" class="text-xs text-muted-foreground" data-group>Group: <span class="text-foreground">{{ groupName }}</span></p>
          <OptionToggle
            v-if="runTarget.available.value"
            :model-value="runTarget.target.value"
            :options="TARGETS"
            aria-label="Run on"
            @update:model-value="(value: string) => (runTarget.target.value = value === 'local' ? 'local' : 'realm')"
          />
          <Notice v-if="desktop && !runTarget.local.value && realmOffline" tone="warning" title="Realm unreachable" data-offline>
            This computer cannot reach the realm now, so a realm run cannot start.{{ runTarget.available.value ? ' Run it on this computer instead.' : '' }}
          </Notice>
          <p v-if="runTarget.local.value" class="text-xs text-muted-foreground">The run reads the pinned versions from the realm and keeps its results on this computer until you publish them.</p>
          <p v-else-if="launch.routeNode.value" class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Planned and started on <NodeLabel :node-id="launch.routeNode.value" />, which holds the first input.
          </p>
          <WorkflowPlanPreview
            :plan="launch.plan.value"
            :state="launch.planState.value"
            :error="launch.planError.value"
            :pinned-node="launch.pinnedNode.value"
            :placeable="!runTarget.local.value"
            @update:pinned-node="(node: string) => (launch.pinnedNode.value = node)"
          />
          <Notice v-if="launch.submitError.value" tone="error">{{ launch.submitError.value }}</Notice>
          <Button class="w-full" :disabled="blocked" @click="run">
            <Spinner v-if="launch.submitting.value" label="Starting" class="text-current" />
            <Play v-else class="size-4" />
            Run
          </Button>
        </aside>
      </div>
    </div>

    <SampleSheetPreviewDialog
      v-if="sheet && sheetField"
      :open="Boolean(sheet)"
      :field="sheetField"
      :files="sheet.files"
      :group-id="activeGroupId ?? ''"
      @update:open="(open: boolean) => { if (!open) sheet = null }"
      @bind="useSheet"
    />
  </div>
</template>
