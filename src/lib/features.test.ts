import { afterEach, describe, expect, it } from 'vitest'
import { applyPortalConfig } from '@/lib/config'
import { FEATURES, featureShown, nodeFeature, olderHides, type FeatureContext, type OlderContext } from './features'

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

describe('older portal switches', () => {
  const member = (overrides: Partial<OlderContext> = {}): OlderContext => ({ older: { notebooks: false }, attributes: {}, isRealmAdmin: false, reason: 'default', ...overrides })

  it('hide a feature from members while the policy sets nothing for it, and not from realm admins', () => {
    expect(olderHides('notebooks', member())).toBe(true)
    expect(featureShown('notebooks', context({ olderHidden: olderHides('notebooks', member()) }))).toBe(false)
    expect(olderHides('notebooks', member({ isRealmAdmin: true }))).toBe(false)
  })

  it('stop counting once the policy sets the feature', () => {
    expect(olderHides('notebooks', member({ reason: 'realm' }))).toBe(false)
    expect(olderHides('notebooks', member({ reason: 'group' }))).toBe(false)
    expect(featureShown('notebooks', context({ inEffect: 'off', olderHidden: olderHides('notebooks', member({ reason: 'realm' })) }))).toBe(false)
  })

  it('change nothing without an older map or an older entry', () => {
    expect(olderHides('notebooks', member({ older: null }))).toBe(false)
    expect(olderHides('notebooks', member({ older: {} }))).toBe(false)
    expect(olderHides('notebooks', member({ older: { notebooks: true } }))).toBe(false)
  })

  it('keep deciding on a node without the effective features route, as before', () => {
    expect(olderHides('notebooks', member({ reason: undefined }))).toBe(true)
    expect(featureShown('notebooks', context({ inEffect: 'unknown', olderHidden: olderHides('notebooks', member({ reason: undefined })) }))).toBe(false)
  })

  it('let a person\'s own stored on show the feature, as before', () => {
    expect(olderHides('notebooks', member({ attributes: { 'ui.feature.notebooks': 'on' } }))).toBe(false)
  })
})
