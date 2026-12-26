import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { cardLead, nodeType, promotionNote, promotionNotice, promotionOutcome, promotionScope, promotionStage, rememberPromotion, type NoticeInput } from './promotion'

afterEach(() => vi.unstubAllGlobals())

const compute = { kind: 'server' as const, info: { executors: [{ kind: 'docker', file_staging: true, direct_s3: true }] } as never }
const storage = { kind: 'server' as const, info: null }
const notice = (input: Partial<NoticeInput>) => promotionNotice({ stage: null, admin: true, name: 'Marburg', role: 'storage', listed: false, wait: null, refusal: null, ...input })

describe('promotion stage', () => {
  it('reads the kept answer, the realm list and the node itself', () => {
    const at = 1
    expect(promotionStage('server', null, null)).toBeNull()
    expect(promotionStage('server', null, { state: 'lost', at })).toBe('lost')
    expect(promotionStage('management', false, { state: 'waiting', at })).toBe('waiting')
    // Another admin's promotion: the realm lists it, the node still runs as a server node.
    expect(promotionStage('management', false, null)).toBe('listed')
    expect(promotionStage('management', null, { state: 'unanswered', at })).toBe('listed')
    expect(promotionStage('management', null, null)).toBeNull()
    // After the restart the node answers as a management node and nothing is pending.
    expect(promotionStage('management', true, { state: 'ready', at })).toBeNull()
  })

  it('names a promotion and its doubt on a card, not the plain type', () => {
    expect(nodeType(compute, null)).toBe('Compute node')
    expect(cardLead(storage, null)).toBeNull()
    expect(cardLead(storage, 'lost')).toBe('Promotion answer lost')
    expect(cardLead(compute, 'unanswered')).toBe('Promotion answer unknown')
    expect(cardLead({ kind: 'management', info: null }, 'waiting')).toBe('Promoted, not ready to restart')
  })
})

describe('promotion outcome', () => {
  it('keeps only what may have changed the realm', () => {
    expect(promotionOutcome(new TypeError('Failed to fetch'), false)).toEqual({ remember: 'unanswered' })
    expect(promotionOutcome(new TypeError('Failed to fetch'), true)).toEqual({ refusal: 'silent' })
    expect(promotionOutcome(new ApiError(502, 'lost', 'realm_key_uncertain'), false)).toEqual({ remember: 'lost' })
    expect(promotionOutcome(new ApiError(502, 'lost', 'realm_key_uncertain'), true)).toEqual({ refusal: 'uncertain' })
    expect(promotionOutcome(new ApiError(502, 'relay', 'relay_failed'), false)).toEqual({ remember: 'unanswered' })
    expect(promotionOutcome(new ApiError(503, 'no', 'no_management_node'), false)).toEqual({ refusal: 'unreachable' })
    expect(promotionOutcome(new ApiError(503, 'the node did not take the realm key'), false)).toEqual({ refusal: 'refused' })
    expect(promotionOutcome(new ApiError(403, 'Forbidden'), false)).toEqual({ refusal: 'forbidden' })
    expect(promotionOutcome(new ApiError(409, 'group deletion is pending; retry the promotion'), false)).toEqual({ refusal: 'conflict', reason: 'A group deletion is still pending.' })
  })
})

describe('a promotion that lost its permission on the way', () => {
  const answer = new ApiError(403, 'the permission was withdrawn during the promotion', 'promotion_not_recorded')

  it('says that the node may hold the realm key and keeps the doubt', () => {
    const outcome = promotionOutcome(answer, false)
    expect(outcome).toEqual({ refusal: 'unrecorded', remember: 'lost' })
    const shown = notice({ refusal: outcome.refusal })
    expect(shown?.text).toContain('Marburg may already hold the realm key')
    expect(shown?.text).not.toContain('Nothing changed')
  })

  it('stays unconfirmed for a node the realm lists already', () => {
    const outcome = promotionOutcome(answer, true)
    expect(outcome).toEqual({ refusal: 'unrecorded' })
    expect(notice({ refusal: outcome.refusal, listed: true })?.title).toBe('Could not confirm readiness.')
  })
})

describe('promotion notice', () => {
  it('never says not promoted once the realm lists the node', () => {
    expect(notice({ refusal: 'refused', listed: true })?.title).toBe('Could not confirm readiness.')
    expect(notice({ refusal: 'conflict', reason: 'A group deletion is still pending.', listed: true })?.text).toContain('Do not restart yet.')
    expect(notice({ refusal: 'conflict', reason: 'A group deletion is still pending.' })).toMatchObject({ title: 'Not promoted.', text: 'A group deletion is still pending. Nothing changed.' })
  })

  it('tells the restart only once the node is ready, and where it happens', () => {
    expect(notice({ stage: 'waiting' })?.text).toContain('Restarted now, it stays a storage node.')
    expect(notice({ stage: 'waiting', wait: 'the realm answers again' })?.text).toContain('Check again once the realm answers again.')
    expect(notice({ stage: 'ready' })?.text).toContain('That happens on its server, outside the portal.')
  })

  it('gives a person who is not a realm admin the state without steps', () => {
    expect(notice({ admin: false, stage: 'listed', role: 'compute' })).toEqual({ tone: 'warning', title: 'Promotion in progress.', text: 'The realm lists Marburg as a management node, but it still runs as a compute node.' })
    expect(notice({ admin: false, stage: 'lost' })).toBeNull()
  })
})

describe('promotion notes', () => {
  it('keeps a note per person and realm, in the browser storage', () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } })
    const mine = promotionScope('realm', 'maria')
    rememberPromotion(mine, 'n2', 'waiting', 5)
    expect(promotionNote(mine, 'n2')).toEqual({ state: 'waiting', at: 5 })
    expect(promotionNote(promotionScope('realm', 'jonas'), 'n2')).toBeNull()
    expect(JSON.parse(stored.get('aruna.promotions')!)).toEqual({ 'realm/maria': { n2: { state: 'waiting', at: 5 } } })
    rememberPromotion(mine, 'n2', null)
    expect(promotionNote(mine, 'n2')).toBeNull()
    expect(promotionScope('realm', null)).toBeNull()
  })
})
