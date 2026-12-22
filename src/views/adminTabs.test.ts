import { describe, expect, it } from 'vitest'
import { adminTabs } from './adminTabs'

describe('realm administration tabs', () => {
  it('names the two placement machines apart', () => {
    const tabs = adminTabs({ placement: true, policies: true })

    expect(tabs.map((tab) => tab.id)).toEqual([
      'realm',
      'groups',
      'compute',
      'assistant',
      'placement',
      'data-placement',
      'policies',
      'secrets',
      'federation',
      'portal-features',
    ])
    expect(tabs.map((tab) => tab.label)).toContain('Record placement')
    expect(tabs.map((tab) => tab.label)).toContain('Data placement')
    expect(tabs.map((tab) => tab.label)).not.toContain('Placement')
    expect(tabs.map((tab) => tab.id)).not.toContain('residency')
    expect(tabs.at(-1)).toMatchObject({ id: 'portal-features', label: 'Features' })
  })

  it('offers the jobs tab after the assistant when system jobs are on', () => {
    const tabs = adminTabs({ placement: false, policies: false, jobs: true })

    expect(tabs.map((tab) => tab.id)).toEqual(['realm', 'groups', 'compute', 'assistant', 'jobs', 'secrets', 'federation', 'portal-features'])
  })

  it('drops both placement tabs when the feature is off', () => {
    const tabs = adminTabs({ placement: false, policies: false })

    expect(tabs.map((tab) => tab.id)).toEqual(['realm', 'groups', 'compute', 'assistant', 'secrets', 'federation', 'portal-features'])
  })

  it('always offers the realm and node secrets as one Secrets tab', () => {
    const tabs = adminTabs({ placement: false, policies: false })

    expect(tabs.find((tab) => tab.id === 'secrets')).toMatchObject({ id: 'secrets', label: 'Secrets' })
  })
})
