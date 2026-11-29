// Source connectors of a group on one node: register, replace, remove, check and browse.
// A check or listing would open the remote source; none is reachable, so both report that.
import type { ConnectorCheckResponse, SourceConnectorRequest, SourceConnectorSummary } from '../../src/lib/api'
import { isoTime, readJson, type Context, type Handler } from '../context'
import { json, Refusal, refuse } from '../router'
import { groupAccess, noContent } from './access'
import { connectorBusy } from './jobs'
import { dataArea, type SimConnector } from './model'

export const connectorRoutes: Record<string, Handler> = {
  'GET /data/groups/{group_id}/connectors': listConnectors,
  'POST /data/groups/{group_id}/connectors': createConnector,
  'POST /data/groups/{group_id}/connectors/check': checkInline,
  'GET /data/groups/{group_id}/connectors/{connector_id}': (context) => json(summary(ownConnector(context, false))),
  'PUT /data/groups/{group_id}/connectors/{connector_id}': replaceConnector,
  'DELETE /data/groups/{group_id}/connectors/{connector_id}': deleteConnector,
  'POST /data/groups/{group_id}/connectors/{connector_id}/check': (context) => (ownConnector(context, false), json(unreachable())),
  'GET /data/groups/{group_id}/connectors/{connector_id}/entries': (context) => {
    ownConnector(context, false)
    const path = context.url.searchParams.get('path') ?? ''
    if (path.startsWith('/') || path.split('/').includes('..')) refuse(400, 'The path escapes the connector root.')
    throw new Refusal(502, 'The source refused the listing: connector is unreachable', 'Bad gateway')
  },
}

function unreachable(): ConnectorCheckResponse {
  return { ok: false, error: 'connector is unreachable' }
}

function summary(connector: SimConnector): SourceConnectorSummary {
  const { nodeSlug: _node, ...rest } = connector
  return rest
}

// The group's data path: members read it, and the user and admin roles both write it.
function ownConnector(context: Context, change = true): SimConnector {
  const { person, group } = groupAccess(context, false)
  if (change) context.state.requireWriter(person, group)
  return dataArea(context.state).connectors.find((entry) => entry.connector_id === context.params.connector_id && entry.group_id === group.id && entry.nodeSlug === context.node.slug) ?? refuse(404, 'Not found')
}

function listConnectors(context: Context): Response {
  const { group } = groupAccess(context, false)
  const connectors = dataArea(context.state).connectors.filter((entry) => entry.group_id === group.id && entry.nodeSlug === context.node.slug).map(summary)
  return json({ connectors })
}

const PUBLIC_KEYS: Record<string, string[]> = {
  http: ['endpoint', 'root'],
  webdav: ['endpoint', 'root'],
  s3: ['bucket', 'endpoint', 'region', 'root', 'skip_signature'],
}

function validConnector(body: SourceConnectorRequest) {
  if (!body.name?.trim()) refuse(400, 'A connector needs a name.')
  const allowed = PUBLIC_KEYS[body.kind] ?? refuse(400, `The kind ${body.kind} is refused.`)
  const keys = Object.keys(body.public_config ?? {})
  const unknown = keys.find((key) => !allowed.includes(key))
  if (unknown) refuse(400, `Unknown config key ${unknown}`)
  if (body.kind === 's3' && (!body.public_config.bucket || !body.public_config.endpoint)) refuse(400, 'An s3 source needs bucket and endpoint.')
  if (body.kind !== 's3' && !body.public_config.endpoint) refuse(400, 'The source needs an endpoint.')
}

async function createConnector(context: Context): Promise<Response> {
  const { person, group } = groupAccess(context, false)
  context.state.requireWriter(person, group)
  const body = await readJson<SourceConnectorRequest & { connector_id?: string }>(context)
  validConnector(body)
  const area = dataArea(context.state)
  if (body.connector_id && area.connectors.some((entry) => entry.connector_id === body.connector_id)) refuse(409, 'The connector id is already used on this node.')
  const now = isoTime(context.state.now())
  const connector: SimConnector = {
    nodeSlug: context.node.slug,
    connector_id: body.connector_id ?? context.state.nextId('connector'),
    group_id: group.id,
    name: body.name.trim(),
    kind: body.kind,
    public_config: { ...body.public_config },
    created_at: now,
    updated_at: now,
    created_by: person.id,
    has_secret_config: Object.keys(body.secret_config ?? {}).length > 0,
  }
  area.connectors.push(connector)
  context.state.changed()
  return json(summary(connector), 201)
}

async function replaceConnector(context: Context): Promise<Response> {
  const connector = ownConnector(context)
  const body = await readJson<SourceConnectorRequest>(context)
  validConnector(body)
  Object.assign(connector, { name: body.name.trim(), kind: body.kind, public_config: { ...body.public_config }, has_secret_config: Object.keys(body.secret_config ?? {}).length > 0, updated_at: isoTime(context.state.now()) })
  context.state.changed()
  return json(summary(connector))
}

function deleteConnector(context: Context): Response {
  const connector = ownConnector(context)
  const area = dataArea(context.state)
  if (connectorBusy(context.state, connector.connector_id)) refuse(409, 'A staging job still reads through this connector.')
  area.connectors.splice(area.connectors.indexOf(connector), 1)
  context.state.changed()
  return noContent()
}

async function checkInline(context: Context): Promise<Response> {
  const { person, group } = groupAccess(context, false)
  context.state.requireWriter(person, group)
  validConnector(await readJson<SourceConnectorRequest>(context))
  return json(unreachable())
}
