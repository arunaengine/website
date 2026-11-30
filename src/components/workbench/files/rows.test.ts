import { describe, expect, it } from 'vitest'
import type { FileLink } from '../myfiles'
import type { LinkState } from './reads'
import { folderRows, linkRows, noteOf, pickOf, selectedRefs, selectionLine, sizeText, treeEntries, type Branch, type Row } from './rows'

const link = (key: string, collection: string | null = null, nodeId = 'node-b'): FileLink => ({ nodeId, groupId: 'plant', bucket: 'raw', key, collection })
const names = (id: string) => ({ 'node-b': 'Marburg storage', 'node-c': 'Frankfurt compute' })[id] ?? id

describe('sizes and notes', () => {
  it('never turns an unknown size into zero', () => {
    expect(sizeText({ state: 'file', size: null, modified: null })).toBe('')
    expect(sizeText({ state: 'loading' })).toBe('')
    expect(sizeText({ state: 'offline' })).toBe('')
    expect(sizeText({ state: 'bucket', bytes: null, objects: 3, complete: true })).toBe('Size not reported')
    expect(sizeText({ state: 'bucket', bytes: 2048, objects: 3, complete: false })).toBe('At least 2 KiB')
    expect(sizeText({ state: 'folder', count: 1000, more: true })).toBe('More than 1,000 items')
    expect(sizeText({ state: 'file', size: 0, modified: null })).toBe('0 B')
  })

  it('says which of gone, no access and a silent node it is, naming the node', () => {
    expect(noteOf({ state: 'gone', what: 'file' }, 'Marburg storage')).toBe('Deleted from its bucket.')
    expect(noteOf({ state: 'gone', what: 'bucket' }, 'Marburg storage')).toBe('Its bucket was deleted.')
    expect(noteOf({ state: 'denied' }, 'Marburg storage')).toBe('You may no longer read its bucket.')
    expect(noteOf({ state: 'offline' }, 'Marburg storage')).toBe('Not known: Marburg storage did not answer.')
    expect(noteOf({ state: 'file', size: 1, modified: null }, 'Marburg storage')).toBeNull()
  })
})

describe('rows of My files', () => {
  const links = [link('a.tsv', 'Leaf study'), link('b.tsv', 'Leaf study'), link('processed/'), link('runs/results.tsv', null, 'node-c')]
  const states = new Map<string, LinkState>([
    ['node-b|raw|a.tsv', { state: 'file', size: 1024, modified: null }],
    ['node-b|raw|b.tsv', { state: 'gone', what: 'file' }],
    ['node-b|raw|processed/', { state: 'folder', count: 3, more: false }],
    ['node-c|raw|runs/results.tsv', { state: 'offline' }],
  ])

  it('shows collections first, then the links at the top, each with where it is stored', () => {
    const rows = linkRows(links, ['Leaf study'], states, null, names)
    expect(rows.map((row) => [row.name, row.size, row.where])).toEqual([
      ['Leaf study', '2 items', 'My files'],
      ['processed/', '3 items', 'raw/'],
      ['results.tsv', '', 'raw/runs/'],
    ])
    expect(rows[2]!.note).toBe('Not known: Frankfurt compute did not answer.')
    expect(rows[2]!.opens).toBe(true)
  })

  it('keeps a gone link in its collection and does not open it', () => {
    const rows = linkRows(links, ['Leaf study'], states, 'Leaf study', names)
    expect(rows.map((row) => [row.name, row.opens, row.note])).toEqual([
      ['a.tsv', true, null],
      ['b.tsv', false, 'Deleted from its bucket.'],
    ])
  })
})

describe('the selection', () => {
  const links = [link('a.tsv', 'Leaf study'), link('b.tsv', 'Leaf study'), link('processed/')]
  const states = new Map<string, LinkState>([
    ['node-b|raw|a.tsv', { state: 'file', size: 1024, modified: null }],
    ['node-b|raw|b.tsv', { state: 'file', size: 1024, modified: null }],
    ['node-b|raw|processed/', { state: 'folder', count: 3, more: false }],
  ])
  const rows = linkRows(links, ['Leaf study'], states, null, names)
  const inside = linkRows(links, ['Leaf study'], states, 'Leaf study', names)

  it('counts the selected rows and the size of the files it knows', () => {
    expect(selectionLine([pickOf(inside[0]!, states, links), pickOf(inside[1]!, states, links)])).toBe('2 selected, 2 KiB')
    expect(selectionLine([pickOf(rows[0]!, states, links), pickOf(rows[1]!, states, links)])).toBe('2 selected, 2 KiB in 2 files')
    expect(selectionLine([pickOf(rows[1]!, states, links)])).toBe('1 selected')
  })

  it('hands the Desk every file and folder once, a collection as its links', () => {
    const refs = selectedRefs([pickOf(rows[0]!, states, links), pickOf(inside[0]!, states, links), pickOf(rows[1]!, states, links)])
    expect(refs.map((ref) => ref.key)).toEqual(['a.tsv', 'b.tsv', 'processed/'])
    expect(refs.every((ref) => ref.nodeId === 'node-b' && ref.bucket === 'raw')).toBe(true)
  })
})

describe('the tree of My files', () => {
  const links = [link('a.tsv', 'Leaf study'), link('processed/'), link('')]
  const states = new Map<string, LinkState>()
  const top = linkRows(links, ['Leaf study'], states, null, names)
  const lines = (entries: ReturnType<typeof treeEntries>) => entries.map((entry) => `${'  '.repeat(entry.depth)}${entry.type === 'row' ? entry.row.name : `(${entry.state})`}`)

  it('opens a collection, a folder and a folder inside it, each one level deeper', () => {
    const branches = new Map<string, Branch>([
      ['collection:Leaf study', { state: 'ready', rows: linkRows(links, ['Leaf study'], states, 'Leaf study', names), more: false }],
      [top[1]!.id, { state: 'ready', rows: folderRows('node-b', 'raw', ['processed/day1/'], [{ key: 'processed/x.tsv', size: 2, version_id: 'v' }]), more: true }],
      ['node-b|raw|processed/day1/', { state: 'ready', rows: folderRows('node-b', 'raw', [], [{ key: 'processed/day1/deep.tsv', size: 1, version_id: 'v' }]), more: false }],
    ])
    const opened = new Set(['collection:Leaf study', top[1]!.id, 'node-b|raw|processed/day1/'])
    const entries = treeEntries(top, opened, (row: Row) => branches.get(row.id) ?? null)

    expect(lines(entries)).toEqual(['Leaf study', '  a.tsv', 'processed/', '  day1/', '    deep.tsv', '  x.tsv', '  (more)', 'raw'])
    expect(entries.filter((entry) => entry.type === 'row').map((entry) => entry.type === 'row' && entry.open)).toEqual([true, null, true, true, null, null, false])
    // A row inside an opened folder is picked like any other.
    const deep = entries.find((entry) => entry.type === 'row' && entry.row.name === 'deep.tsv')
    expect(deep?.type === 'row' && pickOf(deep.row, states, links).refs).toEqual([{ nodeId: 'node-b', bucket: 'raw', key: 'processed/day1/deep.tsv' }])
  })

  it('hides what a closed row holds, and says a read under way, a failure or an empty folder', () => {
    expect(lines(treeEntries(top, new Set(), () => ({ state: 'loading' })))).toEqual(['Leaf study', 'processed/', 'raw'])
    expect(lines(treeEntries(top, new Set([top[1]!.id]), () => null))).toEqual(['Leaf study', 'processed/', '  (loading)', 'raw'])
    const failed = treeEntries(top, new Set([top[2]!.id]), () => ({ state: 'failed', text: 'You may no longer read its bucket.' }))
    expect(failed.find((entry) => entry.type === 'note')).toMatchObject({ state: 'failed', text: 'You may no longer read its bucket.' })
    expect(lines(treeEntries(top, new Set([top[1]!.id]), () => ({ state: 'ready', rows: [], more: false })))).toEqual(['Leaf study', 'processed/', '  (empty)', 'raw'])
  })
})
