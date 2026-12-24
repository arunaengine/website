import { describe, expect, it } from 'vitest'
import {
  emptyPipelineDraft,
  pipelineDraftFrom,
  pipelineRequest,
  pipelineSource,
} from './pipeline'

const context = { groupId: 'group-1', workspaceBucket: 'lab-data', idempotencyKey: 'cell-1' }

function draft() {
  return {
    ...emptyPipelineDraft(),
    name: 'align',
    image: 'ghcr.io/org/tool:1',
    command: 'tool --in /work/in --out /work/out/result.txt',
    inputs: [{ bucket: 'lab-data', key: 'data/reads.csv', path: '/work/in/reads.csv', name: 'reads.csv' }],
    outputs: [{ path: '/work/out/result.txt', key: 'data/result.txt' }],
  }
}

describe('pipelineRequest', () => {
  it('builds a job that works in the notebook bucket', () => {
    const mapping = pipelineRequest(draft(), context)
    expect('blocked' in mapping).toBe(false)
    if ('blocked' in mapping) return
    expect(mapping.request.workspace).toEqual({ mode: 'existing', bucket: 'lab-data' })
    expect(mapping.request.image).toBe('ghcr.io/org/tool:1')
    expect(mapping.request.command).toEqual(['tool', '--in', '/work/in', '--out', '/work/out/result.txt'])
    expect(mapping.request.outputs).toEqual([
      { container_path: '/work/out/result.txt', dest_key: 'data/result.txt', bucket: 'lab-data' },
    ])
    expect(mapping.request.idempotency_key).toBe('cell-1')
    expect(mapping.request.inputs).toEqual([
      {
        bucket: 'lab-data',
        key: 'data/reads.csv',
        dest_key: 'reads.csv',
        container_path: '/work/in/reads.csv',
        mode: 'snapshot',
      },
    ])
  })

  it('takes the number a memory field gives back', () => {
    const mapping = pipelineRequest({ ...draft(), ramGb: 4 as unknown as string }, context)
    expect(mapping).toMatchObject({ request: { ram_bytes: 4 * 1024 ** 3 } })
  })

  it('keeps the version and the node of an input and tells files of one name apart', () => {
    const version_id = '01K8W1B3D5F7H9KMQ1S3V5X7Z1'
    const inputs = ['a', 'b'].map((folder) => ({ bucket: 'db', key: `raw/${folder}/x.csv`, path: `/work/in/raw/${folder}/x.csv`, name: 'x.csv', version_id, source_node_id: 'node-2' }))
    const mapping = pipelineRequest({ ...draft(), inputs }, context)
    if ('blocked' in mapping) throw new Error(mapping.blocked)
    expect(mapping.request.inputs).toEqual(['a', 'b'].map((folder) => ({
      bucket: 'db', key: `raw/${folder}/x.csv`, dest_key: `work/in/raw/${folder}/x.csv`, container_path: `/work/in/raw/${folder}/x.csv`, mode: 'snapshot', version_id, source_node_id: 'node-2',
    })))
    expect(pipelineDraftFrom(pipelineSource(mapping.request)).inputs).toEqual(inputs)
  })

  it('keeps the version and the node of each of two files that share a path at first', () => {
    const inputs = ['a', 'b'].map((folder) => ({ bucket: folder, key: 'x.csv', path: '/work/in/x.csv', name: 'x.csv', version_id: `version-${folder}`, source_node_id: `node-${folder}` }))
    const mapping = pipelineRequest({ ...draft(), inputs }, context)
    if ('blocked' in mapping) throw new Error(mapping.blocked)
    expect(pipelineDraftFrom(pipelineSource(mapping.request)).inputs).toEqual(inputs)
  })

  it('refuses a command that cannot be read', () => {
    const mapping = pipelineRequest({ ...draft(), command: 'tool "unclosed' }, context)
    expect('blocked' in mapping).toBe(true)
  })
})

describe('pipelineDraftFrom', () => {
  it('reads a stored cell back into the form', () => {
    const mapping = pipelineRequest(draft(), context)
    if ('blocked' in mapping) throw new Error(mapping.blocked)
    const again = pipelineDraftFrom(pipelineSource(mapping.request))
    expect(again.name).toBe('align')
    expect(again.image).toBe('ghcr.io/org/tool:1')
    expect(again.command).toBe('tool --in /work/in --out /work/out/result.txt')
    expect(again.outputs).toEqual([{ path: '/work/out/result.txt', key: 'data/result.txt' }])
    expect(again.inputs).toEqual([
      { bucket: 'lab-data', key: 'data/reads.csv', path: '/work/in/reads.csv', name: 'reads.csv' },
    ])
  })

  it('answers an empty form for text that is not a request', () => {
    expect(pipelineDraftFrom('not json').image).toBe('')
  })

  it('survives a stored cell with the wrong shapes', () => {
    const draft = pipelineDraftFrom(
      JSON.stringify({ command: 'tool', inputs: {}, outputs: [{ dest_key: 'a' }] }),
    )
    expect(draft.command).toBe('')
    expect(draft.inputs).toEqual([])
    expect(draft.outputs).toEqual([{ path: '', key: 'a' }])
  })
})
