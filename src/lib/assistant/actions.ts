// The portal places an action card of the assistant may lead to: named routes of this portal with
// plain text params and query values. Anything else, such as an outside address, a javascript: link
// or a route not listed, is refused, when the card is made and again when it is drawn.

/** One button of an action card: a named portal route with its params and query. */
export interface PortalAction {
  label: string
  route: string
  params?: Record<string, string>
  query?: Record<string, string>
  hint?: string
}

interface RouteRule {
  params: readonly string[]
  /** Query keys, each with its allowed values, or null for any plain text. */
  query: Readonly<Record<string, readonly string[] | null>>
}

const WORKBENCH_TABS = ['desk', 'catalog', 'monitor']
const CATALOG_KINDS = ['workflow', 'tool', 'notebook', 'applet', 'template']
const SETTINGS_TABS = ['profile', 'access', 'devices', 'links', 'notifications', 'assistant', 'keys', 'appearance']
const FILE_TABS = ['general', 'preview', 'versions', 'storage', 'table']

/** Every route an action may name, with the params it needs and the query it may carry. */
export const ACTION_ROUTES: Readonly<Record<string, RouteRule>> = {
  compute: { params: [], query: { tab: WORKBENCH_TABS, kind: CATALOG_KINDS, layout: null } },
  'compute-new': { params: [], query: { template: null, saved: null, rerun: null } },
  notebook: { params: ['bucketId', 'key'], query: { node: null, group: null, runtime: null } },
  'workflow-new': { params: [], query: {} },
  'workflow-detail': { params: ['workflowId'], query: {} },
  'workflow-launch': { params: ['workflowId'], query: { version: null, again: null, node: null } },
  'workflow-run': { params: ['runId'], query: { node: null } },
  'applet-new': { params: [], query: {} },
  applet: { params: ['appletId'], query: {} },
  datasets: { params: [], query: {} },
  'dataset-new': { params: [], query: {} },
  dataset: { params: ['id'], query: {} },
  buckets: { params: [], query: {} },
  bucket: { params: ['bucketId'], query: { prefix: null, node: null, group: null, object: null, tab: FILE_TABS } },
  settings: { params: [], query: { tab: SETTINGS_TABS } },
}

const MAX_LABEL = 60
const MAX_HINT = 160
const MAX_VALUE = 1024

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

// A param or query value is plain text: a string, number or boolean without control characters.
function plain(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null
  const text = String(value).trim()
  return text && text.length <= MAX_VALUE && !/[\u0000-\u001f\u007f]/.test(text) ? text : null
}

/** The action as the card draws it, or why it is refused. */
export function checkAction(value: unknown): PortalAction | string {
  const input = record(value)
  if (!input) return 'An action is an object with a label and a route.'
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (!label || label.length > MAX_LABEL) return `An action needs a label of at most ${MAX_LABEL} characters.`
  const route = typeof input.route === 'string' ? input.route.trim() : ''
  const rule = Object.hasOwn(ACTION_ROUTES, route) ? ACTION_ROUTES[route] : undefined
  if (!rule) return `${route || 'That route'} is not a portal place an action may open. Use one of ${Object.keys(ACTION_ROUTES).join(', ')}.`
  const params: Record<string, string> = {}
  const given = record(input.params) ?? {}
  for (const name of Object.keys(given)) if (!rule.params.includes(name)) return `${route} takes no param ${name}.`
  for (const name of rule.params) {
    const text = plain(given[name])
    if (!text) return `${route} needs the param ${name} as plain text.`
    params[name] = text
  }
  const query: Record<string, string> = {}
  for (const [name, raw] of Object.entries(record(input.query) ?? {})) {
    if (!Object.hasOwn(rule.query, name)) return `${route} takes no query ${name}.`
    const text = plain(raw)
    const allowed = rule.query[name]
    if (!text || (allowed && !allowed.includes(text))) return `The query ${name} of ${route} is ${allowed ? `one of ${allowed.join(', ')}` : 'plain text'}.`
    query[name] = text
  }
  const hint = typeof input.hint === 'string' ? input.hint.trim().slice(0, MAX_HINT) : ''
  return {
    label,
    route,
    ...(Object.keys(params).length ? { params } : {}),
    ...(Object.keys(query).length ? { query } : {}),
    ...(hint ? { hint } : {}),
  }
}

/** The actions that pass the allow-list; a stored card drops what no longer does. */
export function safeActions(values: unknown): PortalAction[] {
  return Array.isArray(values) ? values.map(checkAction).filter((entry): entry is PortalAction => typeof entry !== 'string') : []
}
