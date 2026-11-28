// Realm administration: secrets, email, sign-in providers, admins, policies, onboarding, placement and audit.
import { onboardingRoutes } from '../admin/onboarding'
import { placementRoutes } from '../admin/placement'
import { policyRoutes } from '../admin/policies'
import { settingRoutes } from '../admin/settings'
import type { Handler } from '../context'

export const adminRoutes: Record<string, Handler> = {
  ...settingRoutes,
  ...policyRoutes,
  ...onboardingRoutes,
  ...placementRoutes,
}
