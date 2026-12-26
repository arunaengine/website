import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { UserInfoResponse } from '@/lib/api'
import { mayResume as mayResumeApplet } from '@/lib/applets/rights'
import { sampleApplet } from '@/lib/applets/testing'
import { mayResume as mayResumeAutomation } from '@/lib/automations/rights'

const userInfo = ref<UserInfoResponse | null>(null)
const canAdminGroups = ref(false)

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ userInfo, canAdminGroups }) }))
vi.mock('@/composables/aruna/effectiveFeatures', () => ({ featureInEffect: () => 'on', loadFeatures: vi.fn() }))

const { useStartAccess } = await import('./access')
const { useAppletAccess } = await import('@/components/applets/access')

function makeUser(userId: string, realmId = 'realm-a'): UserInfoResponse {
  return {
    user: { user_id: userId, name: 'Ada', subject_ids: [], attributes: {} },
    realm: { realm_id: realmId, roles: [] },
    groups: [{
      group_id: 'g1',
      display_name: 'Lab',
      roles: [{
        role_id: 'r1',
        name: 'admin',
        permissions: {
          [`/${realmId}/g/g1/admin`]: 'Write',
          [`/${realmId}/g/g1/**`]: 'Write',
        },
      }],
    }],
    preferences: { favourite_metadata_ids: [] },
  }
}

const offAutomation = {
  lifecycle: 'paused' as const,
  pause_reason: 'account_off' as const,
  pending: null,
  approved_by: 'u2',
  spec: { triggers: [{ kind: 'manual' }] } as never,
}
const offApplet = sampleApplet({ lifecycle: 'paused', account_off: true })
const on = { automations: true, applets: true }

describe('start and applet access for visiting admins', () => {
  it('refuses Resume for a visiting group admin when the owner account is switched off', () => {
    const start = useStartAccess()
    const applet = useAppletAccess()

    userInfo.value = makeUser('01JUSER@realm-a', 'realm-a')
    expect(mayResumeAutomation(offAutomation, start.access('g1'), on)).toBe(true)
    expect(mayResumeApplet(offApplet, applet.access('g1'))).toBe(true)

    userInfo.value = makeUser('01JUSER@realm-other', 'realm-a')
    expect(mayResumeAutomation(offAutomation, start.access('g1'), on)).toBe(false)
    expect(mayResumeApplet(offApplet, applet.access('g1'))).toBe(false)
  })
})
