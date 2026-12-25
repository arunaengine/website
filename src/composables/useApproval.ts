// What the open approval says, with what the portal holds and what it reads of the stored thing: the
// bucket's node, the file or the dataset a call would replace or delete, the run it would cancel. A read
// that fails leaves its fact unknown, and an answer for an earlier call or session is dropped.
import { computed, ref, watch, type Ref } from 'vue'
import { loadRoCrate } from '@/composables/aruna/crates'
import { getMetadataDocument } from '@/composables/aruna/documents'
import { discoverableGroups, myGroups } from '@/composables/aruna/groups'
import { searchBuckets } from '@/composables/aruna/search'
import { apiBaseUrl, authToken, sessionEpoch } from '@/composables/aruna/state'
import { useAssistantEditor } from '@/composables/useAssistantEditor'
import { useAssistantNotebook } from '@/composables/useAssistantNotebook'
import { useAssistantProfileForm } from '@/composables/useAssistantProfileForm'
import { useAssistantRunForm } from '@/composables/useAssistantRunForm'
import { useAssistantSql } from '@/composables/useAssistantSql'
import { lookupBuckets } from '@/composables/useBucketCount'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { approvalText, NOTHING_READ, type ApprovalText, type Portal, type Stored } from '@/lib/assistant/approvalText'
import type { ArtifactRef } from '@/lib/assistant/renderTools'
import type { ApprovalRequest } from '@/lib/assistant/types'
import { findEntity, removeEntity, typeName, type DraftEntity } from '@/lib/crate/editor'
import { getJob, jobLabel } from '@/lib/jobs'
import { stateWord } from '@/lib/terms'
import { relativeTime } from '@/lib/utils'

/** Reads the start of a stored file; null when there is no such file. The chat lends its own reader. */
export type FileReader = (ref: ArtifactRef) => Promise<{ size?: number; text?: string } | null>

const FILE_TOOLS = new Set(['write_object', 'delete_object'])
const DATASET_TOOLS = new Set(['replace_dataset', 'delete_dataset', 'update_profile'])

function usePortal(): Portal {
  const { nodeById, displayName } = useRealmNodes()
  const { bridge: editor } = useAssistantEditor()
  const { bridge: runForm } = useAssistantRunForm()
  const { bridge: profileForm } = useAssistantProfileForm()
  const { bridge: notebook } = useAssistantNotebook()
  const { bridge: sql } = useAssistantSql()
  const nameOf = (entity: DraftEntity) => entity.properties.name?.[0]?.value ?? ''
  return {
    group: (id) => [...myGroups.value, ...discoverableGroups.value].find((group) => group.id === id)?.name || null,
    node: (id) => (nodeById(id) ? displayName(id) : null),
    entity: (id) => {
      const draft = editor.value?.draft()
      const entity = draft && findEntity(draft, id)
      return entity ? { name: nameOf(entity), type: entity.types.map(typeName).join(', '), links: removeEntity(draft, id).removed.length } : null
    },
    runForm: () => runForm.value?.summary() ?? null,
    profileForm: () => profileForm.value?.summary() ?? null,
    notebook: () => notebook.value?.summary() ?? null,
    query: () => sql.value?.summary().sql ?? null,
  }
}

/** The reads one call needs, each bringing what it found; the card shows them as they come. */
function readsOf(request: ApprovalRequest, readFile: FileReader, nodeName: (id: string) => string, isLocalNode: (id: string) => boolean): Array<() => Promise<Partial<Stored>>> {
  const input = (typeof request.input === 'object' && request.input !== null ? request.input : {}) as Record<string, unknown>
  const text = (name: string) => (typeof input[name] === 'string' ? input[name].trim() : '')
  const bucket = text('bucket')
  const reads: Array<() => Promise<Partial<Stored>>> = []
  if (bucket && !request.changes) {
    const node = text('node_id')
    const holder = lookupBuckets(searchBuckets, bucket, {
      keep: (hit) => !node || hit.node_id === node,
      enough: (found) => (node ? found.length > 0 : found.some((hit) => isLocalNode(hit.node_id))),
    }).then(({ hits }) => (node ? hits[0] : hits.find((hit) => isLocalNode(hit.node_id)) ?? hits[0]))
    reads.push(async () => {
      const hit = await holder
      return hit ? { bucket: { node: nodeName(hit.node_id), group: hit.group_id } } : {}
    })
    if (FILE_TOOLS.has(request.name) && !text('key').endsWith('/')) {
      reads.push(async () => {
        const hit = await holder
        // The files of another group need a session of that group, which an approval never opens.
        if (!hit || hit.group_id !== activeGroupId.value) return {}
        return { file: await readFile({ bucket, key: text('key'), nodeId: hit.node_id }) }
      })
    }
  }
  const id = text('id')
  if (id && DATASET_TOOLS.has(request.name)) {
    reads.push(async () => {
      const [summary, crate] = await Promise.all([getMetadataDocument(id), loadRoCrate(id, { force: true })])
      return { dataset: { crate, groupId: summary.group_id, public: summary.public } }
    })
  }
  if (id && request.name === 'cancel_job') {
    reads.push(async () => {
      const job = await getJob(id, { baseUrl: apiBaseUrl.value, token: authToken.value })
      return { run: { label: jobLabel(job), state: stateWord(job.state), sent: relativeTime(job.created_at) } }
    })
  }
  return reads
}

/** The words of the open approval; null while none waits. */
export function useApproval(request: Ref<ApprovalRequest | null>, readFile: FileReader): Ref<ApprovalText | null> {
  const portal = usePortal()
  const { displayName, isLocalNode } = useRealmNodes()
  const stored = ref<Stored>(NOTHING_READ)
  watch(() => request.value?.id, async (id) => {
    stored.value = NOTHING_READ
    const asked = request.value
    if (!id || !asked) return
    const epoch = sessionEpoch.value
    const current = () => request.value?.id === id && sessionEpoch.value === epoch
    const reads = readsOf(asked, readFile, displayName, isLocalNode)
    if (!reads.length) return
    stored.value = { reading: true }
    await Promise.all(reads.map(async (read) => {
      const found = await read().catch(() => null)
      if (found && current()) stored.value = { ...stored.value, ...found }
    }))
    if (current()) stored.value = { ...stored.value, reading: false }
  }, { immediate: true })
  return computed(() => (request.value ? approvalText(request.value, portal, stored.value) : null))
}
