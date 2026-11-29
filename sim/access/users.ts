// Account administration: merging a second account, attaching a sign-in, editing another user,
// deactivating an account and cutting off every token a user holds.
import type { ApiUser, MergeAccountResponse } from '../../src/lib/api'
import { DEACTIVATED_ATTRIBUTE } from '../../src/lib/api/adminAccess'
import { readJson, signedIn, type Context, type Handler } from '../context'
import { noContent } from '../data/access'
import { json, Refusal, refuse } from '../router'
import { REALM_ISSUER, type SimState } from '../state'
import { findPerson, type Person } from '../world'
import { accessArea } from './store'

export const userRoutes: Record<string, Handler> = {
  'POST /access/users/me/merge': mergeAccount,
  'POST /access/users/me/subjects': attachSubject,
  'PATCH /access/users/{id}': updateUser,
  'PUT /access/users/{id}/status': setStatus,
  'DELETE /access/users/{id}/tokens': (context) => {
    userOf(context)
    administer(context)
    tokenCutoffs(context.state).set(context.params.id!, context.state.now())
    context.state.changed()
    return noContent()
  },
}

const USER_ID = /^[0-9A-HJKMNP-TV-Z]{26}@[A-Za-z0-9_-]+$/

/** A user's attributes with the account status the node keeps beside them. */
export function userAttributes(state: SimState, person: Person): Record<string, string> {
  const area = accessArea(state)
  const extra = state.area('access-attributes', () => new Map<string, Record<string, string>>()).get(person.id) ?? {}
  return { email: person.email, affiliation: person.affiliation, ...extra, ...(area.deactivated.has(person.id) ? { [DEACTIVATED_ATTRIBUTE]: 'true' } : {}) }
}

/** When every token issued so far was cut off, per user; the simulated sign-in does not check it. */
function tokenCutoffs(state: SimState): Map<string, number> {
  return state.area('access-cutoffs', () => new Map<string, number>())
}

function userOf(context: Context): Person {
  if (!USER_ID.test(context.params.id!)) refuse(400, 'The id is not a user id')
  return findPerson(context.state.world, context.params.id!) ?? refuse(404, 'This node holds no user with that id')
}

/** WRITE on the user's administration path: the user themselves for some routes, realm admins always. */
function administer(context: Context): Person {
  const person = signedIn(context)
  context.state.requireRealmAdmin(person)
  return person
}

function view(state: SimState, person: Person): ApiUser & { merged_into?: string } {
  const merged = accessArea(state).mergedInto.get(person.id)
  return { user_id: person.id, name: person.name, subject_ids: [person.subject], attributes: userAttributes(state, person), ...(merged ? { merged_into: merged } : {}) }
}

async function updateUser(context: Context): Promise<Response> {
  const caller = signedIn(context)
  const target = userOf(context)
  if (target.id !== caller.id) administer(context)
  const body = await readJson<{ name?: string; attributes?: Record<string, string> }>(context)
  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name || name.length > 256) refuse(400, 'The name is out of range')
    target.name = name
  }
  if (body.attributes) {
    const stored = context.state.area('access-attributes', () => new Map<string, Record<string, string>>())
    const merged = { ...(stored.get(target.id) ?? {}), ...body.attributes }
    if (Object.keys(merged).length > 128 || Object.keys(body.attributes).some((key) => key.startsWith('aruna-engine.org/'))) refuse(400, 'An attribute key or value is rejected')
    stored.set(target.id, merged)
  }
  context.state.changed()
  return json(view(context.state, target))
}

async function setStatus(context: Context): Promise<Response> {
  const target = userOf(context)
  administer(context)
  const { active } = await readJson<{ active?: boolean }>(context)
  if (typeof active !== 'boolean') refuse(400, 'Bad request')
  if (!active && target.realmAdmin) refuse(409, 'The account holds the realm administrator role')
  const area = accessArea(context.state)
  if (active) area.deactivated.delete(target.id)
  else {
    area.deactivated.add(target.id)
    tokenCutoffs(context.state).set(target.id, context.state.now())
  }
  context.state.changed()
  return noContent()
}

// The other account's roles move to the caller; it stays as a deactivated secondary account.
async function mergeAccount(context: Context): Promise<Response> {
  const primary = signedIn(context)
  const { token } = await readJson<{ token?: string }>(context)
  const claims = token ? context.state.verify(token) : null
  if (!claims || claims.iss !== REALM_ISSUER || claims.exp * 1000 < context.state.now()) throw new Refusal(403, 'The other token is invalid.', 'merge_refused')
  const other = findPerson(context.state.world, claims.sub) ?? refuse(403, 'The other token is invalid.', 'merge_refused')
  const area = accessArea(context.state)
  if (other.id === primary.id || area.deactivated.has(primary.id)) throw new Refusal(403, 'Both tokens name the same account.', 'merge_refused')
  const repeated = area.mergedInto.get(other.id) === primary.id
  if (!repeated && area.deactivated.has(other.id)) throw new Refusal(403, 'The other account is deactivated.', 'merge_refused')
  let groups = 0
  if (!repeated) {
    for (const group of context.state.world.groups) {
      if (!group.members.includes(other.id)) continue
      if (!group.members.includes(primary.id)) {
        group.members.push(primary.id)
        if (group.viewers.includes(other.id)) group.viewers.push(primary.id)
        groups++
      }
      if (group.admins.includes(other.id) && !group.admins.includes(primary.id)) group.admins.push(primary.id)
      group.members = group.members.filter((id) => id !== other.id)
      group.admins = group.admins.filter((id) => id !== other.id)
      group.viewers = group.viewers.filter((id) => id !== other.id)
    }
    const devices = area.devices.get(other.id) ?? []
    area.devices.set(primary.id, [...(area.devices.get(primary.id) ?? []), ...devices])
    area.devices.delete(other.id)
    area.mergedInto.set(other.id, primary.id)
    area.deactivated.add(other.id)
    context.state.changed()
  }
  const secondaries = [...area.mergedInto.values()].filter((id) => id === primary.id).length
  const answer: MergeAccountResponse = { user_id: primary.id, merged_user_id: other.id, subjects: 1, groups, realm_roles: other.realmAdmin && !primary.realmAdmin ? 1 : 0, devices: 0, attributes: 0, attributes_not_copied: [], secondaries, repeated }
  return json(answer)
}

async function attachSubject(context: Context): Promise<Response> {
  const person = signedIn(context)
  const { token } = await readJson<{ token?: string }>(context)
  const claims = token ? context.state.verify(token) : null
  if (!claims || claims.iss === REALM_ISSUER || claims.exp * 1000 < context.state.now()) refuse(401, 'Invalid OIDC token')
  const owner = context.state.world.people.find((entry) => entry.subject === claims.sub)
  if (owner && owner.id !== person.id) throw new Refusal(409, 'The sign-in belongs to another account.', 'subject_taken')
  return json(view(context.state, person))
}
