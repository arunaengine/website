import { describe, expect, it, vi } from 'vitest'
import { buildNotebook, notebookCreateTools, type NotebookHost } from '@/lib/assistant/notebookCreate'
import { DENIAL_MESSAGE, type ApprovalGate, type ApprovalRequest } from '@/lib/assistant/types'
import { parseNotebook } from '@/lib/notebook/nbformat'

function host(options: { existing?: string[]; group?: string | null; off?: boolean } = {}) {
  const written: Array<{ bucket: string; key: string; text: string; node: string | null }> = []
  const value: NotebookHost = {
    refusal: () => (options.off ? 'Notebooks are off in this portal.' : null),
    groupId: () => (options.group === undefined ? 'g1' : options.group),
    bucketNode: async (bucket) => (bucket === 'reads' ? { node: 'node-2' } : `${bucket} is no bucket of this group that this person can read.`),
    exists: async (bucket, key) => (options.existing ?? []).includes(`${bucket}/${key}`),
    write: async (bucket, key, text, node) => void written.push({ bucket, key, text, node }),
    selection: () => [{ bucket: 'reads', key: 'run-1/S1.fastq.gz' }],
    changed: vi.fn(),
  }
  return { value, written }
}

function gate(approve = true, enabled = true) {
  const asked: ApprovalRequest[] = []
  const value: ApprovalGate = { enabled: () => enabled, guards: () => true, ask: async (request) => (asked.push(request), approve) }
  return { value, asked }
}

async function create(target: NotebookHost, approval: ApprovalGate, input: Record<string, unknown>) {
  const entry = notebookCreateTools(async () => target, approval).create_notebook!
  return entry.execute!(input as never, { toolCallId: 'call-1', messages: [], context: undefined }) as Promise<Record<string, any>>
}

describe('create_notebook', () => {
  it('writes a valid nbformat 4 notebook with its title, inputs and cells, and answers where it opens', async () => {
    const { value, written } = host()
    const approval = gate()
    const result = await create(value, approval.value, {
      bucket: 'reads',
      name: 'QC look',
      title: 'Quality of run 1',
      intro: 'Reads the counts.',
      dependencies: 'pandas',
      inputs: [{ bucket: 'other', key: 'samples.csv' }],
      use_selection: true,
      cells: [{ kind: 'code', source: 'import pandas as pd' }],
    })
    expect(result).toEqual({ bucket: 'reads', key: 'notebooks/qc-look.ipynb', node: 'node-2', cells: 3, route: { name: 'notebook', params: { bucketId: 'reads', key: 'notebooks/qc-look.ipynb' }, query: { group: 'g1', node: 'node-2' } } })
    expect(approval.asked[0]!.changes).toEqual(['New file: reads/notebooks/qc-look.ipynb', 'Runtime: Python', 'Cells: 3'])
    const doc = JSON.parse(written[0]!.text)
    expect(doc).toMatchObject({ nbformat: 4, metadata: { aruna: { runtime: 'python-notebook', workspace_bucket: 'reads', group_id: 'g1', dependencies: { kind: 'requirements', text: 'pandas\n' } } } })
    expect(parseNotebook(written[0]!.text).cells.map((cell) => cell.cell_type)).toEqual(['markdown', 'code', 'code'])
    const inputs = parseNotebook(written[0]!.text).cells[1]!.source
    expect(inputs).toContain('"s3://other/samples.csv"')
    expect(inputs).toContain('"/work/data/run-1/S1.fastq.gz"')
    expect(value.changed).toHaveBeenCalledOnce()
  })

  it('never writes over a file, into another bucket, or after a denial', async () => {
    const taken = host({ existing: ['reads/notebooks/qc.ipynb'] })
    expect((await create(taken.value, gate().value, { bucket: 'reads', name: 'qc' })).error).toContain('exists already')
    const foreign = host()
    expect((await create(foreign.value, gate().value, { bucket: 'elsewhere', name: 'qc' })).error).toContain('elsewhere is no bucket of this group')
    const off = host({ off: true })
    expect((await create(off.value, gate().value, { bucket: 'reads', name: 'qc' })).error).toContain('Notebooks are off')
    const declined = host()
    expect(await create(declined.value, gate(false).value, { bucket: 'reads', name: 'qc' })).toEqual({ error: DENIAL_MESSAGE })
    expect([...taken.written, ...foreign.written, ...off.written, ...declined.written]).toEqual([])
  })

  it('writes without asking while approvals are off', async () => {
    const { value, written } = host()
    const approval = gate(false, false)
    await create(value, approval.value, { bucket: 'reads', name: 'deno', folder: 'work/', runtime: 'deno-notebook' })
    expect(approval.asked).toEqual([])
    expect(written[0]!.key).toBe('work/deno.ipynb')
  })

  it('refuses an unknown runtime and a cell of another kind', () => {
    expect(buildNotebook({ bucket: 'reads', name: 'x', runtime: 'r-notebook' }, 'g1', [])).toContain('Unknown runtime')
    expect(buildNotebook({ bucket: 'reads', name: 'x', cells: [{ kind: 'raw', source: '' }] }, 'g1', [])).toBe('A cell is code or markdown.')
  })
})
