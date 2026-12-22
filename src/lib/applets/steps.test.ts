import { describe, expect, it } from 'vitest'
import { newSpec } from './spec'
import { changeLines, changed, NEW_DATASET, partDone, partWords, placesOf, proposedNames, type BuilderState, type ChangeContext, type PartNames } from './steps'
import { readTable, type FileTable } from './table'

const TABLE = readTable('site,day,depth\nreef,2026-01-01,1.5\nbay,2026-01-02,2.5\n', 'raw/depths.csv') as FileTable
const SOURCE = { type: 'file' as const, bucket: 'reef', key: 'raw/depths.csv', node: null }

const NAMES: PartNames = {
  group: 'Lab',
  workflow: (id) => (id === 'wf-1' ? 'Assemble' : null),
  dataset: (id) => (id === 'ds-1' ? 'Reef data' : null),
  host: (node) => (node === null ? { name: 'Node A', domain: 'apps.example.org' } : null),
}

const CONTEXT: ChangeContext = {
  table: null,
  read: { source: SOURCE, table: TABLE },
  buckets: ['reef', 'inbox'],
  starters: ['wf-1'],
  datasets: ['ds-1'],
  newDataset: true,
  hosts: [{ nodeId: null, peer: 'peer-a' }, { nodeId: 'n2', peer: 'peer-b' }],
  slugTyped: false,
}

const empty = (): BuilderState => ({ spec: newSpec(), name: '', slug: '', dataset: null, node: null, files: null })

function apply(state: BuilderState, part: Parameters<typeof changed>[1], input: unknown, context: Partial<ChangeContext> = {}): BuilderState {
  const next = changed(state, part, input, { ...CONTEXT, ...context })
  if (typeof next === 'string') throw new Error(next)
  return next
}

describe('applet builder changes', () => {
  it('reads a chart file and proposes the first chart that fits', () => {
    const state = apply(empty(), 'data', { kind: 'chart', bucket: 'reef', key: 'raw/depths.csv' })
    expect(state.spec.source).toEqual(SOURCE)
    expect(state.spec.chart).toEqual({ type: 'bar', x: 'site', y: 'depth', split: null })
    expect(partDone(state, 0, TABLE)).toBe(true)
    expect(partDone(state, 1, TABLE)).toBe(true)
  })

  it('refuses a file that was not read first', () => {
    expect(changed(empty(), 'data', { kind: 'table', bucket: 'reef', key: 'other.csv' }, CONTEXT)).toContain('the file is read before the change is offered')
  })

  it('refuses a bucket outside the group and a workflow without an Applet trigger', () => {
    expect(changed(empty(), 'data', { kind: 'form', bucket: 'elsewhere' }, CONTEXT)).toBe('elsewhere is no bucket of this group.')
    expect(changed(empty(), 'data', { kind: 'form', bucket: 'inbox', starts: 'wf-2' }, CONTEXT)).toContain('no Applet trigger')
    expect(changed(empty(), 'data', { kind: 'nothing' }, CONTEXT)).toBe('Say what it does: app, chart, table or form.')
  })

  it('keeps a form folder without a leading slash and names what it starts', () => {
    const state = apply(empty(), 'data', { kind: 'form', bucket: 'inbox', folder: '/reads/', starts: 'wf-1' })
    expect(state.spec.form).toMatchObject({ bucket: 'inbox', prefix: 'reads/', automation: 'wf-1' })
    expect(placesOf(state, NAMES)).toMatchObject({ 'Uploads go to': 'inbox', Folder: 'reads/', 'Starts for each upload': 'Assemble' })
  })

  it('checks a look against the file and the form fields', () => {
    const chart = apply(empty(), 'data', { kind: 'chart', bucket: 'reef', key: 'raw/depths.csv' })
    expect(changed(chart, 'look', { chart: { type: 'bar', x: 'depth', y: 'site' } }, { ...CONTEXT, table: TABLE })).toBe('These columns do not fit this kind of chart.')
    expect(changed(chart, 'look', { filters: ['depth'] }, { ...CONTEXT, table: TABLE })).toContain('People cannot filter by depth')
    expect(changed(chart, 'look', { columns: [] }, { ...CONTEXT, table: null })).toBe('Choose a file and wait until it is read first.')
    const form = apply(empty(), 'data', { kind: 'form', bucket: 'inbox' })
    expect(changed(form, 'look', { files: 3 }, CONTEXT)).toBe('An upload takes one or two files.')
    expect(changed(form, 'look', { fields: ['Password'] }, CONTEXT)).toContain('not for Password')
    expect(apply(form, 'look', { fields: ['Notes', 'Sample name'], files: 2 }).spec.form).toMatchObject({ fields: ['Sample name', 'Notes'], files: 2 })
  })

  it('makes the address from the name until the address is typed', () => {
    const named = apply(empty(), 'name', { name: 'Reef Depths!' })
    expect(named.slug).toBe('reef-depths')
    expect(apply(named, 'name', { name: 'Other' }, { slugTyped: true }).slug).toBe('reef-depths')
    expect(changed(named, 'name', { slug: 'Bad Slug' }, CONTEXT)).toContain('lower case letters')
    expect(changed(named, 'name', { name: ' ' }, CONTEXT)).toBe('A name takes 1 to 120 characters.')
  })

  it('takes only Datasets and nodes the person may use', () => {
    expect(changed(empty(), 'name', { dataset: NEW_DATASET }, { ...CONTEXT, newDataset: false })).toContain('may not create a Dataset')
    expect(changed(empty(), 'name', { dataset: 'ds-9' }, CONTEXT)).toContain('no Dataset of this group')
    expect(changed(empty(), 'name', { node: 'n9' }, CONTEXT)).toBe('That node does not host applets for this group.')
    expect(apply(empty(), 'name', { node: 'peer-b' }).node).toBe('n2')
  })

  it('takes only the three access kinds', () => {
    expect(apply(empty(), 'access', { access: 'group_members' }).spec.access).toBe('group_members')
    expect(changed(empty(), 'access', { access: 'everyone' }, CONTEXT)).toContain('private, group_members or public')
  })

  it('says each changed place once, in the order of the form', () => {
    const before = apply(empty(), 'data', { kind: 'chart', bucket: 'reef', key: 'raw/depths.csv' })
    const after = apply(apply(before, 'access', { access: 'public' }), 'name', { name: 'Depths', dataset: 'ds-1' })
    expect(changeLines(before, after, NAMES)).toEqual([
      'Access: Anyone with the address, was Only me and approvers for now',
      'Name: Depths',
      'Address: depths.apps.example.org',
      'Source kept in: Reef data, its files join its history',
    ])
    expect(changeLines(after, after, NAMES)).toEqual([])
    expect(partWords(empty(), 0, NAMES)).toBe('Not chosen yet')
    expect(partWords(after, 2, NAMES)).toBe('Anyone with the address')
  })

  it('is done only when the name, a valid address and a Dataset are set', () => {
    const chart = apply(empty(), 'data', { kind: 'chart', bucket: 'reef', key: 'raw/depths.csv' })
    expect(partDone(chart, 3, TABLE)).toBe(false)
    expect(partDone(apply(chart, 'name', { name: 'Depths', dataset: NEW_DATASET }), 3, TABLE)).toBe(true)
  })

  it('proposes names from what the applet shows', () => {
    const chart = apply(empty(), 'data', { kind: 'chart', bucket: 'reef', key: 'raw/depths.csv' })
    expect(proposedNames(chart.spec)).toEqual(['Depth per site', 'Depth chart'])
    expect(proposedNames(apply(empty(), 'data', { kind: 'table', bucket: 'reef', key: 'raw/depths.csv' }).spec)).toEqual(['Depths table', 'Depths'])
    expect(proposedNames(apply(empty(), 'data', { kind: 'form', bucket: 'inbox' }).spec)).toEqual(['Upload to inbox', 'File upload'])
    expect(proposedNames(newSpec())).toEqual(['New applet'])
  })
})
