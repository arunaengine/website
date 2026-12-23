// The page of a thing a card names. A model passes only the kind and the id; the portal makes the
// link from this list, so a card never leads outside of it.
import type { RouteLocationRaw } from 'vue-router'

export const THING_KINDS = [
  'dataset', 'file', 'folder', 'bucket', 'run', 'job', 'workflow', 'workflow_run', 'notebook', 'applet', 'group', 'person', 'node', 'profile',
] as const
export type ThingKind = (typeof THING_KINDS)[number]

/** One thing by its kind and its id, such as a run. A file, a folder and a notebook go by bucket/path. */
export interface ThingRef {
  kind: ThingKind
  id: string
}

const ID = /^[^\u0000-\u001f\u007f]{1,1200}$/
// Other names models have for the same kinds.
const ALIASES: Record<string, ThingKind> = { object: 'file', user: 'person', member: 'person', task: 'run', system_job: 'job', 'workflow run': 'workflow_run' }

/** The kind a model named, or null when the portal has no page for it. */
export function thingKind(value: unknown): ThingKind | null {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return THING_KINDS.find((kind) => kind === name) ?? (Object.hasOwn(ALIASES, name) ? ALIASES[name]! : null)
}

/** The bucket and the path inside it, as a file, a folder and a notebook name their place. */
export function placeOf(id: string): { bucket: string; path: string } | null {
  const [, bucket, path] = /^(?:s3:\/\/)?([^/]+)\/(.+)$/.exec(id.trim()) ?? []
  return bucket && path && path !== '/' ? { bucket, path: path.replace(/\/+$/, '') } : null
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
    case 'applet': return { name: 'applet', params: { appletId: name } }
    case 'person': return { name: 'user', params: { id: name } }
    case 'node': return { name: 'status', query: { node: name } }
    case 'profile': return { name: 'profile', params: { profileId: name } }
    case 'file': case 'folder': case 'notebook': return placeRoute(thingKind(kind)!, name)
    case null: return null
  }
}

function placeRoute(kind: ThingKind, id: string): RouteLocationRaw | null {
  const place = placeOf(id)
  if (!place) return null
  if (kind === 'notebook') return { name: 'notebook', params: { bucketId: place.bucket, key: place.path } }
  const above = place.path.split('/').slice(0, -1).join('/')
  return { name: 'bucket', params: { bucketId: place.bucket }, query: kind === 'folder' ? { prefix: place.path } : { ...(above ? { prefix: above } : {}), object: place.path } }
}

const RUN = '[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}'
// The addresses of these pages, with those that only lead on to one of them.
const PAGES: Array<[RegExp, ThingKind]> = [
  [/^\/app\/(?:datasets|metadata)\/(?!new$|presets$)([^/]+)$/, 'dataset'],
  [/^\/app\/(?:buckets|data)\/([^/]+)$/, 'bucket'],
  [new RegExp(`^/app/(?:runs|compute)/(${RUN})$`), 'run'],
  [new RegExp(`^/app/(?:compute/)?jobs/(${RUN})$`), 'job'],
  [/^\/app\/compute\/workflows\/(?!new$|import$)([^/]+)$/, 'workflow'],
  [/^\/app\/compute\/workflow-runs\/([^/]+)$/, 'workflow_run'],
  [/^\/app\/compute\/applets\/(?!new$)([^/]+)$/, 'applet'],
  [/^\/app\/notebooks\/([^/]+\/.+)$/, 'notebook'],
  [/^\/app\/groups\/([^/]+)$/, 'group'],
  [/^\/app\/users\/([^/]+)$/, 'person'],
  [/^\/app\/nodes\/([^/]+)$/, 'node'],
  [/^\/app\/profiles\/(?!new$)([^/]+)$/, 'profile'],
]

/** An address inside this portal, or null for any other one. */
export function portalPath(href: string): string | null {
  return /^\/app(?:[/?#]|$)/.test(href) && !/[\u0000-\u001f\\]/.test(href) ? href : null
}

/** What a portal address is the page of, or null for a page that shows no single thing. */
export function thingAt(href: string): ThingRef | null {
  if (!portalPath(href)) return null
  const url = new URL(href, 'http://portal')
  const query = (name: string) => url.searchParams.get(name) ?? ''
  if (url.pathname === '/app/compute') return thingRef({ kind: query('run') ? 'run' : 'job', id: query('run') || query('job') })
  if (url.pathname === '/app/status') return thingRef({ kind: 'node', id: query('node') })
  for (const [address, kind] of PAGES) {
    const found = address.exec(url.pathname)?.[1]
    if (!found) continue
    const id = decoded(found)
    if (kind === 'bucket' && (query('object') || query('prefix'))) return thingRef({ kind: query('object') ? 'file' : 'folder', id: `${id}/${query('object') || query('prefix')}` })
    return thingRef({ kind, id })
  }
  return null
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** What a model named as one thing, or null when it leads to no page of the portal. */
export function thingRef(value: unknown): ThingRef | null {
  const { kind, id } = (typeof value === 'object' && value !== null ? value : {}) as { kind?: unknown; id?: unknown }
  const known = thingKind(kind)
  return known && thingRoute(known, id) ? { kind: known, id: (id as string).trim() } : null
}
