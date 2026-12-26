// The caller's rights and the features in effect for a workflow's group, as rights.ts needs them.
// Before the account is read, both stay unknown, and unknown never allows.
import { featureInEffect, loadFeatures } from '@/composables/aruna/effectiveFeatures'
import { useAruna } from '@/composables/useAruna'
import { writesInGroup } from '@/composables/useWorkflowCatalog'
import type { Access, Features } from '@/lib/automations/rights'
import { ownRolesWrite } from '@/lib/groupAdmin'

export function useStartAccess() {
  const { userInfo, canAdminGroups } = useAruna()

  /** WRITE on the group, and whether the caller is its admin or a realm admin of groups. */
  function access(groupId: string): Access {
    const info = userInfo.value
    if (!info) return { write: null, admin: null, home: null }
    const group = info.groups.find((entry) => entry.group_id === groupId)
    const admin = Boolean(group && ownRolesWrite(group.roles, `/${info.realm.realm_id}/g/${groupId}/admin`)) || canAdminGroups.value
    // Visiting accounts of another realm cannot take over a group service account.
    const [, userRealm] = info.user.user_id.split('@')
    const home = Boolean(userRealm) && userRealm === info.realm.realm_id
    return { write: Boolean(group && writesInGroup(group.roles)), admin, home }
  }

  /** The features on the node that hosts the workflow; asked once per session. */
  function features(groupId: string, nodeId: string | null): Features {
    void loadFeatures(groupId, nodeId)
    const state = (key: 'automations' | 'applets') => {
      const found = featureInEffect(key, groupId, nodeId)
      return found === 'unknown' ? null : found === 'on'
    }
    return { automations: state('automations'), applets: state('applets') }
  }

  return { access, features }
}
