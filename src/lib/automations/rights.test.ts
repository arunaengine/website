import { describe, expect, it } from 'vitest'
import type { Automation, AutomationRun, StageRun } from '@/lib/api/automations'
import { mayApprove, mayCancelRun, mayDecide, mayPause, mayReject, mayRequest, mayResume, mayResumeRun, mayStart, mayStartKept, stageDecision, type Access, type Features } from './rights'

const member: Access = { write: true, admin: false }
const admin: Access = { write: true, admin: true, home: true }
const reader: Access = { write: false, admin: false }
const unknown: Access = { write: null, admin: null }
const on: Features = { automations: true, applets: true }

const spec = (kinds: string[]) => ({ triggers: kinds.map((kind) => ({ kind })) }) as unknown as Automation['spec']
const workflow = (lifecycle: Automation['lifecycle'], extra: Partial<Automation> = {}) => ({ lifecycle, pause_reason: null, pending: null, approved_by: null, spec: spec(['manual']), ...extra })
const pending = { spec: spec(['manual']), requested_by: 'u1', requested_at: '2026-11-28T12:00:00+00:00' }

describe('workflow rights', () => {
  it('lets a member start, and only by hand when on with a Manual trigger', () => {
    expect(mayStart(workflow('active'), member, on)).toBe(true)
    expect(mayStart(workflow('paused'), member, on)).toBe(false)
    expect(mayStart(workflow('active', { spec: spec(['schedule']) }), member, on)).toBe(false)
    expect(mayStart(workflow('active'), member, { automations: false, applets: true })).toBe(false)
    expect(mayStart(workflow('active'), reader, on)).toBe(false)
    expect(mayStart(workflow('active'), unknown, on)).toBe(false)
  })

  it('needs applets on to start kept events of an applet trigger', () => {
    const applet = workflow('active', { spec: spec(['applet_submission']) })
    expect(mayStartKept(applet, member, on)).toBe(true)
    expect(mayStartKept(applet, member, { automations: true, applets: null })).toBe(false)
  })

  it('pauses an active one and resumes only an approved paused one', () => {
    expect(mayPause(workflow('active'), member)).toBe(true)
    expect(mayPause(workflow('draft'), member)).toBe(false)
    expect(mayResume(workflow('paused', { approved_by: 'u2' }), member, on)).toBe(true)
    expect(mayResume(workflow('paused'), member, on)).toBe(false)
  })

  it('lets only a group admin resume one whose account was switched off', () => {
    const off = workflow('paused', { approved_by: 'u2', pause_reason: 'account_off' })
    expect(mayResume(off, member, on)).toBe(false)
    expect(mayResume(off, admin, on)).toBe(true)
    expect(mayResume(off, { ...admin, home: false }, on)).toBe(false)
    expect(mayResume(off, { ...admin, home: null }, on)).toBe(false)
    expect(mayResume(off, { write: true, admin: true }, on)).toBe(false)
  })

  it('asks for approval from a draft or a paused one with a change', () => {
    expect(mayRequest(workflow('draft'), member, on)).toBe(true)
    expect(mayRequest(workflow('paused', { pending, approved_by: 'u2' }), member, on)).toBe(true)
    expect(mayRequest(workflow('paused', { approved_by: 'u2' }), member, on)).toBe(false)
    expect(mayRequest(workflow('waiting_for_approval', { pending }), member, on)).toBe(false)
  })

  it('leaves the decision to a group admin, and approval to features that are on', () => {
    const waits = workflow('waiting_for_approval', { pending })
    expect(mayDecide(admin)).toBe(true)
    expect(mayApprove(waits, member, on)).toBe(false)
    expect(mayApprove(waits, admin, on)).toBe(true)
    expect(mayApprove(waits, admin, { automations: false, applets: true })).toBe(false)
    expect(mayReject(waits, admin)).toBe(true)
    expect(mayReject(workflow('active'), admin)).toBe(false)
  })
})

describe('run rights', () => {
  const receipt = { workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null }
  const stage = (state: StageRun['state'], expires: string | null = null): StageRun => ({ name: 'approve', state, attempt: 1, started_at: null, finished_at: null, error: null, receipt: { ...receipt, expires_at: expires } })
  const run = (state: AutomationRun['state'], stages: StageRun[]) => ({ state, stages })

  it('cancels a run that goes on, and resumes a failed one without open attention', () => {
    expect(mayCancelRun(run('running', []), member)).toBe(true)
    expect(mayCancelRun(run('cancelling', []), member)).toBe(false)
    expect(mayResumeRun(run('failed', [stage('failed')]), member, on)).toBe(true)
    expect(mayResumeRun(run('failed', [stage('failed'), stage('needs_attention')]), member, on)).toBe(false)
  })

  it('decides a waiting step until it expires; reject needs no feature', () => {
    const now = Date.UTC(2026, 10, 28, 12, 0, 0)
    const waits = stage('waiting_for_approval', '2026-11-28T13:00:00+00:00')
    expect(stageDecision(run('waiting_for_approval', [waits]), waits, admin, on, now)).toEqual({ approve: true, reject: true })
    expect(stageDecision(run('waiting_for_approval', [waits]), waits, admin, { automations: false, applets: null }, now)).toEqual({ approve: false, reject: true })
    expect(stageDecision(run('waiting_for_approval', [waits]), waits, member, on, now)).toEqual({ approve: false, reject: false })
    expect(stageDecision(run('waiting_for_approval', [waits]), waits, admin, on, now + 3_600_000)).toEqual({ approve: false, reject: false })
  })
})
