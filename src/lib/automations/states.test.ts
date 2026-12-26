import { describe, expect, it } from 'vitest'
import type { AutomationRun, StageRun } from '@/lib/api/automations'
import { pauseText, runEnded, runState, stageState, waitingFor, workflowState } from './states'

const receipt = { workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null }
const stage = (state: StageRun['state'], rejected: string | null = null): StageRun => ({ name: 'check', state, attempt: 1, started_at: null, finished_at: null, error: null, receipt: { ...receipt, rejected_by: rejected } })

describe('workflow states', () => {
  it('names the lifecycle as a person sees it and keeps an unknown one unknown', () => {
    expect(workflowState({ lifecycle: 'active' })).toEqual({ label: 'On', tone: 'done' })
    expect(workflowState({ lifecycle: 'waiting_for_approval' })).toEqual({ label: 'Waiting for approval', tone: 'attention' })
    expect(workflowState({ lifecycle: 'later' as never }).label).toBe('Unknown')
  })

  it('tells a first approval from a change to an approved workflow', () => {
    const pending = { spec: {} as never, requested_by: 'u1', requested_at: '2026-11-28T12:00:00+00:00' }
    expect(waitingFor({ lifecycle: 'waiting_for_approval', pending, approved_by: null })).toBe('first_approval')
    expect(waitingFor({ lifecycle: 'active', pending, approved_by: 'u2' })).toBe('change')
    expect(waitingFor({ lifecycle: 'active', pending: null, approved_by: 'u2' })).toBeNull()
    expect(waitingFor({ lifecycle: 'removed', pending, approved_by: 'u2' })).toBeNull()
  })

  it('says why it is paused without the node text', () => {
    expect(pauseText({ lifecycle: 'paused', pause_reason: 'owner' })).toBe('Paused by a person')
    expect(pauseText({ lifecycle: 'paused', pause_reason: 'error: the feature automations is off' })).toBe('Paused after an error')
    expect(pauseText({ lifecycle: 'paused', pause_reason: 'account_off' })).toBe('Paused: its account was switched off')
    expect(pauseText({ lifecycle: 'active', pause_reason: 'owner' })).toBeNull()
  })
})

describe('run states', () => {
  it('uses the words of the run list and reads a rejected step as Rejected', () => {
    const run = (state: AutomationRun['state'], stages: StageRun[]) => ({ state, stages })
    expect(runState(run('succeeded', []))).toEqual({ label: 'Completed', tone: 'done' })
    expect(runState(run('cancelled', [])).label).toBe('Canceled')
    expect(runState(run('skipped', []))).toEqual({ label: 'Skipped', tone: 'idle' })
    expect(runState(run('failed', [stage('failed', 'u2')]))).toEqual({ label: 'Rejected', tone: 'failed' })
    expect(runState(run('failed', [stage('failed')])).label).toBe('Failed')
    expect(stageState(stage('pending')).label).toBe('Not started')
    expect(stageState(stage('needs_attention')).tone).toBe('attention')
  })

  it('counts only known end states as ended', () => {
    expect(runEnded('skipped')).toBe(true)
    expect(runEnded('cancelling')).toBe(false)
    expect(runEnded(undefined)).toBe(false)
  })
})
