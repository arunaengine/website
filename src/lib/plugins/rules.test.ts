import { describe, expect, it } from 'vitest'
import type { InstallSummary } from '@/lib/api/plugins'
import { approvalGrants, belowGroup, byPlugin, compareVersions, fullPattern, narrowedGrants, partsGrants, partsProblem, pathProblem, settingValue, startParts, summaryChanges, waitsForApproval } from './rules'

const GROUP = '/R1/g/G1'

const summary = (over: Partial<InstallSummary> = {}): InstallSummary => ({
  id: 'I', plugin: 'p', title: null, version: '1.0.0', digest: 'sha256:1', group: 'G1',
  permissions: [{ permission: 'read', required: true, granted: [`${GROUP}/**`] }],
  connections: [{ name: 'catalog', url: 'https://c.example.org/', methods: ['POST'], required: true, granted: true, stored: false }],
  triggers: ['manual'], secrets: [], warnings: [], tasks: [], ...over,
})

describe('rights paths', () => {
  it('keeps the group part fixed and refuses what the node refuses', () => {
    expect(belowGroup(`${GROUP}/meta/runs/**`, GROUP)).toBe('/meta/runs/**')
    expect(fullPattern(GROUP, 'data/qc/**')).toBe(`${GROUP}/data/qc/**`)
    for (const good of ['/**', '/meta/**', 'meta/runs', '/data/qc/**']) expect(pathProblem(good)).toBeNull()
    for (const bad of ['/admin/**', '/meta/', '/meta/../x', '/meta/**/x', '/data/a*b', '']) expect(pathProblem(bad)).not.toBeNull()
  })
})

describe('versions', () => {
  it('orders by number parts', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    const grouped = byPlugin([{ name: 'b', version: '1.0.0' }, { name: 'a', version: '0.9.0' }, { name: 'a', version: '0.10.0' }].map((entry) => ({ ...entry, title: null, digest: '', size: 0, published_by: '', published_at_ms: 0 })))
    expect([...grouped.keys()]).toEqual(['a', 'b'])
    expect(grouped.get('a')!.map((entry) => entry.version)).toEqual(['0.10.0', '0.9.0'])
  })
})

describe('approval', () => {
  it('waits only without a lost receiver and keeps narrowed rights', () => {
    expect(waitsForApproval({ status: 'blocked', blocked_reason: null })).toBe(true)
    expect(waitsForApproval({ status: 'blocked', blocked_reason: 'the receiver is drained' })).toBe(false)
    const waiting = summary({ permissions: [{ permission: 'read', required: true, granted: [`${GROUP}/meta/**`] }, { permission: 'write', required: true, granted: [] }] })
    expect(approvalGrants(waiting)).toEqual({ read: [`${GROUP}/meta/**`] })
    expect(narrowedGrants(summary(), GROUP)).toEqual({})
    expect(narrowedGrants(waiting, GROUP)).toEqual({ read: [`${GROUP}/meta/**`] })
  })

  it('starts a change with the rights held now and keeps a right left empty not granted', () => {
    const lines = [{ permission: 'read', required: true, granted: [`${GROUP}/meta/**`] }, { permission: 'write', required: false, granted: [] }]
    const parts = startParts(lines, GROUP, '')
    expect(parts).toEqual({ read: '/meta/**', write: '' })
    expect(partsGrants(parts, GROUP)).toEqual({ read: [`${GROUP}/meta/**`], write: [] })
    expect(partsProblem(parts, true)).toBeNull()
    expect(startParts(lines, GROUP).write).toBe('/**')
    expect(partsProblem(parts)?.permission).toBe('write')
  })

  it('names what changes between two summaries', () => {
    const before = summary()
    const after = summary({
      triggers: ['manual', 'dataset_updated'],
      permissions: [...before.permissions, { permission: 'write', required: true, granted: [] }],
      connections: [{ ...before.connections[0]!, methods: ['POST', 'PUT'] }],
      secrets: [{ slot: 'key', kind: 'bearer', secret: 'group:key', value: false }],
    })
    expect(summaryChanges(before, after)).toEqual([
      { key: 'starts', items: [{ kind: 'new', subject: 'dataset_updated' }] },
      { key: 'rights', items: [{ kind: 'new', subject: 'write' }] },
      { key: 'services', items: [{ kind: 'more', subject: 'https://c.example.org/', detail: 'PUT' }] },
      { key: 'secrets', items: [{ kind: 'new', subject: 'key', detail: 'bearer' }] },
    ])
    expect(summaryChanges(before, before)).toEqual([])
  })
})

describe('setting values', () => {
  it('reads numbers and true or false unless kept as text', () => {
    expect(settingValue(' 24 ', false)).toBe(24)
    expect(settingValue('true', false)).toBe(true)
    expect(settingValue('#data', false)).toBe('#data')
    expect(settingValue('35390', true)).toBe('35390')
  })
})
