// Where a node's promotion to management node stands: from the realm's node list, the node's own
// answer and what this browser remembers, since the realm keeps no record of a promotion call.
import { ref } from 'vue'
import { ApiError, isNoManagementNode, type RealmNodeInfo } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

/** A promotion answer this browser keeps per node: 200, 202, a lost answer or none at all. */
export type Remembered = 'ready' | 'waiting' | 'lost' | 'unanswered'
/** `listed`: the realm lists the node as a management node, no kept answer says it may restart. */
export type Stage = Remembered | 'listed'
export interface PromotionNote {
  state: Remembered
  at: number
}
/** An answer of this dialog's last call that changed nothing worth keeping. */
export type Refusal = 'forbidden' | 'unrecorded' | 'conflict' | 'refused' | 'unreachable' | 'missing' | 'uncertain' | 'silent'
export interface Outcome {
  remember?: Remembered
  refusal?: Refusal
  reason?: string
}

const STORAGE_KEY = 'aruna.promotions'
const notes = ref<Record<string, Record<string, PromotionNote>>>(readNotes())

function readNotes(): Record<string, Record<string, PromotionNote>> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** The person and realm the notes belong to; null while either is unknown. */
export function promotionScope(realmId?: string | null, userId?: string | null): string | null {
  return realmId && userId ? `${realmId}/${userId}` : null
}

export function promotionNote(scope: string | null, nodeId: string): PromotionNote | null {
  return (scope && notes.value[scope]?.[nodeId]) || null
}

/** Keeps a node's answer for this person and realm, or forgets it with null. */
export function rememberPromotion(scope: string | null, nodeId: string, state: Remembered | null, at = Date.now()) {
  if (!scope) return
  const { [nodeId]: _old, ...rest } = notes.value[scope] ?? {}
  notes.value = { ...notes.value, [scope]: state ? { ...rest, [nodeId]: { state, at } } : rest }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes.value))
  } catch {
    // The note still holds for this page when storage is unavailable.
  }
}

/** `acts`: the node's own answer says it runs as a management node, as a server node, or is unknown. */
export function promotionStage(kind: RealmNodeInfo['kind'], acts: boolean | null, note: PromotionNote | null): Stage | null {
  if (acts === true || kind === 'user') return null
  if (note?.state === 'ready' || note?.state === 'waiting') return note.state
  if (kind === 'management') return note || acts === false ? 'listed' : null
  return note?.state ?? null
}

/** What a server node does for people: runs jobs (compute) or only stores data. */
export function serverRole(node: Pick<RealmNodeInfo, 'info'>): 'compute' | 'storage' {
  return node.info?.executors?.length ? 'compute' : 'storage'
}

const STAGED: Partial<Record<Stage, string>> = {
  ready: 'Management node after restart',
  waiting: 'Promoted, not ready to restart',
  listed: 'Promoted, check before a restart',
}

/** The node's type for people, with where a promotion stands. */
export function nodeType(node: Pick<RealmNodeInfo, 'kind' | 'info'>, stage: Stage | null): string {
  if (stage && STAGED[stage]) return STAGED[stage]
  if (node.kind === 'management') return 'Management node'
  if (node.kind === 'user') return 'Device'
  return serverRole(node) === 'compute' ? 'Compute node' : 'Storage node'
}

/** The start of a node card's facts: a promotion on its way or in doubt; the icon alone names the plain type. */
export function cardLead(node: Pick<RealmNodeInfo, 'kind' | 'info'>, stage: Stage | null): string | null {
  const type = stage && STAGED[stage] ? nodeType(node, stage) : null
  const doubt = stage === 'lost' ? 'promotion answer lost' : stage === 'unanswered' ? 'promotion answer unknown' : null
  const lead = [type, doubt].filter(Boolean).join(', ')
  return lead ? lead.charAt(0).toUpperCase() + lead.slice(1) : null
}

/** What a failed promotion call means; `listed`: the realm already lists the node as management. */
export function promotionOutcome(error: unknown, listed: boolean): Outcome {
  if (!(error instanceof ApiError)) return listed ? { refusal: 'silent' } : { remember: 'unanswered' }
  // The right was lost after the key was sent, so the node may hold it although nothing was recorded.
  if (error.code === 'promotion_not_recorded') return { refusal: 'unrecorded', ...(listed ? {} : { remember: 'lost' }) }
  if (error.status === 403) return { refusal: 'forbidden' }
  if (error.status === 404) return { refusal: 'missing' }
  if (error.status === 409) return { refusal: 'conflict', reason: conflictReason(error.message) }
  if (error.status === 502 && error.code === 'realm_key_uncertain') return listed ? { refusal: 'uncertain' } : { remember: 'lost' }
  // Without a management node the call never ran; another 503 is a node that did not take the key.
  if (error.status === 503) return { refusal: isNoManagementNode(error) ? 'unreachable' : 'refused' }
  // A relayed call that failed, a timeout or a server error may have changed the realm.
  if (error.status >= 500) return listed ? { refusal: 'silent' } : { remember: 'unanswered' }
  return { refusal: 'missing' }
}

function conflictReason(message: string): string {
  if (/deletion/i.test(message)) return 'A group deletion is still pending.'
  if (/database requests/i.test(message)) return 'Its ID sorts before the management node that keeps the database requests.'
  if (/only another server/i.test(message)) return 'Only another server node can be promoted.'
  return 'Another change of the realm configuration came first.'
}

export interface NoticeText {
  tone: 'error' | 'warning' | 'success' | 'info'
  title: string
  text: string
}

export interface NoticeInput {
  stage: Stage | null
  admin: boolean
  name: string
  role: 'compute' | 'storage'
  listed: boolean
  /** What a call waits for, such as "the realm answers again"; null when nothing does. */
  wait: string | null
  refusal: Refusal | null
  reason?: string
  at?: number
}

/** The notice of a node dialog about its promotion; null when there is nothing to say. */
export function promotionNotice(input: NoticeInput): NoticeText | null {
  const { stage, name, role, wait } = input
  if (!input.admin) {
    if (stage === 'ready') return { tone: 'success', title: 'Waiting for restart.', text: `The realm lists ${name} as a management node. It acts as one after its next restart.` }
    if (stage === 'waiting' || stage === 'listed') return { tone: 'warning', title: 'Promotion in progress.', text: `The realm lists ${name} as a management node, but it still runs as a ${role} node.` }
    return null
  }
  const then = wait ? ` Check again once ${wait}.` : ' Check again in a moment.'
  const unsure = (why: string): NoticeText => ({ tone: 'error', title: 'Could not confirm readiness.', text: `${why} Do not restart yet.${then}` })
  const refused = (why: string): NoticeText => ({ tone: 'error', title: 'Not promoted.', text: why })
  switch (input.refusal) {
    case 'forbidden':
      return refused('Your account cannot change the onboarding of this realm. Nothing changed.')
    case 'unrecorded':
      return input.listed
        ? unsure('Your permission was withdrawn during the call.')
        : { tone: 'error', title: 'Promotion not recorded.', text: `Your permission was withdrawn during the promotion. ${name} may already hold the realm key, which cannot be taken back. Someone who manages onboarding has to repeat the promotion.` }
    case 'missing':
      return refused('The realm does not list this node. Nothing changed.')
    case 'unreachable':
      return input.listed ? unsure('No management node answered.') : refused('No management node answered. Nothing changed.')
    case 'conflict':
      return input.listed ? unsure(input.reason ?? '') : refused(`${input.reason} Nothing changed.`)
    case 'refused':
      return input.listed ? unsure(`${name} did not answer.`) : refused(`${name} did not take the realm key${wait ? ' because it does not answer' : ''}. The realm is unchanged.`)
    case 'uncertain':
      return unsure("The node's answer was lost.")
    case 'silent':
      return unsure('The realm did not answer.')
  }
  const when = input.at ? ` on ${formatDateTime(input.at)}` : ''
  if (stage === 'ready') return { tone: 'success', title: 'Ready to restart.', text: `${name} holds the realm key and the realm lists it as a management node. Restart the Aruna service on ${name} to finish. That happens on its server, outside the portal.` }
  if (stage === 'waiting') return { tone: 'warning', title: 'Do not restart yet.', text: `The realm lists ${name} as a management node, but the change has not reached the node. Restarted now, it stays a ${role} node.${then}` }
  if (stage === 'listed') return { tone: 'warning', title: 'Check before a restart.', text: `The realm lists ${name} as a management node, but it still runs as a ${role} node. Restarted before the change reached it, it stays a ${role} node.${wait ? then : ' Check again to learn whether it can be restarted.'}` }
  if (stage === 'lost') return { tone: 'error', title: `The answer was lost${when}.`, text: `${name} may already hold the realm key, which cannot be taken back. The realm configuration is unchanged. Repeat the promotion to finish it.${wait ? ` Repeat it once ${wait}.` : ''}` }
  if (stage === 'unanswered') return { tone: 'error', title: `No answer${when}.`, text: `The realm did not answer, so it is not known whether anything changed.${wait ? then : ' Check again.'}` }
  return null
}
