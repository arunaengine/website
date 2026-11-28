// Realm administration: secrets, email, sign-in providers, admins, policies, onboarding, placement and audit.
import { policyRoutes } from '../admin/policies'
import type { Handler } from '../context'

export const adminRoutes: Record<string, Handler> = {
  ...policyRoutes,
}
