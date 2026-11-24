import { describe, expect, it } from 'vitest'
import { STATE_WORDS } from '@/lib/terms'
import {
  RUN_STATE_WORDS,
  isActiveState,
  isFinishedState,
  knownBytes,
  knownTime,
  millisTime,
  runActions,
  runKey,
  type RunState,
} from './run'

const ALL: RunState[] = ['queued', 'starting', 'running', 'cancelling', 'completed', 'failed', 'cancelled', 'unknown', 'stopped']

describe('run states', () => {
  it('uses the shared state words', () => {
    expect(RUN_STATE_WORDS.completed).toBe(STATE_WORDS.completed)
    expect(RUN_STATE_WORDS.stopped).toBe('Stopped')
    expect(new Set(ALL.map((state) => RUN_STATE_WORDS[state])).size).toBe(ALL.length)
  })

  it('keeps unknown neither active nor finished', () => {
    expect(isActiveState('unknown')).toBe(false)
    expect(isFinishedState('unknown')).toBe(false)
    expect(ALL.filter(isActiveState)).toEqual(['queued', 'starting', 'running', 'cancelling'])
    expect(ALL.filter(isFinishedState)).toEqual(['completed', 'failed', 'cancelled', 'stopped'])
  })
})

describe('runActions', () => {
  it('offers cancel only while active', () => {
    for (const state of ALL) {
      const cancel = runActions('tool', state).includes('cancel')
      expect(cancel, state).toBe(['queued', 'starting', 'running'].includes(state))
    }
    expect(runActions('tool', 'cancelling')).toEqual([])
  })

  it('offers run again and delete only when finished', () => {
    expect(runActions('workflow', 'completed')).toEqual(['run-again', 'delete'])
    expect(runActions('tool', 'failed')).toEqual(['run-again', 'delete'])
    expect(runActions('tool', 'cancelled')).toEqual(['run-again', 'delete'])
    expect(runActions('system', 'completed')).toEqual(['delete'])
    expect(runActions('workflow', 'running')).toEqual(['cancel'])
  })

  it('offers nothing for an unknown state', () => {
    for (const kind of ['tool', 'script', 'workflow', 'session', 'system'] as const) {
      expect(runActions(kind, 'unknown'), kind).toEqual([])
    }
  })

  it('leaves only opening when the node says the caller may not change the run', () => {
    expect(runActions('tool', 'running', false)).toEqual([])
    expect(runActions('workflow', 'completed', false)).toEqual([])
    expect(runActions('session', 'running', false)).toEqual(['open-notebook'])
    expect(runActions('workflow', 'completed', true)).toEqual(['run-again', 'delete'])
    expect(runActions('workflow', 'completed', null)).toEqual(['run-again', 'delete'])
  })

  it('stops a session instead of cancelling it', () => {
    expect(runActions('session', 'running')).toEqual(['open-notebook', 'stop-session'])
    expect(runActions('session', 'stopped')).toEqual(['delete'])
    expect(runActions('session', 'queued')).toEqual([])
  })
})

describe('runKey', () => {
  it('tells runs apart by node, kind and id', () => {
    const one = runKey({ holder: { nodeId: 'node-a', apiBase: 'https://a' }, kind: 'tool', id: 'x' })
    expect(one).toBe('node-a/tool/x')
    expect(runKey({ holder: { nodeId: 'node-b', apiBase: 'https://b' }, kind: 'tool', id: 'x' })).not.toBe(one)
    expect(runKey({ holder: { nodeId: 'node-a', apiBase: 'https://a' }, kind: 'workflow', id: 'x' })).not.toBe(one)
  })
})

describe('known values', () => {
  it('keeps a missing or unreadable time unknown', () => {
    expect(knownTime(undefined)).toBeNull()
    expect(knownTime('')).toBeNull()
    expect(knownTime('not a time')).toBeNull()
    expect(knownTime('2026-11-24T08:00:00+00:00')).toBe('2026-11-24T08:00:00+00:00')
    expect(millisTime(0)).toBeNull()
    expect(millisTime(undefined)).toBeNull()
    expect(millisTime(Date.UTC(2026, 10, 24, 8))).toBe('2026-11-24T08:00:00.000Z')
  })

  it('keeps a missing or malformed size unknown', () => {
    expect(knownBytes(undefined)).toBeNull()
    expect(knownBytes(null)).toBeNull()
    expect(knownBytes('')).toBeNull()
    expect(knownBytes('-4')).toBeNull()
    expect(knownBytes('12.5')).toBeNull()
    expect(knownBytes('0')).toBe(0)
    expect(knownBytes('2048')).toBe(2048)
    expect(knownBytes(-1)).toBeNull()
    expect(knownBytes(4096)).toBe(4096)
  })
})
