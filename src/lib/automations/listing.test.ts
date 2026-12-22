import { describe, expect, it } from 'vitest'
import type { Automation, AutomationRun } from '@/lib/api/automations'
import { fromEvent, hasEvents, listPart, listRows, listState, progressText, publicRows, rowState, startGroup, stepCount, stepParts, waitingLine } from './listing'

const spec = { triggers: [{ kind: 'manual' as const }], conditions: { mode: 'all' as const, items: [] }, stages: [], scope: {} as Automation['spec']['scope'] }
const automation = (id: string, extra: Partial<Automation> = {}): Automation => ({
  automation_id: id, group_id: 'g', name: id, description: '', host_node: 'n3', lifecycle: 'active', pause_reason: null, spec, pending: null, account: null,
  approved_by: 'admin', approved_at: null, created_by: 'u', created_at: '', updated_at: '', revision: 1, workflow_id: null, ...extra,
})
const workflow = (id: string, extra = {}) => ({ workflow_id: id, group_id: 'g', name: id, language: 'uwe' as const, ...extra })

describe('the Workflows list', () => {
  it('counts every row in one state, so the chips add up to all rows', () => {
    const rows = listRows([workflow('tools'), workflow('held', { automation_id: 'b' })], [automation('a', { lifecycle: 'paused' }), automation('b', { workflow_id: 'held', pending: { spec, requested_by: 'u', requested_at: '' } }), automation('c', { lifecycle: 'waiting_for_approval', approved_by: null })], true)
    expect(rows.map((row) => [row.name, row.state])).toEqual([['a', 'paused'], ['b', 'on'], ['c', 'waiting_for_approval'], ['tools', 'on']])
    expect(rows.find((row) => row.name === 'b')!.workflow?.workflow_id).toBe('held')
    // A change to one that is on waits for a group admin, so it counts there.
    expect(rows.map(listPart)).toEqual(['paused', 'waiting_for_approval', 'waiting_for_approval', 'on'])
  })

  it('keeps a held workflow unknown while its host node did not answer', () => {
    const rows = listRows([workflow('held', { automation_id: 'gone' })], [], false)
    expect(rows[0]!.state).toBeNull()
    expect(listRows([workflow('held', { automation_id: 'gone' })], [], true)[0]!.state).toBe('on')
  })

  it('reads the state from the address and says what waits', () => {
    expect(listState('paused')).toBe('paused')
    expect(listState('removed')).toBe('')
    expect(rowState({ lifecycle: 'removed' })).toBeNull()
    expect(waitingLine({ lifecycle: 'waiting_for_approval', pending: null, approved_by: null })).toBe('Waits for its first approval')
    expect(waitingLine({ lifecycle: 'active', pending: { spec, requested_by: 'u', requested_at: '' }, approved_by: 'a' })).toBe('A change waits for approval')
    expect(waitingLine({ lifecycle: 'paused', pending: null, approved_by: 'a' })).toBeNull()
  })
})

describe('starts in the list of runs', () => {
  const stage = (state: string) => ({ name: state, state, attempt: 1, started_at: null, finished_at: null, error: null, receipt: {} }) as AutomationRun['stages'][number]
  it('says the progress, never zero of zero', () => {
    expect(progressText({ state: 'running', stages: [stage('succeeded'), stage('running'), stage('pending')], reason: null })).toBe('1 of 3 steps completed')
    expect(progressText({ state: 'running', stages: [], reason: null })).toBe('Not stated')
    expect(progressText({ state: 'skipped', stages: [], reason: 'It was Saturday.' })).toBe('Not started. It was Saturday.')
    expect(stepCount({ state: 'running', stages: [stage('succeeded'), stage('running'), stage('pending')] })).toBe('1 of 3')
    expect(stepCount({ state: 'skipped', stages: [] })).toBeNull()
  })

  it('splits the steps by how they stand, adding up to all of them', () => {
    const stages = ['succeeded', 'succeeded', 'waiting_for_approval', 'pending'].map(stage)
    expect(stepParts({ state: 'waiting_for_approval', stages }).map((part) => part.value)).toEqual([2, 0, 1, 0, 1])
    expect(stepParts({ state: 'skipped', stages: [] })).toEqual([])
  })

  it('groups the states the list filters by and knows which starts came from events', () => {
    expect(['running', 'waiting_for_approval', 'needs_attention', 'skipped', 'cancelled', 'odd'].map(startGroup)).toEqual(['active', 'waiting', 'attention', 'skipped', 'canceled', 'unknown'])
    expect(hasEvents({ triggers: [{ kind: 'schedule', every: 'day', at: '06:00', zone: 'UTC' }] })).toBe(false)
    expect(hasEvents({ triggers: [{ kind: 'data_uploaded', bucket: 'b' }] })).toBe(true)
    expect(fromEvent({ trigger_kind: 'manual' })).toBe(false)
  })
})

describe('publicRows', () => {
  it('keeps only the public workflows of other groups, each as a workflow to run by hand', () => {
    const found = publicRows([
      { workflow_id: 'W1', group_id: 'g1', name: 'Own', visibility: 'public' },
      { workflow_id: 'W2', group_id: 'g2', name: 'Shared', visibility: 'public' },
      { workflow_id: 'W3', group_id: 'g2', name: 'Hidden', visibility: 'group' },
      { workflow_id: 'W4', group_id: 'g2', name: 'Nightly', visibility: 'public', automation_id: 'A1' },
    ] as Parameters<typeof publicRows>[0], 'g1')
    expect(found.map((row) => [row.name, row.state])).toEqual([['Shared', 'on'], ['Nightly', 'on']])
  })
})
