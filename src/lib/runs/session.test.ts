import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '@/lib/notebook/session'
import { fromSession, sessionState } from './session'

const holder = { nodeId: 'node-d', apiBase: 'https://d.example/api' }

const session: SessionSummary = {
  job_id: '01K8W3A0000000000000000000',
  state: 'ready',
  runtime: 'python-notebook',
  workspace_bucket: 'notes',
  executor_node_id: 'node-d',
  started_at_ms: Date.UTC(2026, 10, 24, 8),
  idle_after_ms: 1_800_000,
  idle_deadline_ms: 0,
  credential_expires_at_ms: 0,
  last_event_id: 4,
}

describe('sessionState', () => {
  it('maps every phase and ending to one run state', () => {
    expect(sessionState('starting')).toBe('starting')
    expect(sessionState('ready')).toBe('running')
    expect(sessionState('busy')).toBe('running')
    expect(sessionState('ended', 'ended')).toBe('stopped')
    expect(sessionState('ended', 'idle')).toBe('stopped')
    expect(sessionState('ended', 'walltime')).toBe('stopped')
    expect(sessionState('ended')).toBe('stopped')
    expect(sessionState('ended', 'cancelled')).toBe('cancelled')
    expect(sessionState('ended', 'canceled')).toBe('cancelled')
    expect(sessionState('ended', 'kernel_exit')).toBe('failed')
    expect(sessionState('ended', 'node_restart')).toBe('failed')
  })

  it('keeps a missing or unheard phase unknown', () => {
    expect(sessionState(undefined)).toBe('unknown')
    expect(sessionState('sleeping')).toBe('unknown')
  })
})

describe('fromSession', () => {
  it('keeps the holder and names the runtime', () => {
    const run = fromSession(session, holder)
    expect(run.holder).toBe(holder)
    expect(run.kind).toBe('session')
    expect(run.title).toBe('Python')
    expect(run.item).toEqual({ id: 'python-notebook', version: null })
    expect(run.started).toBe('2026-11-24T08:00:00.000Z')
    expect(run.results.place).toEqual({ bucket: 'notes', prefix: null, nodeId: 'node-d' })
    expect(run.actions).toEqual(['open-notebook', 'stop-session'])
  })

  it('keeps unknown times and files unknown', () => {
    const run = fromSession({ ...session, started_at_ms: 0, runtime: 'r-notebook' }, holder)
    expect(run.title).toBe('r-notebook')
    expect(run.created).toBeNull()
    expect(run.started).toBeNull()
    expect(run.ended).toBeNull()
    expect(run.inputs).toBeNull()
    expect(run.results.files).toBeNull()
  })

  it('reads the group and the end a newer node sends', () => {
    const run = fromSession({ ...session, group_id: 'group-1', state: 'ended', ended: { reason: 'idle', ended_at_ms: Date.UTC(2026, 10, 24, 9) } }, holder)
    expect(run.groupId).toBe('group-1')
    expect(run.ended).toBe('2026-11-24T09:00:00.000Z')
    expect(run.node).toBe('node-d')
  })

  it('keeps the group and end unknown on an older node', () => {
    const run = fromSession({ ...session, state: 'ended', ended: { reason: 'idle' } }, holder)
    expect(run.groupId).toBeNull()
    expect(run.ended).toBeNull()
  })

  it('offers only delete once the session stopped', () => {
    const run = fromSession({ ...session, state: 'ended', ended: { reason: 'idle' } }, holder)
    expect(run.state).toBe('stopped')
    expect(run.actions).toEqual(['delete'])
  })
})
