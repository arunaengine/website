import { describe, expect, it } from 'vitest'
import { aliasProblem, entryOf, jobReadable, located, pinNote, sourceOf, type SourceEntry } from './sqlSources'

describe('SQL sources', () => {
  it('keeps the pinned version of a seeded file while its key stays', () => {
    const entry = entryOf({ alias: 't1', source: { key: 'runs/a.parquet', version_id: 'v1' } })

    expect(sourceOf(entry)).toEqual({ key: 'runs/a.parquet', version_id: 'v1' })
    expect(pinNote(entry)).toBe('Version v1')
    // Another key is another file, so the version of the old one is not sent with it.
    expect(sourceOf({ ...entry, value: 'runs/b.parquet' })).toEqual({ key: 'runs/b.parquet' })
    expect(pinNote({ ...entry, value: 'runs/b.parquet' })).toBeNull()
  })

  it('keeps a pinned snapshot or release of a table and the format of a folder', () => {
    const table = entryOf({ alias: 'r', source: { table: 'lab.samples', snapshot_id: '3051729675574597004' } })
    expect(sourceOf(table)).toEqual({ table: 'lab.samples', snapshot_id: '3051729675574597004' })
    expect(pinNote(entryOf({ alias: 'r', source: { table: 'lab.samples', release: 'v1' } }))).toBe('Release v1')

    const folder = entryOf({ alias: 'f', source: { prefix: 'in/', format: 'csv' } })
    expect(sourceOf({ ...folder, format: 'tsv' })).toEqual({ prefix: 'in/', format: 'tsv' })
  })

  it('sends keys, folders and table names exactly as written', () => {
    const entry: SourceEntry = { alias: 't1', kind: 'key', value: ' runs/a b.csv ', format: 'parquet' }

    expect(sourceOf(entry)).toEqual({ key: ' runs/a b.csv ' })
    expect(sourceOf({ ...entry, kind: 'prefix', value: ' in/ ' })).toEqual({ prefix: ' in/ ', format: 'parquet' })
    expect(located({ ...entry, value: '' })).toBe(false)
    expect(located({ ...entry, kind: 'prefix', value: '' })).toBe(true)
  })

  it('offers a job only for Parquet files and Iceberg tables', () => {
    const of = (kind: SourceEntry['kind'], value: string, format: SourceEntry['format'] = 'parquet'): SourceEntry => ({ alias: 't', kind, value, format })

    expect(jobReadable([of('table', 'lab.a'), of('key', 'a.parquet'), of('prefix', 'in/')])).toBe(true)
    expect(jobReadable([of('key', 'a.csv')])).toBe(false)
    expect(jobReadable([of('prefix', 'in/', 'json_lines')])).toBe(false)
  })

  it('names the reason table names cannot be sent', () => {
    const named = (alias: string): SourceEntry => ({ alias, kind: 'key', value: 'a.parquet', format: 'parquet' })
    expect(aliasProblem([named('t1'), named('t1')])).toBe('Each table name is used once.')
    expect(aliasProblem([named(' t1')])).toBe('Table names are letters, digits and "_", not starting with a digit.')
    expect(aliasProblem([named('t1'), named('_b')])).toBeNull()
  })
})
