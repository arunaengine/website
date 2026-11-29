// Linked logins of other realms. Lena's account carries one login of an example partner realm.
// Routes that take a signed handoff, confirmation, intent or grant of a second realm stay 501.
import { signedIn, type Context, type Handler } from '../context'
import { makeKeyText, makeUlid } from '../random'
import { json, refuse } from '../router'
import type { SimState } from '../state'
import type { Person } from '../world'

export const federationRoutes: Record<string, Handler> = {
  'GET /federation/links': (context) => json(linkedLogins(context, ownAccount(context))),
  'DELETE /federation/links/{user_id}/{login}': unlink,
}

const USER_ID = /^[0-9A-Z]{26}@[A-Za-z0-9_-]{43}$/

/** Logins of other realms per account id; made from the seed, dropped by a reset. */
function links(state: SimState): Map<string, string[]> {
  return state.area('federation', () => {
    const partnerRealm = makeKeyText(state.seed, 'partner-realm')
    const lena = state.world.people.find((person) => person.name === 'Lena Fischer')
    const map = new Map<string, string[]>()
    if (lena) map.set(lena.id, [`${makeUlid(state.world.epochMs - 120 * 86_400_000, state.seed, 'partner-login')}@${partnerRealm}`])
    return map
  })
}

function ownAccount(context: Context): Person {
  const person = signedIn(context)
  if (!person.id.endsWith(`@${context.state.world.realmId}`)) refuse(403, 'Forbidden')
  return person
}

function linkedLogins(context: Context, person: Person) {
  return { user_id: person.id, linked_logins: [...(links(context.state).get(person.id) ?? [])].sort() }
}

function unlink(context: Context): Response {
  const person = signedIn(context)
  const { user_id: userId, login } = context.params
  if (!USER_ID.test(userId!) || !USER_ID.test(login!)) refuse(400, 'malformed user id', 'Bad request')
  // Only the account itself may drop one of its logins.
  if (userId !== person.id) refuse(403, 'Forbidden')
  const own = links(context.state).get(person.id) ?? []
  if (!own.includes(login!)) refuse(404, 'Not found')
  links(context.state).set(person.id, own.filter((entry) => entry !== login))
  context.state.changed()
  return json(linkedLogins(context, person))
}
