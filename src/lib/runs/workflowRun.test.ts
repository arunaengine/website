import { describe, expect, it } from 'vitest'
import type { WorkflowRun, WorkflowRunSnapshot } from '@/lib/api/workflows'
import { fromWorkflowRun, workflowState } from './workflowRun'

const holder = { nodeId: 'node-c', apiBase: 'https://c.example/api' }

const listed: WorkflowRun = {
  run_id: '01K8W2A0000000000000000000',
  group_id: 'group-1',
  workflow_id: '01K8W1B3D5F7H9KMQ1S3V5X7Z2',
  version: '2',
  state: 'running',
  node_id: 'node-c',
  created_at: '2026-11-24T08:00:00+00:00',
  finished_at: null,
  workflow_name: 'hello',
}

function snapshot(extra: Partial<WorkflowRunSnapshot> = {}): WorkflowRunSnapshot {
  return { ...listed, steps: [], outputs: [], inputs: null, output: null, provenance: null, ...extra }
}

describe('workflowState', () => {
  it('maps every node spelling to one run state', () => {
    expect(workflowState('queued')).toBe('queued')
    expect(workflowState('planning')).toBe('starting')
    expect(workflowState('running')).toBe('running')
    expect(workflowState('succeeded')).toBe('completed')
    expect(workflowState('failed')).toBe('failed')
    expect(workflowState('cancelling')).toBe('cancelling')
    expect(workflowState('canceling')).toBe('cancelling')
    expect(workflowState('cancelled')).toBe('cancelled')
    expect(workflowState('canceled')).toBe('cancelled')
    expect(workflowState('unknown')).toBe('unknown')
  })

  it('keeps a missing or unheard state unknown', () => {
    expect(workflowState(undefined)).toBe('unknown')
    expect(workflowState('paused')).toBe('unknown')
    expect(workflowState('constructor')).toBe('unknown')
  })
})

describe('fromWorkflowRun', () => {
  it('keeps the holder and the catalogue item', () => {
    const run = fromWorkflowRun(listed, holder)
    expect(run.holder).toBe(holder)
    expect(run.item).toEqual({ id: '01K8W1B3D5F7H9KMQ1S3V5X7Z2', version: '2' })
    expect(run.title).toBe('hello')
    expect(run.actions).toEqual(['cancel'])
  })

  it('keeps what a list entry does not carry unknown', () => {
    const run = fromWorkflowRun(listed, holder)
    expect(run.steps).toBeNull()
    expect(run.inputs).toBeNull()
    expect(run.results).toEqual({ place: null, files: null })
    expect(run.record).toEqual({ status: 'unknown' })
    expect(run.started).toBeNull()
    expect(run.ended).toBeNull()
  })

  it('marks a step cached only when every task came from the cache', () => {
    const run = fromWorkflowRun(snapshot({
      steps: [
        { step: 'align', state: 'succeeded', total: 2, counts: { succeeded: 2, cached: 2 } },
        { step: 'count', state: 'running', total: 3, counts: { succeeded: 1, running: 2, cached: 1 } },
        { step: 'scatter', state: 'queued', total: null, counts: { queued: 0, cached: 0 } },
      ],
    }), holder)
    expect(run.steps).toEqual([
      { id: 'align', title: null, state: 'completed', started: null, ended: null, cached: true },
      { id: 'count', title: null, state: 'running', started: null, ended: null, cached: false },
      { id: 'scatter', title: null, state: 'queued', started: null, ended: null, cached: null },
    ])
  })

  it('reads inputs, results and sizes from the snapshot', () => {
    const run = fromWorkflowRun(snapshot({
      state: 'succeeded',
      finished_at: '2026-11-24T09:00:00+00:00',
      inputs: {
        reads: [{ bucket: 'data', key: 'a.fq', version_id: 'v1', source_node_id: 'node-a' }, { bucket: 'data', key: 'b.fq', version_id: 'v2' }],
        reference: { bucket: 'refs', key: 'hg38.fa', version_id: 'v3' },
      },
      output: { bucket: 'results', prefix: 'hello/', node_id: 'node-c' },
      outputs: [
        { name: 'table', bucket: 'results', key: 'hello/table.tsv', version_id: 'v9', size: 512 },
        { name: 'log', bucket: '', key: '', size: null },
      ],
    }), holder)
    expect(run.ended).toBe('2026-11-24T09:00:00+00:00')
    expect(run.inputs?.map((file) => [file.name, file.key, file.nodeId])).toEqual([
      ['reads', 'a.fq', 'node-a'],
      ['reads', 'b.fq', null],
      ['reference', 'hg38.fa', null],
    ])
    expect(run.results.place).toEqual({ bucket: 'results', prefix: 'hello/', nodeId: 'node-c' })
    expect(run.results.files?.map((file) => [file.name, file.bucket, file.key, file.size])).toEqual([
      ['table', 'results', 'hello/table.tsv', 512],
      ['log', null, null, null],
    ])
    expect(run.actions).toEqual(['run-again', 'delete'])
  })

  it('reads the run record from the provenance', () => {
    const record = (provenance: WorkflowRunSnapshot['provenance']) => fromWorkflowRun(snapshot({ provenance }), holder).record
    expect(record(null)).toEqual({ status: 'none' })
    expect(record({ document_id: 'doc-1', status: 'written' })).toEqual({ status: 'written', datasetId: 'doc-1' })
    expect(record({ document_id: null, status: null })).toEqual({ status: 'pending' })
    expect(record({ document_id: null, status: 'denied' })).toEqual({ status: 'failed' })
    expect(record({ document_id: 'doc-1', status: 'archived' })).toEqual({ status: 'unknown' })
  })

  it('reads the start, notice, protection and rights a newer node sends', () => {
    const run = fromWorkflowRun(snapshot({
      started_at: '2026-11-24T08:00:05+00:00',
      notice: 'Node node-a coordinates this run.',
      error: null,
      protected: true,
      writable: false,
      steps: [{ step: 'align', state: 'succeeded', total: 1, counts: { succeeded: 1 }, started_at: '2026-11-24T08:00:06+00:00', finished_at: '2026-11-24T08:01:00+00:00' }],
    }), holder)
    expect(run.started).toBe('2026-11-24T08:00:05+00:00')
    expect(run.notice).toBe('Node node-a coordinates this run.')
    expect(run.state).toBe('running')
    expect(run.protected).toBe(true)
    expect(run.node).toBe('node-c')
    expect(run.holder).toBe(holder)
    expect(run.steps?.[0]).toMatchObject({ started: '2026-11-24T08:00:06+00:00', ended: '2026-11-24T08:01:00+00:00' })
    expect(run.actions).toEqual([])
  })

  it('keeps what an older node leaves out unknown', () => {
    const run = fromWorkflowRun(snapshot({ steps: [{ step: 'align', state: 'running', total: 1, counts: { running: 1 } }] }), holder)
    expect(run.started).toBeNull()
    expect(run.notice).toBeNull()
    expect(run.protected).toBeNull()
    expect(run.waitingFor).toBeNull()
    expect(run.steps?.[0]).toMatchObject({ started: null, ended: null })
    expect(run.actions).toEqual(['cancel'])
  })

  it('keeps a result file without bucket or key unknown', () => {
    const run = fromWorkflowRun(snapshot({ outputs: [{ name: 'log', bucket: null, key: null, size: null }] }), holder)
    expect(run.results.files).toEqual([{ name: 'log', bucket: null, key: null, versionId: null, nodeId: null, url: null, size: null }])
  })

  it('offers nothing destructive for an unknown run', () => {
    expect(fromWorkflowRun({ ...listed, state: 'unknown' }, holder).actions).toEqual([])
  })
})
