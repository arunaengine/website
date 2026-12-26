// The caller's rights in an applet's group and the features in effect on its host node, as the
// applet rules need them. Before the account is read every right stays unknown, and unknown never allows.
import { useStartAccess } from '@/components/compute/starts/access'
import { useAruna } from '@/composables/useAruna'
import type { Access } from '@/lib/applets/rights'

export function useAppletAccess() {
  const { userInfo } = useAruna()
  const start = useStartAccess()

  function access(groupId: string): Access {
    const info = userInfo.value
    if (!info) return { read: null, write: null, admin: null, home: null }
    const { write, admin, home } = start.access(groupId)
    return { read: info.groups.some((group) => group.group_id === groupId), write, admin, home }
  }

  return { access, features: start.features }
}
