import { describe, expect, it } from 'vitest'
import { durationWords, grantLines, limitWords, requestText, runWords, shortPath } from './grants'
import { NO_GRANTS, sampleApplet } from './testing'

const NB = ' '

describe('applet grants in words', () => {
  it('drops the realm, group and node a permission path always starts with', () => {
    expect(shortPath('/r1/g/g1/data/n1/raw/**')).toBe('raw/**')
    expect(shortPath('raw/**')).toBe('raw/**')
  })

  it('says a run time in whole hours or minutes', () => {
    expect(durationWords(3_600_000)).toBe(`1${NB}hour`)
    expect(durationWords(7_200_000)).toBe(`2${NB}hours`)
    expect(durationWords(900_000)).toBe(`15${NB}min`)
  })

  it('names each run cap and says no cap when none is set', () => {
    expect(runWords(null, null, null)).toBe('no cap')
    expect(runWords(1, null, null)).toBe(`up to 1${NB}CPU core`)
    expect(runWords(2, 1024 ** 3, 3_600_000)).toBe(`up to 2${NB}CPU cores, 1${NB}GiB memory and 1${NB}hour`)
  })

  it('counts uploads, forms and runs together in the visitor limits', () => {
    const lines = Object.fromEntries(limitWords({ visitor_hourly: 1, visitor_daily: 20, applet_daily: 100, active_runs: 3 }))
    expect(lines['Each visitor']).toBe(`up to 1${NB}upload, form or run an hour and 20 a day`)
    expect(lines['All visitors together']).toBe(`up to 100${NB}uploads, forms or runs a day`)
    expect(lines['Runs at once']).toBe('up to 3')
    expect(lines['Largest upload']).toBe('no cap')
    expect(lines['Each run']).toBe('no cap')
  })

  it('lists one fact per line and only the limits that are set', () => {
    const grants = {
      ...NO_GRANTS,
      read: ['/r/g/g1/data/n1/raw/**'],
      references: ['/r/g/g1/data/n1/ref/**'],
      start: { kind: 'workflow' as const, workflow_id: '01KWORKFLOW000000000000001', version: 4 },
      submissions: { bucket: 'inbox', prefix: 'reads/' },
      limits: { ...NO_GRANTS.limits, upload_bytes: 1024 ** 2 },
    }
    expect(grantLines(grants, { workflow: () => 'Assemble' })).toEqual([
      ['Reads', 'raw/**'],
      ['Refers to', 'ref/**'],
      ['Starts', `Workflow Assemble, version${NB}4`],
      ['Takes in files', 'inbox/reads/, one folder per visitor'],
      ['Largest upload', `1${NB}MiB`],
    ])
    expect(grantLines(null)).toEqual([])
  })

  it('names a workflow by a short ID when its name is unknown', () => {
    const grants = { ...NO_GRANTS, start: { kind: 'workflow' as const, workflow_id: '01KWORKFLOW000000000000001', version: 1 } }
    const [[, text]] = grantLines(grants) as [[string, string]]
    expect(text).not.toContain('01KWORKFLOW000000000000001')
    expect(text).toMatch(/^Workflow 01KWORKF.*0001, version/)
  })

  it('sums up a waiting request from the record alone', () => {
    const pending = { version: 2, access: 'public' as const, grants: { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'] }, origins: [], requested_by: 'u1', requested_at: '2026-11-20T08:00:00Z' }
    expect(requestText(sampleApplet({ pending }))).toBe('Version 2, update of version 1, 1 grant')
    expect(requestText(sampleApplet({ pending: { ...pending, grants: NO_GRANTS }, live_version: null }))).toBe('Version 2, first approval, no grants')
    expect(requestText(sampleApplet())).toBeNull()
  })
})
