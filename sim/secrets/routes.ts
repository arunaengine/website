// Named secrets of a person, a group and one node; the admin area keeps those of the realm.
// Values go in and stay in: only a readable user secret gives its fields back to its owner.
import type { CreateSecretRequest, SecretKind, SecretScope, SecretView } from '../../src/lib/api/secrets'
import { paging, readJson, signedIn, type Context, type Handler } from '../context'
import { groupAccess } from '../data/access'
import { pluginWorld } from '../plugins/store'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'

type Scope = Exclude<SecretScope, 'realm'>

interface StoredSecret {
  view: SecretView
  values: Record<string, string>
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,127}$/i
const COLLECTIONS: Record<Scope, string> = {
  user: '/access/users/me/secrets',
  group: '/data/groups/{group_id}/secrets',
  node: '/system/node/secrets',
}

/** Where a scope keeps its secrets, after the check that the caller manages them. */
function owned(context: Context, scope: Scope): Map<string, StoredSecret> {
  const person = signedIn(context)
  const all = context.state.area('secrets', () => seedSecrets(context.state))
  if (scope === 'node') context.state.requireRealmAdmin(person)
  const owner = scope === 'user' ? person.id : scope === 'group' ? groupAccess(context, true).group.id : context.node.slug
  const key = `${scope} ${owner}`
  if (!all.has(key)) all.set(key, new Map())
  return all.get(key)!
}

function named(context: Context, scope: Scope): StoredSecret {
  return owned(context, scope).get(context.params.name!) ?? refuse(404, 'Not found')
}

/** Replace, rotate and delete name the revision they saw; another one is refused. */
function unchanged(context: Context, entry: StoredSecret) {
  const seen = context.request.headers.get('If-Match')
  if (seen && seen !== `"${entry.view.revision}"`) throw new Refusal(412, 'The secret changed meanwhile.', 'precondition_failed')
}

function touch(context: Context, entry: StoredSecret): Response {
  Object.assign(entry.view, { revision: context.state.nextId('secret'), updated_by: signedIn(context).id, updated_at_ms: context.state.now() })
  context.state.changed()
  return json(entry.view)
}

/** Plugins bind a group's secrets by name and kind, so their list follows every change. */
function shareWithPlugins(context: Context, scope: Scope) {
  if (scope !== 'group') return
  pluginWorld(context.state).secrets[context.params.group_id!] = [...owned(context, scope).values()].map(({ view }) => ({ name: view.name, kind: view.kind }))
}

function scopeRoutes(scope: Scope): Record<string, Handler> {
  const path = COLLECTIONS[scope]
  return {
    [`GET ${path}`]: (context) => {
      const { limit, offset } = paging(context.url, 100)
      const views = [...owned(context, scope).values()].map((entry) => entry.view).sort((left, right) => left.name.localeCompare(right.name))
      return json({ secrets: views.slice(offset, offset + limit), next_cursor: offset + limit < views.length ? String(offset + limit) : null })
    },
    [`POST ${path}`]: async (context) => {
      const store = owned(context, scope)
      const body = await readJson<CreateSecretRequest>(context)
      if (!NAME.test(body.name ?? '')) refuse(400, 'Invalid secret name')
      if (store.has(body.name)) refuse(409, 'A secret of that name exists.')
      if (!Object.keys(body.fields ?? {}).length) refuse(400, 'A secret needs at least one field.')
      const entry = makeSecret(context.state, signedIn(context).id, body)
      store.set(body.name, entry)
      shareWithPlugins(context, scope)
      context.state.changed()
      return json(entry.view, 201)
    },
    [`GET ${path}/{name}`]: (context) => json(named(context, scope).view),
    [`PUT ${path}/{name}`]: async (context) => {
      const entry = named(context, scope)
      unchanged(context, entry)
      const body = await readJson<Partial<Pick<SecretView, 'description' | 'settings' | 'uses'>>>(context)
      Object.assign(entry.view, { description: body.description ?? '', settings: body.settings ?? {}, uses: body.uses ?? [] })
      return touch(context, entry)
    },
    [`POST ${path}/{name}/rotate`]: async (context) => {
      const entry = named(context, scope)
      unchanged(context, entry)
      entry.values = (await readJson<{ fields?: Record<string, string> }>(context)).fields ?? {}
      entry.view.fields = Object.keys(entry.values)
      return touch(context, entry)
    },
    [`DELETE ${path}/{name}`]: (context) => {
      unchanged(context, named(context, scope))
      owned(context, scope).delete(context.params.name!)
      shareWithPlugins(context, scope)
      context.state.changed()
      return new Response(null, { status: 204 })
    },
  }
}

export const secretRoutes: Record<string, Handler> = {
  ...scopeRoutes('user'),
  ...scopeRoutes('group'),
  ...scopeRoutes('node'),
  'GET /access/users/me/secrets/{name}/value': (context) => {
    const entry = named(context, 'user')
    if (!entry.view.readable) refuse(403, 'This secret cannot be read back.')
    return json({ fields: entry.values, revision: entry.view.revision })
  },
}

function makeSecret(state: SimState, by: string, body: CreateSecretRequest): StoredSecret {
  const now = state.now()
  const { name, kind, description = '', settings = {}, fields, uses = [], readable = false } = body
  return {
    values: fields,
    view: { name, kind, description, settings, fields: Object.keys(fields), uses, readable, revision: state.nextId('secret'), created_by: by, created_at_ms: now, updated_by: by, updated_at_ms: now },
  }
}

// Every example person has one token of their own, and the plugins' groups the secrets they bind.
function seedSecrets(state: SimState): Map<string, Map<string, StoredSecret>> {
  const all = new Map<string, Map<string, StoredSecret>>()
  for (const person of state.world.people.filter((entry) => entry.example)) {
    const token = makeSecret(state, person.id, { name: 'zenodo-token', kind: 'bearer', description: 'Publishes datasets to Zenodo.', fields: { token: 'example-token' }, readable: true })
    all.set(`user ${person.id}`, new Map([[token.view.name, token]]))
  }
  for (const [groupId, secrets] of Object.entries(pluginWorld(state).secrets)) {
    const admin = state.group(groupId).admins[0]!
    all.set(`group ${groupId}`, new Map(secrets.map(({ name, kind }) => [name, makeSecret(state, admin, { name, kind: kind as SecretKind, fields: { value: 'example-value' } })])))
  }
  return all
}
