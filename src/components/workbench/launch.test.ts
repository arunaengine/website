import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import type { AutomationSpec } from '@/lib/api/automations'
import type { StartField } from '@/lib/automations/starting'

// The node's listing per bucket and key, or the error it answers with.
const listed = new Map<string, { key: string; version_id: string; content_type?: string } | Error>()
const sessionEpoch = ref(1)
const groupId = ref('plant')

vi.mock('@/composables/aruna/storage', () => ({
  listBucketObjects: async (bucket: string, query: { prefix: string }) => {
    const found = listed.get(`${bucket}/${query.prefix}`)
    if (found instanceof Error) throw found
    return { bucket, objects: found ? [found] : [], prefixes: [] }
  },
  getBucketUsage: vi.fn(),
}))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch }) }))
vi.mock('@/composables/useGroupSelection', () => ({ activeGroupId: groupId }))

const { placeFiles, readFiles, useLaunchFiles } = await import('./launch')
const { useWorkflowLaunchContext } = await import('@/composables/useWorkflowLaunchContext')

const nodeName = (id: string | null) => ({ n1: 'Giessen main', n3: 'Frankfurt compute' })[id ?? ''] ?? 'A node'
const ref1 = (key: string, nodeId = 'n1', bucket = 'raw') => ({ nodeId, bucket, key })

beforeEach(() => {
  listed.clear()
  listed.set('raw/reads/a.fastq', { key: 'reads/a.fastq', version_id: 'V1', content_type: 'text/plain' })
  listed.set('raw/reads/b.fastq', { key: 'reads/b.fastq', version_id: 'V2' })
  sessionEpoch.value = 1
  groupId.value = 'plant'
  useWorkflowLaunchContext().clear()
})

describe('reading the selected files', () => {
  it('pins each file to the version its node lists and names each one it cannot read with the reason', async () => {
    listed.set('raw/reads/gone.fastq', { key: 'reads/gone.fastq.bak', version_id: 'V9' })
    listed.set('closed/x.fastq', new ApiError(403, 'denied'))
    listed.set('raw/far.fastq', new ApiError(503, 'unavailable'))
    const read = await readFiles([ref1('reads/a.fastq'), ref1('reads/'), ref1('reads/gone.fastq'), ref1('x.fastq', 'n1', 'closed'), ref1('far.fastq', 'n3')], nodeName)
    expect(read.items).toEqual([
      { kind: 'file', bucket: 'raw', key: 'reads/a.fastq', version_id: 'V1', source_node_id: 'n1', size_bytes: null, media_type: 'text/plain' },
      { kind: 'folder', bucket: 'raw', key: 'reads/', version_id: '', source_node_id: 'n1' },
    ])
    expect(read.left).toEqual([
      { name: 'raw/reads/gone.fastq', reason: 'It is no longer found.' },
      { name: 'closed/x.fastq', reason: 'You may not read it.' },
      { name: 'raw/far.fastq', reason: 'Frankfurt compute did not answer.' },
    ])
  })
})

describe('handing files to a launch page', () => {
  it('hands the files once to the workflow it was meant for, through the launch page picks', async () => {
    const files = useLaunchFiles()
    expect(await files.hand({ workflowId: 'wq' }, [ref1('reads/a.fastq'), ref1('reads/gone.fastq')], nodeName)).toBe(true)
    expect(files.take({ workflowId: 'other' })).toBeNull()
    expect(useWorkflowLaunchContext().held.value?.workflowId).toBe('wq')
    await files.hand({ workflowId: 'wq' }, [ref1('reads/a.fastq')], nodeName)
    const taken = files.take({ workflowId: 'wq' })
    expect(taken?.items.map((item) => item.key)).toEqual(['reads/a.fastq'])
    expect(useWorkflowLaunchContext().take('wq')?.items.map((item) => item.version_id)).toEqual(['V1'])
    expect(files.take({ workflowId: 'wq' })).toBeNull()
  })

  it('gives nothing to a launch page opened in another way, and leaves the picks of Data alone', async () => {
    const files = useLaunchFiles()
    await files.hand({ workflowId: 'wq' }, [ref1('reads/a.fastq')], nodeName)
    useWorkflowLaunchContext().stash('wq', [], 'data', 'plant')
    expect(files.take({ workflowId: 'wq' })).toBeNull()
    expect(useWorkflowLaunchContext().take('wq')?.origin).toBe('data')
  })

  it('drops the files when the group or the session changed before the launch page took them', async () => {
    const files = useLaunchFiles()
    await files.hand({ workflowId: 'wq' }, [ref1('reads/a.fastq')], nodeName)
    groupId.value = 'soil'
    expect(files.take({ workflowId: 'wq' })).toBeNull()
    expect(useWorkflowLaunchContext().take('wq')).toBeNull()

    groupId.value = 'plant'
    const late = files.hand({ automationId: 'auto' }, [ref1('reads/a.fastq')], nodeName)
    sessionEpoch.value = 2
    expect(await late).toBe(false)
    expect(files.take({ automationId: 'auto' })).toBeNull()
  })
})

describe('placing files into a start by hand', () => {
  const spec = { stages: [{ name: 'check', kind: 'run', workflow_id: 'wq', version: 2, values_json: JSON.stringify({ reads: '{{trigger.reads}}', out: '{{trigger.out}}', note: 'Run {{trigger.label}}' }) }] } as unknown as Pick<AutomationSpec, 'stages'>
  const field = (key: string, input: string): StartField => ({ key, input, stage: 'check', workflowId: 'wq', version: 2 })
  const fields = [field('reads', 'reads'), field('out', 'out'), field('label', 'note')]
  const schemas = new Map([['wq@2', { properties: { reads: { type: 'string', format: 'file-path', fileFormat: ['http://edamontology.org/format_1930'] }, out: { type: 'string', format: 'directory-path' }, note: { type: 'string' } } }]])
  const item = (key: string, kind: 'file' | 'folder' = 'file', node = 'n3') => ({ kind, bucket: 'raw', key, version_id: kind === 'file' ? 'V1' : '', source_node_id: node })

  it('fills the values that take a whole file or folder address on the node the workflow runs on', () => {
    const placed = placeFiles(spec, fields, schemas, 'n3', { items: [item('reads/a.fastq'), item('reads/', 'folder'), item('reads/b.fastq'), item('table.tsv')], left: [] }, nodeName)
    expect(placed.values).toEqual({ reads: 's3://raw/reads/a.fastq', out: 's3://raw/reads/' })
    expect(placed.left).toEqual([
      { name: 'raw/reads/b.fastq', reason: 'No value of this start takes it.' },
      { name: 'raw/table.tsv', reason: 'No value of this start takes it.' },
    ])
  })

  it('leaves out a file of another node and keeps the files that could not be read', () => {
    const placed = placeFiles(spec, fields, schemas, 'n3', { items: [item('reads/a.fastq', 'file', 'n1')], left: [{ name: 'raw/gone', reason: 'It is no longer found.' }] }, nodeName)
    expect(placed.values).toEqual({})
    expect(placed.left).toEqual([
      { name: 'raw/gone', reason: 'It is no longer found.' },
      { name: 'raw/reads/a.fastq', reason: 'It is on Giessen main, and this workflow runs on Frankfurt compute.' },
    ])
  })

  it('says that a start without values takes no files', () => {
    expect(placeFiles({ stages: [] }, [], new Map(), 'n3', { items: [item('reads/a.fastq')], left: [] }, nodeName).left).toEqual([{ name: 'raw/reads/a.fastq', reason: 'This start takes no files.' }])
  })
})
