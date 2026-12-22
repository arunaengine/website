import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatBytes, formatDate, formatDateTime, formatDuration, formatResourceGb, gbToGib, gibToGb, relativeTime, urlSegments } from './utils'

describe('formatDateTime', () => {
  it('reads day, short month, year and a 24 hour clock without seconds', () => {
    expect(formatDateTime(new Date(2026, 9, 29, 13, 38, 19))).toBe('29\u00a0Oct\u00a02026,\u00a013:38')
    expect(formatDateTime(new Date(2026, 8, 3, 7, 5))).toBe('3\u00a0Sep\u00a02026,\u00a007:05')
  })

  it('keeps a UTC date on its calendar day and leaves an unreadable value empty', () => {
    expect(formatDate('2026-10-29', true)).toBe('29 Oct 2026')
    expect(formatDate('2026-04-05', true)).toBe('5 Apr 2026')
    expect(formatDateTime('2026-04-05T00:30:00Z', true)).toBe('5\u00a0Apr\u00a02026,\u00a000:30')
    expect(formatDateTime('not a date')).toBe('')
  })
})

describe('relativeTime', () => {
  afterEach(() => vi.useRealTimers())

  it('counts within a week and names the date beyond it, in both directions', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 12, 0) })
    const at = (days: number) => relativeTime(new Date(2026, 11, 22 + days, 12, 0).toISOString())
    expect(at(-6)).toBe('6\u00a0days ago')
    expect(at(-8)).toBe('14\u00a0Dec\u00a02026')
    expect(at(6)).toBe('in 6\u00a0days')
    expect(at(8)).toBe('30\u00a0Dec\u00a02026')
  })
})

describe('formatResourceGb', () => {
  it('names a whole number of GiB in GiB', () => {
    expect(formatResourceGb(2.147483648)).toBe('2\u00a0GiB')
  })

  it('reads decimal GB in binary units, one decimal at most', () => {
    expect(formatResourceGb(500)).toBe('465.7\u00a0GiB')
    expect(formatResourceGb(0.75)).toBe('715.3\u00a0MiB')
  })
})

describe('gibToGb', () => {
  it('turns a typed GiB amount into the decimal GB the node takes, and back', () => {
    expect(gibToGb(2)).toBe(2.147483648)
    expect(gbToGib(2.147483648)).toBe(2)
    expect(gbToGib(gibToGb(0.5))).toBe(0.5)
  })
})

describe('formatBytes', () => {
  it('keeps the figure and its unit on one line', () => {
    expect(formatBytes(39 * 1024 ** 4)).toBe('39\u00a0TiB')
    expect(formatBytes(0)).toBe('0\u00a0B')
  })
})

describe('formatDuration', () => {
  it('keeps short durations as they were', () => {
    expect(formatDuration(42_000)).toBe('42s')
    expect(formatDuration(190_000)).toBe('3m 10s')
    expect(formatDuration((23 * 60 + 5) * 60_000)).toBe('23h 05m')
  })

  it('names a wait of a day and more in days and hours', () => {
    expect(formatDuration(2_421_514_400)).toBe('28d 0h')
    expect(formatDuration(24 * 3_600_000)).toBe('1d 0h')
    expect(formatDuration((2 * 24 + 5) * 3_600_000 + 59 * 60_000)).toBe('2d 5h')
  })
})

describe('urlSegments', () => {
  it('cuts a URL after its slashes and query marks and never inside the host name', () => {
    const url = 'https://data.example-repository.org/records/123/files/a.csv?download=1&x=2'
    const parts = urlSegments(url)
    expect(parts.join('')).toBe(url)
    expect(parts).toContain('data.example-repository.org/')
    expect(parts.at(-1)).toBe('x=2')
  })
})
