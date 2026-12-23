// The page of a thing a card names. A model passes only the kind and the id; the portal makes the
// link from this list, so a card never leads outside of it.
import type { RouteLocationRaw } from 'vue-router'

export const THING_KINDS = ['run', 'job', 'dataset', 'bucket', 'group', 'workflow', 'workflow_run'] as const
export type ThingKind = (typeof THING_KINDS)[number]

const ID = /^[^\u0000-\u001f\u007f]{1,200}$/

/** The kind a model named, or null when the portal has no page for it. */
export function thingKind(value: unknown): ThingKind | null {
  return THING_KINDS.find((kind) => kind === value) ?? null
}

/** The page of the thing, or null for an unknown kind or an id that is no plain text. */
export function thingRoute(kind: unknown, id: unknown): RouteLocationRaw | null {
  const name = typeof id === 'string' ? id.trim() : ''
  if (!ID.test(name)) return null
  switch (thingKind(kind)) {
    case 'run': return { name: 'task', params: { taskId: name } }
    case 'job': return { name: 'job', params: { jobId: name } }
    case 'dataset': return { name: 'dataset', params: { id: name } }
    case 'bucket': return { name: 'bucket', params: { bucketId: name } }
    case 'group': return { name: 'group', params: { id: name } }
    case 'workflow': return { name: 'workflow-detail', params: { workflowId: name } }
    case 'workflow_run': return { name: 'workflow-run', params: { runId: name } }
    case null: return null
  }
}
