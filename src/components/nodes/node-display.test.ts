import { describe, expect, it } from 'vitest'
import { nodeOnline, nodePresence, uptimeLabel } from './node-display'

const server = (patch: Record<string, unknown> = {}) => ({ kind: 'server' as const, present: false, connection_status: 'configured' as const, info: null, ...patch })
const NOW = Date.parse('2026-11-03T12:00:00Z')

describe('node presence', () => {
  it('reads a realm node without confirmation as not confirmed, never as down', () => {
    expect(nodePresence(server())).toBe('unconfirmed')
    expect(nodePresence(server(), { state: 'ok' })).toBe('unconfirmed')
    expect(nodePresence(server(), { state: 'unreachable' })).toBe('offline')
  })

  it('counts a confirmed node or a fresh heartbeat as online, whatever a probe says', () => {
    expect(nodePresence(server({ present: true, connection_status: 'connected' }), { state: 'unreachable' })).toBe('online')
    expect(nodeOnline(server({ info: { telemetry: 'fresh' } }))).toBe(true)
    expect(nodeOnline(server({ info: { telemetry: 'stale' } }))).toBe(false)
  })

  it('reads a device by its own contact only', () => {
    expect(nodePresence({ kind: 'user', present: false, connection_status: 'seen' })).toBe('online')
    expect(nodePresence({ kind: 'user', present: false, connection_status: 'unknown' })).toBe('offline')
  })
})

describe('node uptime', () => {
  it.each([
    ['2026-10-31T08:00:00Z', '3 days 4 hours'],
    ['2026-10-31T11:55:00Z', '3 days'],
    ['2026-11-03T07:48:00Z', '4 hours 12 minutes'],
    ['2026-11-03T11:59:00Z', '1 minute'],
    ['2026-11-03T11:59:40Z', 'less than a minute'],
    ['2026-11-03T12:00:30Z', 'less than a minute'],
  ])('names the time since %s in its two largest units', (started, label) => {
    expect(uptimeLabel(started, NOW)).toBe(label)
  })

  it('names nothing without a readable start', () => {
    expect(uptimeLabel(undefined, NOW)).toBeNull()
    expect(uptimeLabel('', NOW)).toBeNull()
    expect(uptimeLabel('soon', NOW)).toBeNull()
  })
})
