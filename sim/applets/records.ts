// Applet records and their lifecycle under /applets and the node's settings under /system/applets,
// with the rights, feature gate, revision check and refusals of records.rs, lifecycle.rs and record.rs.
import type { AppletAccess, AppletGrants, GrantsInput, GuestPolicy } from '../../src/lib/api/applets'
import type { FeatureKey } from '../../src/lib/api'
import { featureState } from '../areas/realm'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { makeUlid } from '../random'
import { json, refuse, Refusal } from '../router'
import { workflowArea } from '../workflows/store'
import { datasetStore } from '../datasets/store'
import {
  accessible,
  appletArea,
  appletBody,
  appletsOn,
  canRead,
  canWrite,
  fullGrants,
  hostingOf,
  isEmpty,
  isGroupAdmin,
  onHost,
  type AppletEntry,
} from './store'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const SLUG = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/
const ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d+)?$/
const ACCESS: AppletAccess[] = ['private', 'group_members', 'public']
const SCOPE_TEXT: Record<string, string> = { node: 'on this node', realm: 'in this realm', group: 'for this group' }

export const recordRoutes: Record<string, Handler> = {
  'GET /system/applets': settings,
  'GET /applets': listApplets,
  'POST /applets': createApplet,
  'GET /applets/{applet_id}': (context) => json(appletBody(context, accessible(context).applet)),
  'POST /applets/{applet_id}/request-approval': requestApproval,
  'POST /applets/{applet_id}/approve': approve,
  'POST /applets/{applet_id}/reject': (context) => lifecycle(context, (applet) => {
    if (!applet.pending) refuse(409, 'nothing waits for approval of that version')
    applet.pending = null
    if (applet.lifecycle === 'waiting_for_approval') applet.lifecycle = 'private'
  }),
  'POST /applets/{applet_id}/rollback': (context) => lifecycle(context, (applet, body) => {
    alive(applet)
    const entry = applet.versions.find((item) => item.version === body.version) ?? refuse(409, 'no such version')
    if (entry.state !== 'approved') refuse(409, 'the version is not approved or was taken down')
    applet.live = entry.version
  }),
  'POST /applets/{applet_id}/pause': (context) => lifecycle(context, (applet) => {
    alive(applet)
    if (applet.lifecycle !== 'live') refuse(409, 'the applet is not live')
    applet.lifecycle = 'paused'
  }),
  'POST /applets/{applet_id}/resume': (context) => lifecycle(context, (applet) => {
    if (applet.lifecycle !== 'paused') refuse(409, 'the applet is not paused by its owner')
    applet.lifecycle = 'live'
  }),
  'POST /applets/{applet_id}/takedown': (context) => lifecycle(context, takeDown),
  'PUT /applets/{applet_id}/embedding': setEmbedding,
  'PUT /applets/{applet_id}/guests': setGuests,
  'PUT /applets/{applet_id}/automations': linkAutomations,
}

interface Revised {
  expected_revision?: number | null
  version?: number
}

/** The node's 403 while a feature is off for the group on this node, with its feature body. */
export function requireFeature(context: Context, groupId: string, keys: FeatureKey[] = ['applets']) {
  for (const feature of keys) {
    const found = featureState(context.state, feature, groupId, context.node.slug)
    if (found.state === 'on') continue
    const message = found.reason === 'dependency' ? `The feature \`${feature}\` needs \`${found.dependency}\`, which is turned off.`
      : found.reason === 'default' ? `The feature \`${feature}\` is off until a realm admin turns it on.`
        : `The feature \`${feature}\` is turned off ${SCOPE_TEXT[found.reason] ?? 'in this realm'}.`
    throw new Refusal(403, message, 'feature_disabled', {}, { error: 'feature_disabled', feature, scope: found.reason, message })
  }
}

export function alive(applet: AppletEntry) {
  if (applet.lifecycle === 'taken_down') refuse(409, 'the applet is taken down')
}

/** The answering node's hosting, or the node's 503 when it hosts no applets. */
export function hosting(context: Context) {
  return hostingOf(context.state, context.node.slug, context.origin).hosting ?? refuse(503, 'this node hosts no applets', 'Service unavailable')
}

function checkRevision(applet: AppletEntry, expected: number | null | undefined) {
  if (expected !== undefined && expected !== null && expected !== applet.revision) refuse(409, 'the applet changed meanwhile; read it again')
}

/** A change on the host node: rights, then the revision, then the change; every change raises it. */
export function changed(context: Context, applet: AppletEntry, expected: number | null | undefined, change: (applet: AppletEntry) => void): Response {
  onHost(context, applet)
  checkRevision(applet, expected)
  change(applet)
  applet.revision++
  return json(appletBody(context, applet))
}

async function lifecycle(context: Context, change: (applet: AppletEntry, body: Revised) => void): Promise<Response> {
  const { applet } = accessible(context, 'write')
  const body = await readJson<Revised>(context)
  return changed(context, applet, body.expected_revision, (entry) => change(entry, body))
}

function settings(context: Context): Response {
  signedIn(context)
  const groupId = context.url.searchParams.get('group_id')
  if (groupId !== null && !ULID.test(groupId)) refuse(400, 'group_id is not a ULID')
  const found = hostingOf(context.state, context.node.slug, context.origin)
  return json({ ...found, feature_on: groupId === null ? null : appletsOn(context.state, groupId, context.node.slug) })
}

function readableGroup(context: Context, groupId: string | null) {
  const person = signedIn(context)
  if (!groupId || !ULID.test(groupId)) refuse(400, 'group_id is not a ULID')
  const group = context.state.world.groups.find((entry) => entry.id === groupId)
  if (!group || !canRead(person, context.state, group.id)) refuse(404, 'applet not found')
  return { person, group }
}

/** Paged by applet id: the cursor is the last id of the page before. */
function listApplets(context: Context): Response {
  const { group } = readableGroup(context, context.url.searchParams.get('group_id'))
  const cursor = context.url.searchParams.get('cursor')
  if (cursor !== null && !ULID.test(cursor)) refuse(400, 'cursor is not a ULID')
  const limit = Math.min(500, Math.max(1, Number(context.url.searchParams.get('limit')) || 50))
  const all = appletArea(context.state).applets.filter((entry) => entry.groupId === group.id).sort((left, right) => (left.id < right.id ? -1 : 1))
  const rest = cursor ? all.filter((entry) => entry.id > cursor) : all
  const items = rest.slice(0, limit)
  return json({ items: items.map((entry) => appletBody(context, entry)), next_cursor: rest.length > limit ? items[items.length - 1]!.id : null })
}

async function createApplet(context: Context): Promise<Response> {
  const person = signedIn(context)
  const body = await readJson<{ group_id?: string; name?: string; slug?: string; repository?: string | null }>(context)
  if (!body.group_id || !ULID.test(body.group_id)) refuse(400, 'group_id is not a ULID')
  if (body.repository && !ULID.test(body.repository)) refuse(400, 'repository is not a ULID')
  const domain = hosting(context).applet_domain
  requireFeature(context, body.group_id)
  if (!canWrite(person, context.state, body.group_id)) refuse(403, 'permission denied')
  const name = (body.name ?? '').trim()
  if (!name || [...name].length > 120) refuse(400, 'the name needs 1 to 120 characters')
  if (!SLUG.test(body.slug ?? '')) refuse(400, "slugs are 1 to 40 characters of a-z, 0-9 or '-', not starting or ending with '-'")
  const host = `${body.slug}.${domain}`
  const area = appletArea(context.state)
  if (area.applets.some((entry) => entry.host === host)) refuse(409, `the host ${host} is taken`)
  const now = context.state.now()
  const applet: AppletEntry = {
    id: makeUlid(now, context.state.seed, 'applet', host, area.applets.length), groupId: body.group_id, name, slug: body.slug!, host,
    repository: body.repository ?? null, hostNode: context.node.id, lifecycle: 'private', access: 'private', live: null, versions: [], drafts: [],
    grants: fullGrants(undefined), embedding: { enabled: false, origins: [] }, guests: null, domains: [], pending: null, account: null,
    createdBy: person.id, createdAtMs: now, revision: 1, automations: [],
  }
  area.applets.push(applet)
  // The source is the main branch of the named Dataset's repository: its head and its metadata file.
  const store = datasetStore(context.state)
  const kept = body.repository ? store.documents.get(body.repository) : undefined
  if (kept && kept.groupId === body.group_id && !area.sources.has(kept.id)) {
    const head = store.head(kept).commit
    const crate = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(store.copyCrate(kept)))))
    area.sources.set(kept.id, { head, commits: new Map([[head, { 'ro-crate-metadata.json': crate }]]) })
  }
  return json(appletBody(context, applet), 201)
}

/** Exact https origins, none of the applet's own hosts, at most `max`. */
function checkOrigins(origins: string[], applet: AppletEntry, max: number): string[] {
  const own = [applet.host, ...applet.domains.map((domain) => domain.host)]
  for (const origin of origins) {
    if (!ORIGIN.test(origin) || own.includes(origin.replace(/^https:\/\//, '').replace(/:\d+$/, ''))) refuse(400, "origins are exact https origins without path, wildcard or the applet's own host")
  }
  if (origins.length > max) refuse(400, `at most ${max} embedding origins are allowed`)
  return [...new Set(origins)]
}

/** Read patterns stay in the group's subtree and away from the visitor folder (wire.rs). */
function checkGrants(context: Context, applet: AppletEntry, input: GrantsInput | undefined): AppletGrants {
  const grants = fullGrants(input)
  const root = `/${context.state.world.realmId}/g/${applet.groupId}/`
  const outside = [...grants.read, ...grants.references].find((pattern) => !pattern.startsWith(root))
  if (outside) refuse(400, `${outside} is not a path of the applet's group`)
  if (grants.submissions) {
    const folder = grants.submissions.prefix.replace(/\/+$/, '')
    const sub = `${root}data/${applet.hostNode}/${grants.submissions.bucket}${folder ? `/${folder}` : ''}`
    const overlap = [...grants.read, ...grants.references].find((pattern) => {
      const base = pattern.replace(/\/\*\*?$/, '')
      return sub.startsWith(base) || base.startsWith(sub)
    })
    if (overlap) refuse(400, `${overlap} overlaps the visitor submission folder`)
  }
  if (grants.start?.kind === 'workflow' && !ULID.test(grants.start.workflow_id)) refuse(400, 'workflow_id is not a ULID')
  return grants
}

async function requestApproval(context: Context): Promise<Response> {
  const { person, applet } = accessible(context, 'write')
  const body = await readJson<Revised & { access?: AppletAccess; grants?: GrantsInput; origins?: string[] }>(context)
  if (!body.access || !ACCESS.includes(body.access) || typeof body.version !== 'number') refuse(400, 'Bad request')
  requireFeature(context, applet.groupId)
  const origins = checkOrigins(body.origins ?? [], applet, hosting(context).max_origins)
  const grants = checkGrants(context, applet, body.grants)
  return changed(context, applet, body.expected_revision, (entry) => {
    alive(entry)
    const version = entry.versions.find((item) => item.version === body.version) ?? refuse(409, 'no such version')
    if (version.state === 'taken_down') refuse(409, 'the version is not approved or was taken down')
    if (entry.lifecycle === 'private') entry.lifecycle = 'waiting_for_approval'
    entry.pending = { version: version.version, access: body.access!, grants, origins, requestedBy: person.id, requestedAtMs: context.state.now() }
  })
}

async function approve(context: Context): Promise<Response> {
  const { person, applet } = accessible(context, 'write')
  const body = await readJson<Revised>(context)
  requireFeature(context, applet.groupId)
  // Grants make the applet's own account, which only a group admin may create.
  if (applet.pending && !isEmpty(applet.pending.grants) && !isGroupAdmin(person, context.state, applet.groupId)) refuse(403, 'Forbidden')
  return changed(context, applet, body.expected_revision, (entry) => {
    alive(entry)
    const request = entry.pending
    if (!request || request.version !== body.version) refuse(409, 'nothing waits for approval of that version')
    const version = entry.versions.find((item) => item.version === request.version) ?? refuse(409, 'no such version')
    version.state = 'approved'
    version.approvedBy = person.id
    entry.pending = null
    entry.live = version.version
    entry.access = request.access
    entry.grants = request.grants
    entry.embedding = { ...entry.embedding, origins: request.origins }
    if (entry.lifecycle !== 'paused') entry.lifecycle = 'live'
    if (!isEmpty(entry.grants) && !entry.account) entry.account = makeUlid(context.state.now(), context.state.seed, 'applet-account', entry.id)
  })
}

function takeDown(applet: AppletEntry, body: Revised) {
  if (body.version === undefined || body.version === null) {
    applet.lifecycle = 'taken_down'
    applet.pending = null
    return
  }
  const version = applet.versions.find((item) => item.version === body.version) ?? refuse(409, 'no such version')
  version.state = 'taken_down'
  if (applet.live === version.version) {
    applet.live = null
    applet.lifecycle = 'paused'
  }
  if (applet.pending?.version === version.version) applet.pending = null
}

async function setEmbedding(context: Context): Promise<Response> {
  const { applet } = accessible(context, 'write')
  const body = await readJson<Revised & { enabled?: boolean; origins?: string[] }>(context)
  if (body.enabled && !hosting(context).embedding) refuse(409, 'this node does not allow embedding')
  const origins = checkOrigins(body.origins ?? [], applet, Number.MAX_SAFE_INTEGER)
  return changed(context, applet, body.expected_revision, (entry) => {
    const added = origins.find((origin) => !entry.embedding.origins.includes(origin))
    if (added) refuse(400, `adding the origin ${added} needs approval`)
    entry.embedding = { enabled: Boolean(body.enabled), origins }
  })
}

async function setGuests(context: Context): Promise<Response> {
  const { person, applet } = accessible(context, 'write')
  const body = await readJson<Revised & { guests?: GuestPolicy | null }>(context)
  if (!isGroupAdmin(person, context.state, applet.groupId)) refuse(403, 'Forbidden')
  if (body.guests && !hosting(context).guests) refuse(409, 'this node does not allow guest submissions')
  return changed(context, applet, body.expected_revision, (entry) => {
    entry.guests = body.guests ?? null
  })
}

async function linkAutomations(context: Context): Promise<Response> {
  const body = await readJson<Revised & { automation_ids?: string[] }>(context)
  const ids = [...new Set(body.automation_ids ?? [])]
  const bad = ids.find((id) => !ULID.test(id))
  if (bad) refuse(400, `automation_id \`${bad}\` is not a ULID`)
  const { applet } = accessible(context, 'write')
  onHost(context, applet)
  requireFeature(context, applet.groupId, ids.length ? ['applets', 'automations'] : ['applets'])
  return changed(context, applet, body.expected_revision, (entry) => {
    alive(entry)
    const outside = entry.access === 'public' || entry.guests !== null
    for (const id of ids) {
      const automation = workflowArea(context.state).automations.find((item) => item.id === id && item.lifecycle !== 'removed') ?? refuse(404, 'Not found')
      if (automation.groupId !== entry.groupId) refuse(400, `automation \`${id}\` belongs to a different group`)
      const wildcard = automation.spec.triggers.some((trigger) => trigger.kind === 'applet_submission' && !('applet_id' in trigger && trigger.applet_id))
      if (outside && wildcard && automation.approvedBy && !automation.spec.scope.allow_outside_input) {
        refuse(409, `automation \`${id}\` is not approved for outside input; approve scope.allow_outside_input first`)
      }
    }
    entry.automations = ids
  })
}
