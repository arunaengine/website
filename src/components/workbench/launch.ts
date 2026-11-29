// Files selected on the Desk, handed once to the launch page a Run in the Start window opens. Each file
// is pinned to the version its node lists now; one that cannot be read is named there with its reason.
// Held in memory only, for one workflow, session and group, as Data hands picks to a launch page.
import { effectScope, shallowRef, watch } from 'vue'
import { listBucketObjects } from '@/composables/aruna/storage'
import { useAruna } from '@/composables/useAruna'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useWorkflowLaunchContext, type LaunchHandoff } from '@/composables/useWorkflowLaunchContext'
import type { AutomationSpec } from '@/lib/api/automations'
import type { StartField } from '@/lib/automations/starting'
import { formatOfItem, type LaunchItem } from '@/lib/workflows/launchMatch'
import { termId } from '@/lib/workflows/portCompat'
import { fieldKind, type Schema } from '@/lib/workflows/schemaForm'
import { truncateMiddle } from '@/lib/utils'
import { failureOf } from './files/reads'
import type { FileRef } from './types'

/** A selected file a launch page does not use, and why, in words a person reads. */
export interface LeftFile {
  name: string
  reason: string
}

/** The launch page of one workflow, or the start by hand of a workflow with more steps. */
export type LaunchTarget = { workflowId: string } | { automationId: string }

export interface HandedFiles {
  items: LaunchItem[]
  left: LeftFile[]
}

interface Held extends HandedFiles {
  target: string
  epoch: number
  groupId: string
  /** What the workflow launch page takes; a later hand-over from Data replaces it. */
  handoff: LaunchHandoff | null
}

const held = shallowRef<Held | null>(null)
let installed = false

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch } = useAruna()
    const context = useWorkflowLaunchContext()
    // Files handed in another group or session go, with the picks they gave the launch page.
    watch([sessionEpoch, activeGroupId], () => {
      if (held.value?.handoff && held.value.handoff === context.held.value) context.clear()
      held.value = null
    }, { flush: 'sync' })
  })
}

const keyOf = (target: LaunchTarget) => ('workflowId' in target ? `workflow:${target.workflowId}` : `automation:${target.automationId}`)

/** "plant-genomics-raw/raw/S01_R1.fastq", shortened in the middle when long. */
export const fileName = (file: Pick<FileRef, 'bucket' | 'key'>) => truncateMiddle(`${file.bucket}/${file.key}`, 30, 30)

/** Reads each selected file on the node that holds it, four at a time; a folder is read when the run starts. */
export async function readFiles(files: readonly FileRef[], nodeName: (nodeId: string | null) => string, signal?: AbortSignal): Promise<HandedFiles> {
  const found: Array<LaunchItem | LeftFile> = new Array(files.length)
  let next = 0
  async function worker() {
    while (next < files.length) {
      const at = next++
      found[at] = await readOne(files[at]!, nodeName, signal)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker))
  return {
    items: found.filter((entry): entry is LaunchItem => 'bucket' in entry),
    left: found.filter((entry): entry is LeftFile => 'reason' in entry),
  }
}

async function readOne(file: FileRef, nodeName: (nodeId: string | null) => string, signal?: AbortSignal): Promise<LaunchItem | LeftFile> {
  const name = fileName(file)
  if (!file.nodeId) return { name, reason: 'Its node is not known.' }
  if (!file.key || file.key.endsWith('/')) return { kind: 'folder', bucket: file.bucket, key: file.key, version_id: '', source_node_id: file.nodeId }
  try {
    // The exact key sorts first among the keys that start with it.
    const page = await listBucketObjects(file.bucket, { prefix: file.key, limit: 1 }, file.nodeId, signal)
    const object = page.objects[0]
    if (object?.key !== file.key) return { name, reason: 'It is no longer found.' }
    return { kind: 'file', bucket: file.bucket, key: file.key, version_id: object.version_id, source_node_id: file.nodeId, size_bytes: object.size ?? null, media_type: object.content_type ?? null }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err
    const state = failureOf(err)
    if (state.state === 'denied') return { name, reason: 'You may not read it.' }
    if (state.state === 'gone') return { name, reason: 'Its bucket is no longer found.' }
    if (state.state === 'offline') return { name, reason: `${nodeName(file.nodeId)} did not answer.` }
    return { name, reason: state.state === 'failed' ? state.message : 'It could not be read.' }
  }
}

/** The hand-over between the Start window and a launch page. */
export function useLaunchFiles() {
  install()
  const { sessionEpoch } = useAruna()
  const context = useWorkflowLaunchContext()

  /** Reads the files and keeps them for the target; false when the session or the group changed meanwhile. */
  async function hand(target: LaunchTarget, files: readonly FileRef[], nodeName: (nodeId: string | null) => string): Promise<boolean> {
    const epoch = sessionEpoch.value
    const groupId = activeGroupId.value ?? ''
    const read = await readFiles(files, nodeName)
    if (epoch !== sessionEpoch.value || groupId !== (activeGroupId.value ?? '') || !groupId) return false
    let handoff: LaunchHandoff | null = null
    if ('workflowId' in target) {
      context.stash(target.workflowId, read.items, 'data', groupId)
      handoff = context.held.value
    }
    held.value = { ...read, target: keyOf(target), epoch, groupId, handoff }
    return true
  }

  /**
   * What the Start window handed to this target in this session and group, once; null for a launch page
   * opened in any other way. Call it before the launch page takes its picks.
   */
  function take(target: LaunchTarget): HandedFiles | null {
    const found = held.value
    held.value = null
    if (!found || found.target !== keyOf(target)) return null
    const workflow = 'workflowId' in target
    if (workflow && found.handoff !== context.held.value) return null
    if (found.epoch !== sessionEpoch.value || found.groupId !== (activeGroupId.value ?? '')) {
      if (workflow) context.clear()
      return null
    }
    return { items: found.items, left: found.left }
  }

  return { hand, take }
}

/**
 * Puts handed files into the values of a start by hand: a value that is one whole `{{trigger.<key>}}`
 * of an input taking a file or a folder gets the file's address. The node reads such an address on the
 * node that hosts the workflow, so a file of another node is left out, as is one no value takes.
 */
export function placeFiles(
  spec: Pick<AutomationSpec, 'stages'>,
  fields: readonly StartField[],
  schemas: ReadonlyMap<string, Record<string, unknown> | null>,
  host: string,
  handed: HandedFiles,
  nodeName: (nodeId: string | null) => string,
): { values: Record<string, string>; left: LeftFile[] } {
  const slots = fields.flatMap((field) => {
    const stage = spec.stages.find((entry) => entry.name === field.stage)
    if (!stage || stage.kind !== 'run') return []
    let given: unknown
    try {
      given = JSON.parse(stage.values_json || '{}')
    } catch {
      return []
    }
    if ((given as Record<string, unknown> | null)?.[field.input] !== `{{trigger.${field.key}}}`) return []
    const properties = (schemas.get(`${field.workflowId}@${field.version}`)?.properties ?? {}) as Record<string, Schema>
    const schema = properties[field.input]
    const kind = schema ? fieldKind(schema) : 'any'
    if (kind !== 'file' && kind !== 'directory' && kind !== 'path') return []
    const formats = (Array.isArray(schema!.fileFormat) ? schema!.fileFormat : schema!.fileFormat ? [schema!.fileFormat] : []).map((format) => termId(String(format)))
    return [{ key: field.key, kind, formats }]
  })
  const values: Record<string, string> = {}
  const left = [...handed.left]
  for (const item of handed.items) {
    const name = fileName(item)
    if (item.source_node_id !== host) {
      left.push({ name, reason: `It is on ${nodeName(item.source_node_id)}, and this workflow runs on ${nodeName(host)}.` })
      continue
    }
    const format = formatOfItem(item)
    const slot = slots.find((entry) => !(entry.key in values) && (item.kind === 'folder'
      ? entry.kind !== 'file'
      : entry.kind !== 'directory' && (!entry.formats.length || !format || entry.formats.includes(format))))
    if (!slot) {
      left.push({ name, reason: slots.length ? 'No value of this start takes it.' : 'This start takes no files.' })
      continue
    }
    values[slot.key] = `s3://${item.bucket}/${item.key}`
  }
  return { values, left }
}
