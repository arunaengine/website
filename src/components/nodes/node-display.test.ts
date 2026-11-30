import { describe, expect, it } from 'vitest'
import { nodeOnline, nodePresence } from './node-display'

const server = (patch: Record<string, unknown> = {}) => ({ kind: 'server' as const, present: false, connection_status: 'configured' as const, info: null, ...patch })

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
