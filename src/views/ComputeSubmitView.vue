<script setup lang="ts">
// The one run page: every part of a run on one form, with its summary beside it.
// No steps and no review page; the request is a dialog away.
import Button from '@/components/ui/Button.vue'
import { Library } from '@lucide/vue'
import { computed, nextTick, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Notice from '@/components/ui/Notice.vue'
import AskAiButton from '@/components/assistant/AskAiButton.vue'
import ComputeGates from '@/components/compute/ComputeGates.vue'
import RerunPrefillNote from '@/components/compute/RerunPrefillNote.vue'
import TesDataRefDialog from '@/components/compute/TesDataRefDialog.vue'
import RunBasics from '@/components/compute/run/RunBasics.vue'
import ExecutorCard from '@/components/compute/run/ExecutorCard.vue'
import ScriptCard from '@/components/compute/run/ScriptCard.vue'
import FilesystemCard from '@/components/compute/run/FilesystemCard.vue'
import ResourcesCard from '@/components/compute/run/ResourcesCard.vue'
import PlacementCard from '@/components/compute/run/PlacementCard.vue'
import RunFooter from '@/components/compute/run/RunFooter.vue'
import RequestDialog from '@/components/compute/run/RequestDialog.vue'
import ScriptPickerDialog from '@/components/compute/run/ScriptPickerDialog.vue'
import SaveRunDialog from '@/components/compute/SaveRunDialog.vue'
import SavedRunStart from '@/components/compute/run/SavedRunStart.vue'
import { useTes, isTesUnsupported } from '@/composables/useTes'
import { useAruna } from '@/composables/useAruna'
import { useWorkflowGroups } from '@/composables/useWorkflowCatalog'
import { useComputeDataView } from '@/composables/useComputeDataView'
import { useCustomRun } from '@/composables/useCustomRun'
import { useDatabases } from '@/composables/useDatabases'
import { useRealm } from '@/composables/useRealm'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useRunTarget } from '@/composables/useRunTarget'
import { useS3 } from '@/composables/useS3'
import { provideRunFormBridge } from '@/composables/useAssistantRunForm'
import { createRunFormBridge } from '@/lib/runFormBridge'
import { defaultPlacement, isNativeBlocked, tesFormToExecutionRequest } from '@/lib/nativeSubmit'
import { submitJob } from '@/lib/jobs'
import { TES_GROUP_TAG, inputNodes, listedVersions, nativeInput, parseS3Url, runRoute, taskBuckets, type TesInput, type TesTask } from '@/lib/tes'
import { versionObjectId } from '@/lib/contentIdentity'
import { fromStatus, keyHolder, type DistributedBucket } from '@/lib/distribution'
import { errorMessage } from '@/lib/utils'
import { ApiError, type BucketSearchHit } from '@/lib/api'

const router = useRouter()
const { tesEnabled, busy, createTask, getTask } = useTes()
const { currentUser, myGroups, nodeInfo, searchBuckets, getBucketDistribution, listBucketObjects, sessionEpoch } = useAruna()
// A run is started in a group; a member who may write in none opens this form but starts nothing.
const workflowGroups = useWorkflowGroups()
const readsOnly = computed(() => workflowGroups.groups.value.length > 0 && !workflowGroups.writable.value.length)
const { realm } = useRealm()
const { nodes, nodeById, localNodeId, isTarget, isLocalNode, displayName } = useRealmNodes()
// Desktop only: this computer can run the container itself.
const runTarget = useRunTarget()
const s3 = useS3()
const dataView = useComputeDataView()

const store = useCustomRun({
  runTarget,
  s3,
  myGroups,
  currentUser,
  searchBuckets,
  nodes,
  isTarget,
  isLocalNode,
  getTask,
  dataView,
  realmName: computed(() => realm.value.shortName),
  databases: useDatabases(),
  listBucketObjects,
  realmId: computed(() => nodeInfo.value?.node.realm_id),
})
const {
  groupId,
  task,
  inputs,
  hasScript,
  language,
  reuseSelectedScript,
  selectedScript,
  scriptPath,
  stagedScript,
  stagingBucket,
  stagingNode,
  resultsNode,
  normalizedScriptKey,
  newDependencyConfig,
  dependencyConfigKey,
  problems,
  saveInputDefaults,
  inputDialogOpen,
  inputMountDefault,
  addInputEntry,
  rerunSource,
  rerunNotes,
  rerunError,
  rerunLoading,
  dismissRerun,
  savedStart,
  savedError,
  image,
} = store

// The assistant may read and change this form while the page is open.
provideRunFormBridge(createRunFormBridge(store))

const resourcesCard = ref<InstanceType<typeof ResourcesCard> | null>(null)
const placementCard = ref<InstanceType<typeof PlacementCard> | null>(null)
const requestOpen = ref(false)
const saveOpen = ref(false)
const savedRun = ref(false)
// A new script is stored only when the run starts, so a saved run could not find it yet.
const saveBlocked = computed(() =>
  (hasScript.value && !reuseSelectedScript.value) || newDependencyConfig.value ? 'Start the run before saving its script from run details.' : null,
)
/** The nodes of the picked inputs, a stored script and the chosen results buckets, as `SavedRun.nodes` keeps them. */
function pickedNodes(): Map<string, string> {
  const nodes = inputNodes(inputs.value)
  const script = hasScript.value && reuseSelectedScript.value ? selectedScript.value : null
  const node = script && script.nodeId !== undefined && !script.ref ? script.nodeId ?? localNodeId.value : null
  if (node) nodes.set(scriptPath.value, node)
  for (const output of task.value.outputs ?? []) {
    const chosen = resultsNode(parseS3Url(output.url)?.bucket ?? '')
    const results = chosen === undefined ? null : chosen ?? localNodeId.value
    if (results) nodes.set(`out:${output.path}`, results)
  }
  return nodes
}
const submitting = ref(false)
const submitError = ref<string | null>(null)

const endpoint = computed(() => (runTarget.local.value ? 'POST /jobs/' : 'POST /ga4gh/tes/v1/tasks'))
const sentTo = computed(() =>
  runTarget.local.value
    ? 'sent to this computer, which runs the container itself'
    : 'sent to the node that holds its buckets; the planner picks the executing node',
)

/** Scrolls to a problem and puts the caret in the field that carries it. */
function jumpTo(section: string, field: string) {
  if (section === 'section-resources') resourcesCard.value?.open()
  if (section === 'section-placement') placementCard.value?.open()
  const page = globalThis.document
  page?.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  void nextTick(() => {
    // A field the open view does not show (the list view of the data has no tree) falls back
    // to the first control of its section, so focus never stays on Run.
    const controls = 'input, select, textarea, button, [tabindex]'
    const target = page?.getElementById(field)
    const focusable = target?.matches(controls) ? target : target?.querySelector<HTMLElement>(controls) ?? page?.getElementById(section)?.querySelector<HTMLElement>(controls)
    focusable?.focus()
  })
}

/** One press of Run: whether its request left the page, and whether its session still holds. */
interface Submission {
  sent: boolean
  current: () => boolean
}

/**
 * Sends the run to this computer as a native job, which is the only surface
 * that accepts a local target. Answers false when the realm is the target.
 */
async function submitLocally(draft: TesTask, submission: Submission): Promise<boolean> {
  const client = runTarget.localClient.value
  if (!client) return false
  const mapping = tesFormToExecutionRequest({
    groupId: groupId.value,
    task: draft,
    placement: defaultPlacement(),
  })
  if (isNativeBlocked(mapping)) {
    submitError.value = mapping.blocked
    return true
  }
  submission.sent = true
  const created = await submitJob({ ...mapping.request, target: 'local' }, client)
  if (submission.current()) void router.push({ name: 'run', params: { jobId: created.job_id } })
  return true
}

/** Every node holding a bucket of this name, of one group when given, read to the last page. */
async function bucketHolders(name: string, groupId?: string): Promise<{ nodes: string[]; partial: boolean; ranges: DistributedBucket[] }> {
  const nodes = new Set<string>()
  let partial = false
  const sets: BucketSearchHit[] = []
  const ranges: DistributedBucket[] = []
  let cursor: string | undefined
  const cursors = new Set<string>()
  do {
    const found = await searchBuckets(name, { limit: 50, cursor, groupId })
    if (found.nodes_failed || found.failed_nodes?.length) partial = true
    // Older nodes ignore the group filter, so it is applied here as well.
    const hits = found.hits.filter((hit) => hit.bucket === name && isTarget(hit.node_id) && (!groupId || hit.group_id === groupId))
    for (const hit of hits) nodes.add(hit.node_id)
    sets.push(...hits.filter((hit) => hit.set_id))
    cursor = found.next_cursor ?? undefined
    if (cursor && cursors.has(cursor)) throw new Error(`The search for bucket ${name} repeated a page. Try again.`)
    if (cursor) cursors.add(cursor)
  } while (cursor)
  // The search shows a distributed bucket once; its node names every ready member.
  for (const hit of new Map(sets.map((entry) => [entry.set_id, entry])).values()) {
    const status = await getBucketDistribution(name, undefined, isLocalNode(hit.node_id) ? null : hit.node_id)
    ranges.push(fromStatus(status))
    for (const member of status.members) if (member.state === 'ready' && isTarget(member.node_id)) nodes.add(member.node_id)
  }
  return { nodes: [...nodes], partial, ranges }
}

/** The nodes that may take the results: the chosen one with the copies of its bucket, or all where none was chosen. */
function resultNodes(choice: string | null | undefined, found: { nodes: string[]; ranges: DistributedBucket[] }): string[] {
  if (choice === undefined) return found.nodes
  const chosen = choice ?? localNodeId.value
  const copies = found.ranges.map((set) => set.members.map((member) => member.nodeId)).find((nodes) => nodes.includes(chosen ?? ''))
  return found.nodes.filter((node) => node === chosen || copies?.includes(node))
}

/** Every current version below a key prefix on one node; `stale` when a lagging copy answered. */
const versionsOn = (bucket: string, prefix: string, nodeId: string) =>
  listedVersions((cursor) => listBucketObjects(bucket, { prefix, cursor, limit: 1000 }, isLocalNode(nodeId) ? null : nodeId))

/** An input of another node, named by the exact versions it reads there; a folder becomes its files. */
async function pinInput(input: TesInput, node: string | undefined, realmId: string, sets: readonly DistributedBucket[] = []): Promise<TesInput[]> {
  const { bucket, key } = parseS3Url(input.url ?? '')!
  if (!node) throw new Error(`No node holds bucket ${bucket}, so the run was not started.`)
  // A key of a distributed bucket is pinned on the node that holds its range, within the chosen node's set.
  const ranges = sets.find((set) => set.members.some((member) => member.nodeId === node))
  const holder = (file: { key: string }) => (ranges && keyHolder(ranges, file.key)) || node
  const pinned = (file: { key: string; versionId: string }) => versionObjectId(realmId, holder(file), bucket, file.key, file.versionId)
  if (input.type !== 'DIRECTORY' && !key.endsWith('/')) {
    const file = (await versionsOn(bucket, key, node)).files.find((entry) => entry.key === key)
    if (!file) throw new Error(`${bucket}/${key} was not found on ${displayName(node)}, so the run was not started.`)
    return [{ ...input, url: pinned(file) }]
  }
  const prefix = key.endsWith('/') ? key : `${key}/`
  const listed = await versionsOn(bucket, prefix, node)
  const stale = listed.stale
  // A key ending in a slash marks a folder and holds no file.
  const files = listed.files.filter((file) => !file.key.endsWith('/'))
  // A copy that lags may miss recent files, so the folder is not taken as complete.
  if (stale) {
    throw new Error(`Part of ${bucket}/${prefix} on ${displayName(node)} is listed from a copy that may miss recent files, so the run was not started. Try again later, or pick its files.`)
  }
  if (!files.length) throw new Error(`The folder ${bucket}/${prefix} is empty on ${displayName(node)}, so the run was not started.`)
  const base = input.path.replace(/\/+$/, '')
  return files.map((file) => {
    const relative = file.key.slice(prefix.length)
    return { ...input, name: relative, url: pinned(file), path: `${base}/${relative}`, type: 'FILE' as const }
  })
}

/** Where this page uploads the run's files, read once before the upload starts. */
interface UploadTarget {
  bucket: string
  scriptKey: string
  dependencyKey: string
  nodeId: string | null
}

/** Inputs read from objects this page uploaded, bound to those versions on the upload node. */
function pinUploads(draft: TesTask, target: UploadTarget, uploads: Array<{ key: string; versionId: string | null } | null>): TesTask {
  const done = uploads.filter((upload) => upload !== null)
  if (!done.length) return draft
  const realmId = nodeInfo.value?.node.realm_id
  const { bucket, nodeId } = target
  if (!realmId || !nodeId || done.some((upload) => !upload.versionId)) {
    throw new Error('The uploaded script has no exact version on its node, so the run was not started.')
  }
  const pinned = new Map(done.map((upload) => [`s3://${bucket}/${upload.key}`, versionObjectId(realmId, nodeId, bucket, upload.key, upload.versionId!)]))
  return { ...draft, inputs: (draft.inputs ?? []).map((input) => (input.url && pinned.has(input.url) ? { ...input, url: pinned.get(input.url) } : input)) }
}

/**
 * The run as the receiving node reads it, and that node's API; undefined keeps the connected node.
 * `chosen` names the node of each results bucket as `resultsNode` did when the run was drafted.
 */
async function routeRun(draft: TesTask, sources: ReadonlyMap<string, string>, chosen: ReadonlyMap<string, string | null | undefined>): Promise<{ draft: TesTask; base: string | undefined }> {
  const { inputs, outputs } = taskBuckets(draft)
  const names = [...new Set([...inputs, ...outputs])]
  // Results are written to a bucket of the run's own group.
  const group = draft.tags?.[TES_GROUP_TAG]
  const found = new Map(await Promise.all(names.map(async (name) =>
    [name, await bucketHolders(name, outputs.includes(name) ? group : undefined)] as const)))
  const holders = new Map([...found].map(([name, entry]) => [name, outputs.includes(name) ? resultNodes(chosen.get(name), entry) : entry.nodes] as const))
  // A node that did not answer may hold what is missing, so the lookup is unknown, not empty.
  const unavailable = (name: string) =>
    new Error(`The bucket lookup did not reach every node, so the node holding ${name} is unknown. The run was not started; try again.`)
  const missing = names.find((name) => !holders.get(name)?.length)
  if (missing && !found.get(missing)!.partial && found.get(missing)!.nodes.length) {
    throw new Error(`${displayName(chosen.get(missing) ?? localNodeId.value ?? '')} no longer holds bucket ${missing}, so the run was not started.`)
  }
  if (missing) throw found.get(missing)!.partial ? unavailable(missing) : new Error(`No node holds bucket ${missing}, so the run was not started.`)
  const route = runRoute(draft, holders, localNodeId.value)
  const partial = outputs.find((name) => found.get(name)!.partial)
  if (!route && partial) throw unavailable(partial)
  if (!route) throw new Error('Run not started. Choose result buckets on one node.')
  // A pick is read on the node it was listed on, though the receiving node has a bucket of the same name.
  const receiving = route.node ?? localNodeId.value
  const bucketOf = (input: TesInput) => (input.url?.startsWith('s3://') ? parseS3Url(input.url)?.bucket : undefined)
  // An input that names no node stays one of the connected node where only the results were sent elsewhere.
  const moved = outputs.some((name) => chosen.get(name) !== undefined)
  const source = (input: TesInput) => (bucketOf(input) ? sources.get(input.path) : undefined)
    ?? (moved && found.get(bucketOf(input) ?? '')?.nodes.includes(localNodeId.value ?? '') ? localNodeId.value ?? undefined : undefined)
  const pinned = (input: TesInput) => {
    const bucket = bucketOf(input)
    const node = source(input)
    return Boolean(bucket) && (node ? node !== receiving : route.pin.includes(bucket!))
  }
  if ((draft.inputs ?? []).some(pinned)) {
    const realmId = nodeInfo.value?.node.realm_id
    if (!realmId) throw new Error('Realm unknown. Run not started. Retry.')
    const read = (input: TesInput) => {
      const bucket = bucketOf(input)
      if (!bucket || !pinned(input)) return Promise.resolve([input])
      return pinInput(input, source(input) ?? [...(holders.get(bucket) ?? [])].sort()[0], realmId, found.get(bucket)?.ranges)
    }
    draft = { ...draft, inputs: (await Promise.all((draft.inputs ?? []).map(read))).flat() }
  }
  if (!route.node) return { draft, base: undefined }
  const base = nodeById(route.node)?.apiBase
  if (!base) throw new Error(`${displayName(route.node)} holds the run's buckets but names no API address, so the run was not started.`)
  return { draft, base }
}

async function run() {
  // The form holds another script until an earlier run or a template is open.
  if (rerunLoading.value) return
  if (problems.value.length) {
    jumpTo(problems.value[0].section, problems.value[0].field)
    return
  }
  saveInputDefaults()
  submitError.value = null
  submitting.value = true
  // The draft belongs to the session it was started in; another account must not send it.
  const epoch = sessionEpoch.value
  const submission: Submission = { sent: false, current: () => epoch === sessionEpoch.value }
  const fence = () => {
    if (!submission.current()) throw new Error('Session changed. Run not started.')
  }
  try {
    let draft = task.value
    // The form can change while the run is sent, so the chosen nodes are noted with the draft.
    const chosen = new Map(taskBuckets(draft).outputs.map((name) => [name, resultsNode(name)] as const))
    const sources = pickedNodes()
    // The draft names these keys; an edit while a session opens or the upload runs must not change what
    // is stored under them or pinned.
    const remote = stagingNode.value
    const [newScript, scriptType, newConfig] = [hasScript.value && !reuseSelectedScript.value ? stagedScript.value : null, language.value.contentType, newDependencyConfig.value]
    const target: UploadTarget = {
      bucket: stagingBucket.value.trim(),
      scriptKey: normalizedScriptKey.value,
      dependencyKey: dependencyConfigKey.value,
      nodeId: s3.nodeIdFor(remote),
    }
    // The staging bucket gets the files through a session of its own node, not the one a picker opened.
    const reference = remote || newScript !== null || newConfig ? await s3.referenceForNode(remote, groupId.value) : undefined
    const put = (key: string, text: string, type: string) =>
      s3.putTextObject(target.bucket, key, text, type, remote, reference)
    const [scriptUpload, dependencyUpload] = await Promise.all([
      newScript !== null ? put(target.scriptKey, newScript, scriptType) : Promise.resolve(null),
      newConfig ? put(target.dependencyKey, newConfig, 'application/json') : Promise.resolve(null),
    ])
    if (runTarget.local.value) {
      const sourceNodeId = target.nodeId
      if (!sourceNodeId) throw new Error('The realm node for staged inputs is not available.')
      const localInputs = (draft.inputs ?? []).map(nativeInput)
      if (scriptUpload?.versionId && localInputs[0]) {
        localInputs[0] = { ...localInputs[0], source_node_id: sourceNodeId, version_id: scriptUpload.versionId }
      }
      if (dependencyUpload?.versionId && localInputs[1]) {
        localInputs[1] = { ...localInputs[1], source_node_id: sourceNodeId, version_id: dependencyUpload.versionId }
      }
      if (localInputs.some((input) => !input.source_node_id || !input.version_id)) {
        throw new Error('Realm data inputs need an exact version for a local run.')
      }
      draft = { ...draft, inputs: localInputs }
    }
    fence()
    if (await submitLocally(draft, submission)) return
    // The uploads sit on the staging bucket's node; another node must read exactly those versions.
    draft = pinUploads(draft, target, [
      scriptUpload && { key: target.scriptKey, versionId: scriptUpload.versionId },
      dependencyUpload && { key: target.dependencyKey, versionId: dependencyUpload.versionId },
    ])
    const routed = await routeRun(draft, sources, chosen)
    fence()
    submission.sent = true
    const created = await createTask(routed.draft, routed.base)
    if (submission.current()) void router.push({ name: 'task', params: { taskId: created.id } })
  } catch (err) {
    // A sent request of an earlier session is not this page's to report.
    if (!submission.current()) {
      if (!submission.sent) submitError.value = 'Session changed. Run not started.'
      return
    }
    // Only a node's refusal says a sent run did not start; anything else leaves it unknown.
    if (submission.sent && !(err instanceof ApiError && err.status < 500)) {
      submitError.value = `Run status unknown (${errorMessage(err)}). Check the run list before starting again.`
      return
    }
    submitError.value = isTesUnsupported(err) ? `This node does not accept runs. ${errorMessage(err)}` : errorMessage(err)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div>
    <PageHeader title="New run" :crumbs="[{ label: 'New run' }]" :docs="{ topic: 'compute-run', section: 'Set up the run' }">
      <template #actions>
        <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'compute', query: { tab: 'catalog' } }"><Library class="h-3.5 w-3.5" /> Catalog</RouterLink></Button>
        <AskAiButton label="Build with the assistant" prompt="Help me set up this run." subject="the run form" />
      </template>
    </PageHeader>

    <ComputeGates
      :enabled="tesEnabled"
      disabled-description="Set features.tes to true in portal-config.json for this deployment; Compute then targets any node that accepts runs."
      sign-in-title="Sign in to start a run"
      sign-in-description="Starting a run is an authenticated operation."
      redirect-to="/app/compute/new"
    >
      <div class="grid w-full items-start gap-6 page-x py-6 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div class="min-w-0 space-y-8">
          <Notice v-if="readsOnly" tone="info">No group allows runs</Notice>
          <RerunPrefillNote
            :loading="rerunLoading"
            :error="rerunError"
            :source="rerunSource"
            :notes="rerunNotes"
            @dismiss="dismissRerun"
          />

          <Notice v-if="savedError" tone="error">{{ savedError }}</Notice>
          <SavedRunStart v-if="savedStart" />
          <template v-else>
            <ExecutorCard />
            <ScriptCard v-if="hasScript" />
            <RunBasics />
            <FilesystemCard />
            <ResourcesCard ref="resourcesCard" />
          </template>
          <PlacementCard ref="placementCard" />

          <Notice v-if="submitError" tone="error">{{ submitError }}</Notice>
        </div>

        <RunFooter
          v-if="!readsOnly"
          :running="submitting || busy"
          :saved="savedRun"
          :error="submitError"
          @run="run"
          @save="saveOpen = true"
          @show-request="requestOpen = true"
          @jump="jumpTo"
        />
      </div>
    </ComputeGates>

    <RequestDialog v-model:open="requestOpen" :endpoint="endpoint" :sent-to="sentTo" />
    <TesDataRefDialog v-model:open="inputDialogOpen" mode="input" :mount-default="inputMountDefault" @add="addInputEntry" />
    <ScriptPickerDialog />
    <SaveRunDialog v-model:open="saveOpen" :task="task" :nodes="pickedNodes()" :blocked="saveBlocked" @saved="savedRun = true" />
  </div>
</template>
