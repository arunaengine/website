import { describe, expect, it, vi } from 'vitest'

const state = { shown: false, answer: null as { state: string } | null }
vi.mock('@/composables/usePortalFeatures', () => ({ usePortalFeatures: () => ({ shown: () => state.shown, stateOf: () => state.answer }) }))
vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ displayName: String }) }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ myGroups: { value: [] } }) }))
const { useSectionLink } = await import('./switched')

describe('the link to a Monitor section', () => {
  it('leads to the section while it shows or is off, and nowhere while it is hidden', () => {
    const link = useSectionLink('applets', '#monitor-applets')
    expect(link.value).toBeNull()
    state.answer = { state: 'off' }
    expect(useSectionLink('applets', '#monitor-applets').value).toEqual({ name: 'compute', query: { tab: 'monitor' }, hash: '#monitor-applets' })
    state.answer = null
    state.shown = true
    expect(useSectionLink('applets', '#monitor-applets').value).toMatchObject({ hash: '#monitor-applets' })
  })
})
