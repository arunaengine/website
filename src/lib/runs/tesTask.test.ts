import { describe, expect, it } from 'vitest'
import type { TesTask } from '@/lib/tes'
import { fromTesTask, tesState } from './tesTask'

const holder = { nodeId: 'node-b', apiBase: 'https://b.example/api' }

function task(extra: Partial<TesTask> = {}): TesTask {
  return { id: '01K8W1A0000000000000000000', executors: [{ image: 'alpine', command: ['true'] }], ...extra }
}

describe('tesState', () => {
  it('maps every TES spelling to one run state', () => {
    expect(tesState('UNKNOWN')).toBe('unknown')
    expect(tesState('QUEUED')).toBe('queued')
    expect(tesState('INITIALIZING')).toBe('starting')
    expect(tesState('RUNNING')).toBe('running')
    expect(tesState('PAUSED')).toBe('queued')
    expect(tesState('COMPLETE')).toBe('completed')
    expect(tesState('EXECUTOR_ERROR')).toBe('failed')
    expect(tesState('SYSTEM_ERROR')).toBe('failed')
    expect(tesState('CANCELING')).toBe('cancelling')
    expect(tesState('CANCELED')).toBe('cancelled')
    expect(tesState('PREEMPTED')).toBe('failed')
  })

  it('keeps a missing or unheard state unknown', () => {
    expect(tesState(undefined)).toBe('unknown')
    expect(tesState('SLEEPING')).toBe('unknown')
  })
})

describe('fromTesTask', () => {
  it('keeps the holder it was given', () => {
    const run = fromTesTask(task({ state: 'RUNNING' }), holder)
    expect(run?.holder).toBe(holder)
    expect(run?.kind).toBe('tool')
    expect(run?.actions).toEqual(['cancel'])
  })

  it('leaves out a task without an id', () => {
    expect(fromTesTask(task({ id: undefined }), holder)).toBeNull()
  })

  it('keeps times, inputs and results unknown when the view leaves them out', () => {
    const run = fromTesTask(task({ state: 'COMPLETE' }), holder)!
    expect(run.created).toBeNull()
    expect(run.started).toBeNull()
    expect(run.ended).toBeNull()
    expect(run.inputs).toBeNull()
    expect(run.results.files).toBeNull()
    expect(run.record).toEqual({ status: 'unknown' })
    expect(run.title).toBeNull()
    expect(run.groupId).toBeNull()
  })

  it('reads times, files and sizes from the logs', () => {
    const run = fromTesTask(task({
      state: 'COMPLETE',
      name: 'count words',
      creation_time: '2026-11-24T08:00:00Z',
      tags: { 'aruna-engine.org/group': 'group-1' },
      inputs: [{ url: 's3://data/in.txt', path: '/in/in.txt', source_node_id: 'node-a', version_id: 'v1' }],
      logs: [{
        logs: [],
        start_time: '2026-11-24T08:01:00Z',
        end_time: '2026-11-24T08:02:00Z',
        outputs: [
          { url: 's3://results/out.txt', path: '/out/out.txt', size_bytes: '2048' },
          { url: 's3://results/odd.txt', path: '/out/odd.txt', size_bytes: '' },
        ],
      }],
    }), holder)!
    expect(run.title).toBe('count words')
    expect(run.groupId).toBe('group-1')
    expect([run.created, run.started, run.ended]).toEqual(['2026-11-24T08:00:00Z', '2026-11-24T08:01:00Z', '2026-11-24T08:02:00Z'])
    expect(run.inputs).toEqual([{ name: '/in/in.txt', bucket: 'data', key: 'in.txt', versionId: 'v1', nodeId: 'node-a', url: 's3://data/in.txt', size: null }])
    expect(run.results.files?.map((file) => [file.bucket, file.key, file.size])).toEqual([['results', 'out.txt', 2048], ['results', 'odd.txt', null]])
    expect(run.actions).toEqual(['run-again', 'delete'])
  })

  it('keeps the end unknown while the last attempt runs', () => {
    const run = fromTesTask(task({
      state: 'RUNNING',
      logs: [
        { logs: [], start_time: '2026-11-24T08:01:00Z', end_time: '2026-11-24T08:02:00Z', outputs: [] },
        { logs: [], start_time: '2026-11-24T08:03:00Z', outputs: [] },
      ],
    }), holder)!
    expect(run.started).toBe('2026-11-24T08:01:00Z')
    expect(run.ended).toBeNull()
  })

  it('reads the node and the wait from the derived tags', () => {
    const run = fromTesTask(task({ state: 'PAUSED', tags: { 'aruna-engine.org/node-id': 'node-x', 'aruna-engine.org/waiting-for': 'bucket_key' } }), holder)!
    expect(run.node).toBe('node-x')
    expect(run.holder).toBe(holder)
    expect(run.state).toBe('queued')
    expect(run.waitingFor).toBe('bucket-key')
    const older = fromTesTask(task({ state: 'PAUSED' }), holder)!
    expect(older.node).toBeNull()
    expect(older.waitingFor).toBeNull()
  })

  it('reads a session task as a session that stops', () => {
    const tags = { 'aruna-engine.org/session': 'notebook', 'aruna-engine.org/session-runtime': 'python-notebook' }
    const running = fromTesTask(task({ state: 'RUNNING', tags }), holder)!
    expect(running.kind).toBe('session')
    expect(running.actions).toEqual(['open-notebook', 'stop-session'])
    const ended = fromTesTask(task({ state: 'COMPLETE', tags }), holder)!
    expect(ended.state).toBe('stopped')
    expect(ended.actions).toEqual(['delete'])
  })
})
