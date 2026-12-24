// The group role named "public" for one group: who may change it, what it
// covers, and the create-then-delete replacement the role API requires.
import { computed, ref, watch, type Ref } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { localNodeId } from '@/composables/s3/endpoints'
import type { GroupDetailResponse, GroupPermissionLevel } from '@/lib/api'
import { isGroupAdmin } from '@/lib/groupAdmin'
import {
  PUBLIC_ROLE_NAME,
  coveringRules,
  dataRoot,
  managedRole,
  targetPath,
  withGrants,
  withoutGrants,
  type PublicTarget,
} from '@/lib/publicAccess'
import { errorMessage } from '@/lib/utils'

export function usePublicAccess(groupId: Ref<string | null | undefined>) {
  const { currentUser, getGroup, createGroupRole, deleteGroupRole, realmInfo, nodeInfo } = useAruna()

  const detail = ref<GroupDetailResponse | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let generation = 0

  async function load() {
    const id = groupId.value
    const current = ++generation
    // A reload of the same group keeps its roles on screen until the answer lands.
    if (detail.value?.group_id !== id) detail.value = null
    error.value = null
    if (!id) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const response = await getGroup(id)
      if (current !== generation) return
      detail.value = response
    } catch (err) {
      if (current !== generation) return
      detail.value = null
      error.value = errorMessage(err)
    } finally {
      if (current === generation) loading.value = false
    }
  }

  watch(groupId, () => void load(), { immediate: true })

  const roles = computed(() => detail.value?.roles ?? [])
  const role = computed(() => managedRole(roles.value))
  const canManage = computed(() =>
    Boolean(detail.value && isGroupAdmin(detail.value, currentUser.value?.id ?? '')),
  )
  const groupName = computed(() => detail.value?.display_name ?? null)

  function root(nodeId: string | null | undefined): string {
    const realmId =
      detail.value?.realm_id ?? realmInfo.value?.realm_id ?? nodeInfo.value?.node.realm_id ?? ''
    return dataRoot(realmId, groupId.value ?? '', nodeId || (localNodeId() ?? ''))
  }

  function pathOf(nodeId: string | null | undefined, target: PublicTarget): string {
    return targetPath(root(nodeId), target)
  }

  /** The public rules that let everyone read the target; empty means private. */
  function rulesFor(nodeId: string | null | undefined, target: PublicTarget): string[] {
    return coveringRules(roles.value, pathOf(nodeId, target))
  }

  function isPublic(nodeId: string | null | undefined, target: PublicTarget): boolean {
    return rulesFor(nodeId, target).length > 0
  }

  // The role API has no update: the replacement is created first, so the
  // group is never without its public rules, then the old copy is removed.
  async function replaceRole(change: (current?: Record<string, string>) => Record<string, GroupPermissionLevel>) {
    const id = groupId.value
    if (!id) throw new Error('No group is selected.')
    const shown = role.value?.role_id
    const listed = detail.value?.roles ?? []
    // Another admin may have changed the rules since the page read them.
    const found = (await getGroup(id)).roles.filter((entry) => managedRole([entry]))
    // Several roles may have this name, and the node gives them in no fixed order.
    const previous = found.find((entry) => entry.role_id === shown) ?? found[0]
    const known = listed.some((entry) => entry.role_id === previous?.role_id)
    if (previous && previous.role_id !== shown && (found.length > 1 || known)) {
      throw new Error(
        `The public role "${PUBLIC_ROLE_NAME}" that this page shows is gone, and another one has the same name. Nothing was changed. Reload the page and try again.`,
      )
    }
    const permissions = change(previous?.permissions)
    // Whoever holds the role is a member of the group through it, also without a rule.
    const people = previous?.assigned_users ?? []
    if (Object.keys(permissions).length || people.length) {
      await createGroupRole(id, {
        name: PUBLIC_ROLE_NAME,
        permissions,
        assigned_users: people,
        public: true,
      })
    }
    if (previous) {
      try {
        await deleteGroupRole(id, previous.role_id)
      } catch (err) {
        throw new Error(
          `The updated "${PUBLIC_ROLE_NAME}" role was created, but the previous copy could not be removed: ${errorMessage(err)}. Delete it in the group's roles.`,
        )
      }
    }
    await load()
  }

  async function grant(nodeId: string | null | undefined, targets: readonly PublicTarget[]) {
    const paths = targets.map((target) => pathOf(nodeId, target))
    await replaceRole((current) => withGrants(current, paths))
  }

  async function revoke(nodeId: string | null | undefined, targets: readonly PublicTarget[]) {
    const paths = targets.map((target) => pathOf(nodeId, target))
    await replaceRole((current) => withoutGrants(current, paths))
  }

  /** Removes a rule as it is stored, also an older one that does not reach the name it shows. */
  async function revokeRule(rule: string) {
    await replaceRole((current) => withoutGrants(current, [rule], true))
  }

  return {
    detail,
    loading,
    error,
    role,
    roles,
    canManage,
    groupName,
    reload: load,
    root,
    pathOf,
    rulesFor,
    isPublic,
    grant,
    revoke,
    revokeRule,
  }
}

export type PublicAccess = ReturnType<typeof usePublicAccess>
