import { describe, expect, it } from 'vitest'
import type { AutomationCondition } from '@/lib/api/automations'
import { refuseLine, skipLine } from './forecast'

// Sunday 29 Nov 2026, 04:30 in Berlin.
const SUNDAY = new Date(Date.UTC(2026, 10, 29, 3, 30))
const weekdays: Extract<AutomationCondition, { kind: 'weekdays' }> = { kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'], zone: 'Europe/Berlin' }
const office: Extract<AutomationCondition, { kind: 'time_of_day' }> = { kind: 'time_of_day', from: '08:00', to: '18:00', zone: 'Europe/Berlin' }

describe('skipped right now', () => {
  it('names the first condition that does not hold', () => {
    expect(skipLine({ mode: 'all', items: [weekdays] }, SUNDAY, null)).toBe('Right now it would be skipped. It is Sunday in Europe/Berlin. It runs only Monday to Friday.')
    expect(skipLine({ mode: 'all', items: [office] }, SUNDAY, null)).toMatch(/^Right now it would be skipped\. It is 04:30 in Europe\/Berlin\. It runs only between 08:00 and 18:00/)
  })

  it('goes ahead when one condition of any holds, and a file condition does not apply by hand', () => {
    expect(skipLine({ mode: 'any', items: [weekdays, { ...office, from: '04:00', to: '05:00' }] }, SUNDAY, null)).toBe('')
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, null)).toBe('')
    expect(skipLine({ mode: 'any', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, null)).toBe('Right now it would be skipped. None of its conditions applies to this start.')
  })

  it('checks the file of an uploaded event as the node does', () => {
    const upload = { kind: 'data_uploaded', bucket: 'raw', key: 'run1/S05_R1.fastq', version_id: 'V', path: '/p', size_bytes: 512 } as const
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, upload)).toMatch(/^Right now it would be skipped\. The file S05_R1\.fastq is 512\sB, less than 1\sKiB\.$/)
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', pattern: '*.fastq' }] }, SUNDAY, upload)).toBe('')
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', pattern: '*_R2.fastq' }] }, SUNDAY, upload)).toBe('Right now it would be skipped. The file S05_R1.fastq does not match *_R2.fastq.')
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', min_bytes: 1 }] }, SUNDAY, { ...upload, size_bytes: null })).toMatch(/size of file S05_R1\.fastq is not known/)
  })

  it('claims nothing in an unknown zone', () => {
    expect(skipLine({ mode: 'all', items: [{ ...weekdays, zone: 'Nowhere/Here' }] }, SUNDAY, null)).toBeNull()
  })
})

describe('refused right now', () => {
  const at = new Date(Date.UTC(2026, 10, 29, 10, 30))
  const started = (state: string, minutesAgo: number) => ({ state: state as never, created_at: new Date(at.getTime() - minutesAgo * 60_000).toISOString() })

  it('says when the runs at once are reached', () => {
    expect(refuseLine({ max_active_firings: 1 }, [started('running', 5)], at)).toBe('Right now a limit refuses it. Only one run at a time, and a run is still going.')
    expect(refuseLine({ max_active_firings: 1 }, [started('succeeded', 5)], at)).toBe('')
  })

  it('counts the starts of this hour and day, but not skipped ones', () => {
    expect(refuseLine({ per_hour: 2 }, [started('succeeded', 5), started('failed', 20)], at)).toBe('Right now a limit refuses it. At most 2 starts per hour, and this hour has had them.')
    expect(refuseLine({ per_hour: 2 }, [started('succeeded', 5), started('skipped', 20)], at)).toBe('')
    expect(refuseLine({ per_hour: 2 }, [started('succeeded', 5), started('succeeded', 40)], at)).toBe('')
  })

  it('uses the limits the node fills in when none is set', () => {
    const effective = { max_active_firings: 1, max_concurrent_workflows: 4, per_hour: 30, per_day: 200, bytes_per_day: 1, max_chain_depth: 3 }
    expect(refuseLine({ effective }, [started('waiting_for_approval', 5)], at)).toMatch(/^Right now a limit refuses it\. Only one run/)
  })
})
