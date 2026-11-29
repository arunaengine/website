import { describe, expect, it } from 'vitest'
import type { JobFamilyResponse, JobStatusResponse } from '@/lib/jobs'
import { fromJob, fromNodeJob, jobState } from './job'

const holder = { nodeId: 'node-e', apiBase: 'https://e.example/api' }

function job(extra: Partial<JobStatusResponse> = {}): JobStatusResponse {
  return {
    job_id: '01K8W4A0000000000000000000',
    kind: 'storage_purge',
    state: 'running',
    attempts: 1,
    cancel_requested: false,
    created_at: '2026-11-24T08:00:00+00:00',
    updated_at: '2026-11-24T08:00:05+00:00',
    progress: { current: 3, unit: 'objects' },
    workspace_mode: 'none',
    ...extra,
  }
}

function family(extra: Partial<JobFamilyResponse> = {}): JobFamilyResponse {
  return {
    request_digest: 'd',
    canonical_job_id: '01K8W4A0000000000000000000',
    aliases: [],
    alias_count: 0,
    conflict_count: 0,
    logical_state: 'running',
    executions: 1,
    execution_list: [{ execution_id: 'x1', executor_node_id: 'node-f', state: 'running', started_at_ms: Date.UTC(2026, 10, 24, 8, 1), canonical: true }],
    duplicate_successes: 0,
    outputs: [],
    revision: 1,
    projection_digest: 'p',
    partial: false,
    locally_exhausted: false,
    cancel_requested: false,
    ...extra,
  }
}

describe('jobState', () => {
  it('maps every node spelling to one run state', () => {
    const expected: Record<string, string> = {
      queued: 'queued',
      claimed: 'queued',
      awaiting_key: 'queued',
      preparing: 'starting',
      ready: 'starting',
      running: 'running',
      cancelling: 'cancelling',
      canceling: 'cancelling',
      indeterminate: 'unknown',
      succeeded: 'completed',
      failed: 'failed',
      not_run: 'failed',
      cancelled: 'cancelled',
      canceled: 'cancelled',
    }
    for (const [raw, state] of Object.entries(expected)) expect(jobState(raw), raw).toBe(state)
  })

  it('keeps a missing or unheard state unknown', () => {
    expect(jobState(undefined)).toBe('unknown')
    expect(jobState('paused')).toBe('unknown')
    expect(jobState('toString')).toBe('unknown')
  })
})

describe('fromJob', () => {
  it('reads a system job and keeps its holder', () => {
    const run = fromJob(job(), holder)
    expect(run.holder).toBe(holder)
    expect(run.kind).toBe('system')
    expect(run.title).toBe('Permanent deletion')
    expect(run.record).toEqual({ status: 'none' })
    expect(run.actions).toEqual(['cancel'])
    expect(run.started).toBeNull()
    expect(run.ended).toBeNull()
  })

  it('treats the job behind a workflow run as a system job', () => {
    expect(fromJob(job({ kind: 'workflow_run', state: 'succeeded' }), holder).actions).toEqual(['delete'])
  })

  it('shows a requested cancel until the job ends', () => {
    expect(fromJob(job({ cancel_requested: true }), holder).state).toBe('cancelling')
    expect(fromJob(job({ cancel_requested: true, state: 'cancelled' }), holder).state).toBe('cancelled')
    expect(fromJob(job({ cancel_requested: true }), holder).actions).toEqual([])
  })

  it('takes the state, start and results of a distributed job from its family', () => {
    const output = { bucket: 'results', key: 'out/a.txt', version_id: 'v1', execution_id: 'x1', container_path: '/out/a.txt', size: 10, endpoint_url: null }
    const run = fromJob(job({ kind: 'execution', state: 'running', family: family({ logical_state: 'succeeded', outputs: [output] }) }), holder)
    expect(run.kind).toBe('tool')
    expect(run.state).toBe('completed')
    expect(run.started).toBe('2026-11-24T08:01:00.000Z')
    expect(run.results.files).toEqual([{ name: '/out/a.txt', bucket: 'results', key: 'out/a.txt', versionId: 'v1', nodeId: null, url: null, size: 10 }])
    expect(run.actions).toEqual(['run-again', 'delete'])
  })

  it('keeps results unknown while the job is not complete', () => {
    expect(fromJob(job({ kind: 'execution', family: family() }), holder).results.files).toBeNull()
    expect(fromJob(job({ kind: 'execution', state: 'succeeded' }), holder).results.files).toBeNull()
  })

  it('keeps an empty or unreadable time unknown', () => {
    const run = fromJob(job({ created_at: '', finished_at: undefined }), holder)
    expect(run.created).toBeNull()
    expect(run.ended).toBeNull()
  })

  it('offers nothing destructive for an indeterminate job', () => {
    const run = fromJob(job({ kind: 'execution', state: 'indeterminate' }), holder)
    expect(run.state).toBe('unknown')
    expect(run.actions).toEqual([])
  })

  it('reads the group, node, start, wait and rights a newer node sends', () => {
    const run = fromJob(job({
      kind: 'execution',
      state: 'awaiting_key',
      group_id: 'group-1',
      node_id: 'node-f',
      started_at: '2026-11-24T08:00:02+00:00',
      waiting_for: 'bucket_key',
      writable: false,
    }), holder)
    expect(run.groupId).toBe('group-1')
    expect(run.node).toBe('node-f')
    expect(run.holder).toBe(holder)
    expect(run.started).toBe('2026-11-24T08:00:02+00:00')
    expect(run.state).toBe('queued')
    expect(run.waitingFor).toBe('bucket-key')
    expect(run.actions).toEqual([])
  })

  it('keeps what an older node leaves out unknown', () => {
    const run = fromJob(job({ kind: 'execution', state: 'queued' }), holder)
    expect(run.groupId).toBeNull()
    expect(run.node).toBeNull()
    expect(run.waitingFor).toBeNull()
    expect(run.actions).toEqual(['cancel'])
    expect(fromJob(job({ state: 'awaiting_key' }), holder).waitingFor).toBe('bucket-key')
  })

  it('reads a session job as a session that stops', () => {
    const running = fromJob(job({ kind: 'execution', session_runtime: 'deno-notebook' }), holder)
    expect(running.kind).toBe('session')
    expect(running.title).toBe('JavaScript / TypeScript')
    expect(running.actions).toEqual(['open-notebook', 'stop-session'])
    expect(fromJob(job({ kind: 'execution', session_runtime: 'deno-notebook', state: 'succeeded' }), holder).state).toBe('stopped')
  })
})

describe('fromNodeJob', () => {
  it('reads a cancelling system job row', () => {
    const run = fromNodeJob({ job_id: 'j1', kind: 'import_rocrate', session: false, state: 'cancelling', started_at: '2026-11-24T08:00:00+00:00' }, holder)!
    expect(run.kind).toBe('system')
    expect(run.title).toBe('Import RO-Crate')
    expect(run.state).toBe('cancelling')
    expect(run.started).toBe('2026-11-24T08:00:00+00:00')
    expect(run.node).toBe('node-e')
    expect(run.actions).toEqual([])
  })

  it('reads a session row by its flag, not its kind', () => {
    const run = fromNodeJob({ job_id: 'j2', kind: 'execution', session: true, state: 'running' }, holder)!
    expect(run.kind).toBe('session')
    expect(run.actions).toEqual(['open-notebook', 'stop-session'])
    expect(fromNodeJob({ job_id: 'j3', kind: 'execution', session: false, state: 'running' }, holder)!.kind).toBe('tool')
  })

  it('leaves out a row without an id and reads an older row as running', () => {
    expect(fromNodeJob({ kind: 'harvest', session: false, state: 'running' }, holder)).toBeNull()
    const older = fromNodeJob({ job_id: 'j4', kind: 'harvest' }, holder)!
    expect(older.state).toBe('running')
    expect(older.results).toEqual({ place: null, files: null })
  })
})
