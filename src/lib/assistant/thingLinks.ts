// The page of a thing a card names. A model passes only the kind and the id; the portal makes the
// link from this list, so a card never leads outside of it.
import type { RouteLocationRaw } from 'vue-router'

export const THING_KINDS = ['run', 'job', 'dataset', 'bucket', 'group', 'workflow', 'workflow_run'] as const
export type ThingKind = (typeof THING_KINDS)[number]

/** One thing by its kind and its id, such as a run. */
export interface ThingRef {
  kind: ThingKind
  id: string
}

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
    // Runs and system jobs open their details on the Monitor of the Workbench.
    case 'run': return { name: 'compute', query: { tab: 'monitor', run: name }, hash: '#monitor-runs' }
    case 'job': return { name: 'compute', query: { tab: 'monitor', job: name }, hash: '#monitor-jobs' }
    case 'dataset': return { name: 'dataset', params: { id: name } }
    case 'bucket': return { name: 'bucket', params: { bucketId: name } }
    case 'group': return { name: 'group', params: { id: name } }
    case 'workflow': return { name: 'workflow-detail', params: { workflowId: name } }
    case 'workflow_run': return { name: 'workflow-run', params: { runId: name } }
    case null: return null
  }
}

/** What a model named as one thing, or null when it leads to no page of the portal. */
export function thingRef(value: unknown): ThingRef | null {
  const { kind, id } = (typeof value === 'object' && value !== null ? value : {}) as { kind?: unknown; id?: unknown }
  const known = thingKind(kind)
  return known && thingRoute(known, id) ? { kind: known, id: (id as string).trim() } : null
}
