// What the builder offers for one group: the nodes that host applets for it, its buckets with the node
// that holds each, its workflows with an Applet trigger, its Datasets that can keep the source, and the
// CSV and TSV files of a bucket. Loading and failed lists never read as empty.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { useHostedWorkflows } from '@/components/compute/starts/hosted'
import { listGroupMetadata } from '@/composables/aruna/catalog'
import { mapMetadataDoc } from '@/composables/aruna/mapping'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useS3 } from '@/composables/useS3'
import { ownRolesWrite } from '@/lib/groupAdmin'
import { useStudioChoices, type ChoiceState } from '@/composables/useStudioChoices'
import { useHosting } from './hosting'

export type { HostChoice } from './hosting'

export interface FileChoice {
  key: string
  size: number
}

/** The files of a bucket the builder looks at before it asks for a typed path instead. */
export const MAX_LISTED = 5000
const DATASET_PAGE = 100

export function useBuilderChoices(groupId: Ref<string>) {
  const hosting = useHosting(groupId)
  const s3 = useS3()
  const studio = useStudioChoices(groupId, () => null)
  const flows = useHostedWorkflows(groupId)

  const { userInfo } = useAruna()
  const datasets = shallowRef<Array<{ id: string; name: string; path: string }>>([])
  const datasetState = ref<ChoiceState>('loading')
  let generation = 0

  async function load() {
    const id = ++generation
    const group = groupId.value
    const epoch = sessionEpoch.value
    const current = () => id === generation && group === groupId.value && epoch === sessionEpoch.value
    datasetState.value = 'loading'
    if (!group) return
    try {
      const found: Array<{ id: string; name: string; path: string }> = []
      for (let offset = 0; ; offset += DATASET_PAGE) {
        const page = await listGroupMetadata(group, { limit: DATASET_PAGE, offset, summary: true })
        if (!current()) return
        found.push(...page.documents.filter((entry) => entry.group_id === group).map((entry) => ({ id: entry.document_id, name: mapMetadataDoc(entry).title, path: entry.document_path })))
        if (page.total_returned < DATASET_PAGE) break
      }
      datasets.value = found.sort((left, right) => left.name.localeCompare(right.name))
      datasetState.value = 'ready'
    } catch {
      if (current()) datasetState.value = 'failed'
    }
  }

  watch([groupId, sessionEpoch], () => void load(), { immediate: true })
  const reload = () => {
    void hosting.reload()
    void load()
  }

  /** The CSV and TSV files of a bucket, read through a session of the node that holds it. */
  async function listFiles(bucket: string, node: string | null): Promise<{ files: FileChoice[]; truncated: boolean }> {
    const reference = await s3.referenceForNode(node, groupId.value)
    const listed = await s3.listObjectsRecursive(bucket, '', MAX_LISTED, node, { reference })
    const files = listed.objects.filter((entry) => /\.(csv|tsv)$/i.test(entry.key)).map((entry) => ({ key: entry.key, size: entry.size ?? 0 }))
    return { files, truncated: listed.truncated }
  }

  const buckets = computed(() => studio.buckets.value.map((hit) => ({ bucket: hit.bucket, node: hit.node_id })).sort((left, right) => left.bucket.localeCompare(right.bucket)))
  /** Workflows that start by themselves on an Applet trigger, the only ones a submission can start. */
  const starters = computed(() => flows.items.value.filter((automation) => automation.spec.triggers.some((trigger) => trigger.kind === 'applet_submission')))
  const startersState = computed<ChoiceState>(() => (!flows.loaded.value ? 'loading' : flows.failed.value.length ? 'failed' : 'ready'))
  const workflowName = (id: string) => flows.items.value.find((entry) => entry.automation_id === id)?.name ?? null
  const datasetName = (id: string) => datasets.value.find((entry) => entry.id === id)?.name ?? null
  // The node checks WRITE on the group's metadata path of a document, so the portal offers by the same path.
  const writesMeta = (path: string) => {
    const info = userInfo.value
    const roles = info?.groups.find((entry) => entry.group_id === groupId.value)?.roles ?? []
    return Boolean(info) && ownRolesWrite(roles, `/${info!.realm.realm_id}/g/${groupId.value}/meta/${path}`)
  }
  /** The Datasets this person may commit to, by the path their document has. */
  const writable = computed(() => datasets.value.filter((entry) => writesMeta(entry.path)))
  /** Whether this person may create the Dataset for an applet's files, which lives below applets/. */
  const mayCreateDataset = computed(() => writesMeta('applets/new'))

  /** Keeps the node of a chosen bucket at once: this page has no form that can be cancelled. */
  function remember(choice: Parameters<typeof studio.remember>[0]) {
    studio.remember(choice)
    studio.settle(true)
  }

  return {
    hosts: hosting.hosts, hostState: hosting.hostState, hostsUnread: hosting.hostsUnread, datasets, datasetState,
    buckets, bucketState: studio.bucketState, nodeOf: studio.nodeOf, remember, find: studio.find, starters, startersState,
    workflowName, datasetName, listFiles, reload, writable, mayCreateDataset,
    client: (nodeId: string | null) => nodeClientReady(nodeId, sessionEpoch.value),
  }
}

export type BuilderChoices = ReturnType<typeof useBuilderChoices>
