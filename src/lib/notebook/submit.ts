// Builds the POST /compute/jobs body of a notebook session. A session names a
// catalog runtime instead of an image, works in one durable group bucket, and
// stages the dependency list the portal wrote beside the notebook.
import { placementTags } from '@/lib/tes'
import { TES_NETWORK_TAG } from '@/lib/quickRuntimes'
import type { ExecutionInputRequest, SubmitExecutionRequest } from '@/lib/jobs'
import type { NotebookAruna, NotebookMount, NotebookPlacement, NotebookResources } from './nbformat'
import { STORED_MOUNT, dependencyKey, notebookMount } from './document'
import { dependencyFileName, dependencyKind, sessionRuntimeById } from './runtimes'

export const DEFAULT_KERNEL_CPU = 2
export const DEFAULT_KERNEL_RAM = 4 * 1024 ** 3

/** Marks the job as the session behind one notebook. */
export const SESSION_TAG = 'aruna-engine.org/session'
export const SESSION_TAG_VALUE = 'notebook'
/** Placement label that pins a run to one node. */
export const NODE_LABEL_KEY = 'aruna-engine.org/node'
/** The catalog runtime the node recorded on a session job. */
export const SESSION_RUNTIME_TAG = 'aruna-engine.org/session-runtime'

/** The runtime of a notebook session job read from its tags; null for a plain run. */
export function sessionRuntime(tags: Record<string, string> | undefined): string | null {
  if (tags?.[SESSION_TAG] !== SESSION_TAG_VALUE) return null
  return tags[SESSION_RUNTIME_TAG] ?? ''
}

export interface SessionSubmitDraft {
  groupId: string
  /** Shown in the run list; the notebook name reads well here. */
  name: string
  runtime: string
  workspaceBucket: string
  /** Key of the dependency list in the workspace bucket, empty when there is none. */
  dependencyKey?: string
  dependencyKind?: 'requirements' | 'conda' | 'deno'
  resources?: NotebookResources
  placement?: NotebookPlacement
  /** The bucket folder the kernel sees and where; absent means the data/ folder. */
  mount?: NotebookMount
  idempotencyKey: string
  /** A shorter idle timeout than the realm's; the node clamps it. */
  idleAfterMs?: number
}

export function placementLabels(placement: NotebookPlacement | undefined): Record<string, string> {
  const labels: Record<string, string> = { ...(placement?.labels ?? {}) }
  const node = placement?.node?.trim()
  if (node) labels[NODE_LABEL_KEY] = node
  return labels
}

export function sessionSubmitRequest(draft: SessionSubmitDraft): SubmitExecutionRequest {
  const inputs: ExecutionInputRequest[] = []
  if (draft.dependencyKey && draft.dependencyKind) {
    inputs.push({
      bucket: draft.workspaceBucket,
      key: draft.dependencyKey,
      dest_key: dependencyFileName(draft.dependencyKind),
    })
  }
  const request: SubmitExecutionRequest = {
    group_id: draft.groupId.trim(),
    // The node fills image, entrypoint and command from the runtime catalog.
    image: '',
    command: [],
    env: {},
    tags: {
      [SESSION_TAG]: SESSION_TAG_VALUE,
      // Installing declared dependencies needs the network open at start.
      ...(inputs.length ? { [TES_NETWORK_TAG]: 'open' } : {}),
      ...placementTags(placementLabels(draft.placement)),
    },
    workdir: null,
    inputs,
    outputs: [],
    collision_policy: 'reject',
    workspace: { mode: 'existing', bucket: draft.workspaceBucket },
    runtime: draft.runtime,
    session_mount: { ...(draft.mount ?? STORED_MOUNT) },
  }
  const name = draft.name.trim()
  if (name) request.name = name
  const cpu = draft.resources?.cpu_cores ?? DEFAULT_KERNEL_CPU
  if (cpu !== undefined && Number.isInteger(cpu) && cpu > 0) request.cpu_cores = cpu
  const ram = draft.resources?.ram_bytes ?? DEFAULT_KERNEL_RAM
  if (ram !== undefined && Number.isFinite(ram) && ram > 0) request.ram_bytes = Math.floor(ram)
  const kind = draft.placement?.executor_kind?.trim()
  if (kind) request.executor_constraint = kind
  const key = draft.idempotencyKey.trim()
  if (key) request.idempotency_key = key
  if (draft.idleAfterMs !== undefined && draft.idleAfterMs > 0) {
    request.session_idle_after_ms = Math.floor(draft.idleAfterMs)
  }
  return request
}

/** What the session submit still needs, in plain words. */
export function sessionProblems(
  draft: Pick<SessionSubmitDraft, 'groupId' | 'workspaceBucket' | 'runtime'>,
): string[] {
  const problems: string[] = []
  if (!draft.groupId.trim()) problems.push('Pick the group that owns the session.')
  if (!draft.workspaceBucket.trim()) problems.push('Pick the bucket the notebook works in.')
  if (!draft.runtime.trim()) problems.push('Pick a runtime.')
  else if (!sessionRuntimeById(draft.runtime)) problems.push('Pick a runtime this portal knows.')
  return problems
}

/** The dependency list kind this runtime reads, honouring a stored conda file. */
export function declaredKind(meta: NotebookAruna): 'requirements' | 'conda' | 'deno' | null {
  const kind = dependencyKind(meta.runtime ?? '')
  return kind === 'requirements' && meta.dependencies?.kind === 'conda' ? 'conda' : kind
}

/**
 * Everything a start or restart sends, from the notebook's own settings. The
 * toolbar and the assistant both start a session through this.
 */
export function sessionStartDraft(
  meta: NotebookAruna,
  key: string,
  name: string,
): Omit<SessionSubmitDraft, 'idempotencyKey'> & { dependencyText?: string } {
  const kind = declaredKind(meta)
  const declared = meta.dependencies?.kind === kind && meta.dependencies.text.trim() ? meta.dependencies : undefined
  return {
    groupId: meta.group_id,
    name,
    runtime: meta.runtime,
    workspaceBucket: meta.workspace_bucket,
    ...(declared
      ? {
          dependencyKey: dependencyKey(key, declared.kind),
          dependencyKind: declared.kind,
          dependencyText: declared.text,
        }
      : {}),
    resources: meta.resources,
    placement: meta.placement,
    mount: notebookMount(meta),
  }
}
