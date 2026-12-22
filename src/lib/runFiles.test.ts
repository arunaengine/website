import { describe, expect, it } from 'vitest'
import type { DataEntityNode } from './dataEntities'
import type { RunCrateFileRef, RunCrateModel } from './runCrate'
import { rowsOfRole, runFileTree, runRoles } from './runFiles'

const row = (id: string, extra: Partial<DataEntityNode> = {}): DataEntityNode => ({ id, name: id, types: ['File'], depth: 0, parentId: './', directory: false, childIds: [], ...extra })
const file = (id: string): RunCrateFileRef => ({ id, name: id.split('/').pop()! })
const run = (inputs: string[], outputs: string[]): RunCrateModel => ({ inputs: inputs.map(file), outputs: outputs.map(file) })

describe('run file tree', () => {
  it('puts inputs and results in the folders they share and keeps the other files after them', () => {
    const tree = [row('s3://raw/a/x.csv'), row('s3://raw/a/b/y.csv'), row('s3://out/z.csv'), row('notes.txt')]
    const rows = runFileTree(tree, run(['s3://raw/a/x.csv', 's3://raw/a/b/y.csv'], ['s3://out/z.csv']))

    expect(rows.map((entry) => [entry.depth, entry.name, entry.folder?.group.folder])).toEqual([
      [0, 'Inputs', 'a/'], [1, 'x.csv', undefined], [1, 'b/y.csv', undefined],
      [0, 'Results', ''], [1, 'z.csv', undefined],
      [0, 'notes.txt', undefined],
    ])
  })

  it('leaves a file inside a listed folder there and still finds it by its role', () => {
    const tree = [row('s3://raw/set/', { directory: true, childIds: ['s3://raw/set/a.csv', 's3://raw/set/b.csv'] }), row('s3://raw/set/a.csv', { depth: 1, parentId: 's3://raw/set/' }), row('s3://raw/set/b.csv', { depth: 1, parentId: 's3://raw/set/' })]
    const model = run(['s3://raw/set/a.csv'], ['s3://out/z.csv'])
    const rows = runFileTree(tree, model)

    expect(rows.map((entry) => entry.id)).toContain('s3://out/z.csv')
    expect(rowsOfRole(rows, runRoles(model), 'inputs').map((entry) => entry.id)).toEqual(['s3://raw/set/', 's3://raw/set/a.csv'])
  })

  it('shows a file that is an input and a result under both filters', () => {
    const model = run(['s3://work/a.csv'], ['s3://work/a.csv'])
    const rows = runFileTree([row('s3://work/a.csv')], model)

    expect(rows).toHaveLength(2)
    for (const role of ['inputs', 'results'] as const) expect(rowsOfRole(rows, runRoles(model), role).at(-1)?.id).toBe('s3://work/a.csv')
  })
})
