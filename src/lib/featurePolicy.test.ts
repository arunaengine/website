import { describe, expect, it } from 'vitest'
import type { FeaturePolicy } from '@/lib/api/effectiveFeatures'
import { consequences, differingGroups, endWords, groupSentence, realmSentence, resolveFeature, switchNote, switchOn, type NodeView } from './featurePolicy'

const PLANT = '01JABCDEF0123456789ABCDEFG'
const SOIL = '01JABCDEF0123456789ABCDEFH'
const NODES: NodeView[] = [
  { id: 'n1', name: 'Giessen main', off: [] },
  { id: 'n2', name: 'Marburg storage', off: ['workflows'] },
]

function policy(features: FeaturePolicy['features']): FeaturePolicy {
  return { features }
}

describe('feature policy', () => {
  it('resolves layers in the order of the node', () => {
    const shares = policy({ shares: { mode: 'scoped', default: false, groups: { [PLANT]: true } } })
    expect(resolveFeature(shares, 'shares', PLANT)).toEqual({ on: true, reason: 'group' })
    expect(resolveFeature(shares, 'shares', SOIL)).toEqual({ on: false, reason: 'realm' })
    expect(resolveFeature(shares, 'shares', PLANT, ['shares'])).toEqual({ on: false, reason: 'node' })
    expect(resolveFeature(policy({ shares: { mode: 'forced_off' } }), 'shares', PLANT)).toEqual({ on: false, reason: 'realm' })
  })

  it('keeps applets and automations off until set, and runs on the older compute default', () => {
    expect(resolveFeature(null, 'applets', null)).toEqual({ on: false, reason: 'default' })
    expect(resolveFeature(null, 'runs', null, [], false)).toEqual({ on: false, reason: 'realm' })
    expect(switchOn(null, 'runs', false)).toBe(false)
    expect(switchOn(null, 'vault')).toBe(true)
  })

  it('turns dependents off through their parents', () => {
    const runsOff = policy({ runs: { mode: 'scoped', default: true, groups: { [PLANT]: false } }, automations: { mode: 'scoped', default: true, groups: {} } })
    expect(resolveFeature(runsOff, 'workflows', PLANT)).toEqual({ on: false, reason: 'dependency', dependency: 'runs' })
    expect(resolveFeature(runsOff, 'automations', PLANT)).toEqual({ on: false, reason: 'dependency', dependency: 'workflows' })
    expect(resolveFeature(runsOff, 'automations', SOIL).on).toBe(true)
  })

  it('says where a feature is in effect, with nodes that take it away or do not answer', () => {
    const notebooks = policy({ notebooks: { mode: 'scoped', default: false, groups: { [PLANT]: true } } })
    expect(realmSentence(notebooks, 'notebooks', NODES)).toBe('Off, on for 1 group')
    expect(switchNote(notebooks, 'notebooks', NODES)).toBe('On for 1 group')
    expect(realmSentence(null, 'workflows', NODES)).toBe(`On, off on ${NODES.find((node) => node.off?.length)!.name}`)
    expect(realmSentence(null, 'automations', [...NODES, { id: 'n3', name: 'Frankfurt compute', off: null }])).toBe('Off')
    expect(realmSentence(null, 'vault', [{ id: 'n3', name: 'Frankfurt compute', off: null }])).toBe('On, not known for 1 node')
    const runsOff = policy({ runs: { mode: 'scoped', default: false, groups: {} }, automations: { mode: 'scoped', default: true, groups: {} } })
    expect(switchNote(runsOff, 'automations', [])).toBe('Off, needs Workflows')
    expect(switchNote(policy({ federation: { mode: 'forced_off' } }), 'federation', [])).toBe('Off for all groups. Group settings do not apply.')
  })

  it('names the groups that differ and the parent that holds a dependent off', () => {
    const demo = policy({ workflows: { mode: 'scoped', default: true, groups: { [PLANT]: false } }, automations: { mode: 'scoped', default: true, groups: {} } })
    const name = (id: string) => (id === PLANT ? 'demo' : 'soil')
    expect(differingGroups(demo, 'automations')).toEqual([{ id: PLANT, on: false, reason: 'dependency', dependency: 'workflows' }])
    expect(differingGroups(demo, 'vault')).toEqual([])
    expect(switchNote(demo, 'workflows', [], undefined, name)).toBe('Off for demo')
    expect(switchNote(demo, 'automations', [], undefined, name)).toBe('Off for demo (needs Workflows)')
    expect(switchNote(demo, 'automations', [])).toBe('Off for 1 group')
    const ids = ['G1', 'G2', 'G3', 'G4', 'G5']
    const many = policy({ shares: { mode: 'scoped', default: true, groups: Object.fromEntries(ids.map((id) => [id, false])) } })
    expect(realmSentence(many, 'shares', [], undefined, (id) => id.toLowerCase())).toBe('On, off for g1, g2, g3, +2 more')
    const two = policy({ shares: { mode: 'scoped', default: false, groups: { G1: true, G2: true } } })
    expect(realmSentence(two, 'shares', [], undefined, (id) => id.toLowerCase())).toBe('Off, on for g1 and g2')
  })

  it('previews what a change does to dependents and dropped exceptions', () => {
    const before = policy({ workflows: { mode: 'scoped', default: true, groups: { [SOIL]: false } }, automations: { mode: 'scoped', default: true, groups: {} } })
    const after = policy({ ...before.features, workflows: { mode: 'forced_off' } })
    const result = consequences(before, after)
    expect(result.changed).toEqual(['workflows'])
    expect(result.moves).toEqual([
      { scope: '', key: 'workflows', gain: false, via: undefined },
      { scope: '', key: 'automations', gain: false, via: 'workflows' },
    ])
    expect(result.dropped).toEqual([{ key: 'workflows', count: 1 }])
    expect(result.offs).toBe(true)
  })

  it('never turns an unanswered node into on or off', () => {
    expect(groupSentence([{ state: 'on', reason: 'realm' }, null])).toBe('On, not known for 1 node')
    expect(groupSentence([{ state: 'on', reason: 'realm' }, { state: 'off', reason: 'node' }])).toBe('On, off on 1 of 2 nodes')
    expect(groupSentence([{ state: 'on', reason: 'realm' }, { state: 'off', reason: 'node' }], ['Giessen main', 'Marburg storage'])).toBe('On, off on Marburg storage')
    expect(groupSentence([null, { state: 'unknown', reason: 'unreadable' }])).toBe('Not known')
    expect(groupSentence([{ state: 'off', reason: 'dependency', dependency: 'runs' }, { state: 'off', reason: 'dependency', dependency: 'runs' }])).toBe('Off, needs Runs')
    expect(endWords(null)).toBe('Not known. The node did not answer.')
    expect(endWords({ state: 'unknown', reason: 'unreadable' })).toBe('Not known. The node cannot read the realm settings.')
  })
})
