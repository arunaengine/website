import { describe, expect, it } from 'vitest'
import { refuseLine, skipLine } from './forecast'

// Sunday 29 Nov 2026, 04:30 in Berlin.
const SUNDAY = new Date(Date.UTC(2026, 10, 29, 3, 30))
const weekdays = { kind: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'], zone: 'Europe/Berlin' } as const
const office = { kind: 'time_of_day', from: '08:00', to: '18:00', zone: 'Europe/Berlin' } as const

describe('skipped right now', () => {
  it('names the first condition that does not hold', () => {
    expect(skipLine({ mode: 'all', items: [weekdays] }, SUNDAY, 'hand')).toBe('Right now it would be skipped. It is Sunday in Europe/Berlin. It runs only Monday to Friday.')
    expect(skipLine({ mode: 'all', items: [office] }, SUNDAY, 'hand')).toMatch(/^Right now it would be skipped\. It is 04:30 in Europe\/Berlin\. It runs only between 08:00 and 18:00/)
  })

  it('goes ahead when one condition of any holds, and a file condition does not apply by hand', () => {
    expect(skipLine({ mode: 'any', items: [weekdays, { ...office, from: '04:00', to: '05:00' }] }, SUNDAY, 'hand')).toBe('')
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, 'hand')).toBe('')
    expect(skipLine({ mode: 'any', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, 'hand')).toBe('Right now it would be skipped. None of its conditions applies to a start by hand.')
  })

  it('claims nothing about the file of an event or an unknown zone', () => {
    expect(skipLine({ mode: 'all', items: [{ kind: 'file', min_bytes: 1024 }] }, SUNDAY, 'event')).toBeNull()
    expect(skipLine({ mode: 'all', items: [{ ...weekdays, zone: 'Nowhere/Here' }] }, SUNDAY, 'hand')).toBeNull()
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
