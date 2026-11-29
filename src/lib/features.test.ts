import { afterEach, describe, expect, it } from 'vitest'
import { applyPortalConfig } from '@/lib/config'
import { FEATURES, featureShown, nodeFeature, type FeatureContext } from './features'

function context(overrides: Partial<FeatureContext> = {}): FeatureContext {
  return { attributes: {}, inEffect: 'on', ...overrides }
}

afterEach(() => {
  applyPortalConfig({})
})

describe('portal feature resolution', () => {
  it('offers every key of the node once, with runs under its older portal name', () => {
    const keys = ['runs', 'workflows', 'notebooks', 'applets', 'vault', 'assistant', 'plugins', 'connectors', 'shares', 'placement', 'profiles', 'repositories', 's3-keys', 'watches', 'federation', 'automations']
    expect(FEATURES.map((info) => info.node).sort()).toEqual([...keys].sort())
    expect(nodeFeature('runs')?.key).toBe('compute')
    expect(FEATURES.filter((info) => info.offByDefault).map((info) => info.node).sort()).toEqual(['applets', 'automations'])
  })

  it('hides what is off for the group, whatever the person chose', () => {
    expect(featureShown('workflows', context({ inEffect: 'off', attributes: { 'ui.feature.workflows': 'on' } }))).toBe(false)
  })

  it('keeps an unknown state offered, so nothing turns off while the node has not answered', () => {
    expect(featureShown('applets', context({ inEffect: 'unknown' }))).toBe(true)
  })

  it('lets a person hide only, never turn a feature on', () => {
    expect(featureShown('profiles', context({ attributes: { 'ui.feature.profiles': 'off' } }))).toBe(false)
    expect(featureShown('profiles', context({ attributes: { 'ui.feature.profiles': 'on' } }))).toBe(true)
    expect(featureShown('connectors', context({ attributes: { 'ui.feature.connectors': 'maybe' } }))).toBe(true)
  })

  it('hides a feature the deployment turned off', () => {
    applyPortalConfig({ features: { tes: false, jobs: false } })
    expect(featureShown('compute', context())).toBe(false)
    expect(featureShown('notebooks', context())).toBe(false)
  })

  it('keeps compute while one compute flag is on', () => {
    applyPortalConfig({ features: { tes: false } })
    expect(featureShown('compute', context())).toBe(true)
    expect(featureShown('notebooks', context())).toBe(false)
  })
})
