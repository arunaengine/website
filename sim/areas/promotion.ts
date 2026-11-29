// Promotes a server node to a management node, as routes/promotion.rs and ops-identity
// realm/promote_node.rs answer it, with the tool page's switch for the next answer.
import { signedIn, type Context } from '../context'
import { json, Refusal, refuse } from '../router'
import type { SimState } from '../state'
import type { WorldNode } from '../world'

/** What the next promotion call answers besides the normal outcome; it applies once. */
export const PROMOTION_ANSWERS = ['normal', 'waiting', 'lost', 'refused', 'deletion'] as const
export type PromotionAnswer = (typeof PROMOTION_ANSWERS)[number]

interface Promotions {
  /** Server nodes the realm configuration lists as management nodes. */
  listed: Set<string>
  /** Listed nodes whose own configuration has the change, so their next start applies it. */
  reached: Set<string>
  next: PromotionAnswer
}

export function promotions(state: SimState): Promotions {
  return state.area('promotions', () => ({ listed: new Set<string>(), reached: new Set<string>(), next: 'normal' as PromotionAnswer }))
}

/** The kind the realm configuration lists; a promoted node runs as a server node until its restart. */
export function listedKind(state: SimState, node: WorldNode): WorldNode['kind'] {
  return promotions(state).listed.has(node.slug) ? 'management' : node.kind
}

/** Restarts a node on its server: one the change reached starts as a management node. */
export function restartNode(state: SimState, slug: string) {
  const store = promotions(state)
  if (!store.reached.has(slug)) return
  state.node(slug).kind = 'management'
  store.listed.delete(slug)
  store.reached.delete(slug)
}

export async function promoteNode(context: Context): Promise<Response> {
  const person = signedIn(context)
  // WRITE on the realm's onboarding administration path; any node relays to a management node.
  if (!person.realmAdmin) refuse(403, 'Forbidden')
  const { state } = context
  const store = promotions(state)
  const answer = store.next
  store.next = 'normal'
  const target = state.world.nodes.find((node) => node.id === context.params.node_id) ?? refuse(404, 'Not found')
  const serving = context.node.kind === 'management' ? context.node : state.world.nodes.find((node) => node.kind === 'management')!
  if (target.slug === serving.slug) refuse(409, 'only another server node can be promoted')
  const owner = state.world.nodes.filter((node) => listedKind(state, node) === 'management').map((node) => node.id).sort()[0]
  if (listedKind(state, target) === 'server' && owner && target.id < owner) {
    refuse(409, 'the node would take over the database requests the current owner keeps, and moving them is not supported yet')
  }
  if (state.scenario.offlineNode === target.slug || answer === 'refused') {
    throw new Refusal(503, 'the node did not take the realm key; the realm is unchanged, retry', 'Service unavailable')
  }
  if (answer === 'lost') {
    throw new Refusal(502, "the node's answer was lost, so it may already hold the realm key, which cannot be taken back; the realm configuration is unchanged, repeat the call to finish the promotion", 'realm_key_uncertain')
  }
  if (answer === 'deletion') refuse(409, 'group deletion is pending; retry the promotion')
  if (target.kind === 'server') store.listed.add(target.slug)
  if (answer !== 'waiting' && target.kind === 'server') store.reached.add(target.slug)
  state.changed()
  const ready = target.kind === 'management' || store.reached.has(target.slug)
  return json({ ready }, ready ? 200 : 202)
}
