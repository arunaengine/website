// Mirrors the backend permission gates for a group: only direct roles grant
// WRITE or apply DENY (public roles only ever grant READ on the node).
import type { ApiRole, GroupDetailResponse, GroupMember } from '@/lib/api'
import { permissionRegex } from '@/lib/permissionGlob'

/**
 * The account an approved workflow or applet runs under: a member whose id is the id of its only
 * role. The node makes and removes both, so neither is a person or a role to manage.
 */
export function isRunAccount(member: Pick<GroupMember, 'user_id' | 'roles'>): boolean {
  return member.roles.length === 1 && member.user_id.startsWith(`${member.roles[0]!.role_id}@`)
}

/** The role of such an account. */
export function isRunRole(role: Pick<ApiRole, 'role_id' | 'assigned_users'>): boolean {
  return role.assigned_users?.length === 1 && role.assigned_users[0]!.startsWith(`${role.role_id}@`)
}

export function hasGroupWrite(
  detail: GroupDetailResponse,
  target: string,
  userId: string,
): boolean {
  const own = detail.roles.filter((role) => role.assigned_users?.includes(userId))
  return ownRolesAllowWrite(own, target)
}

/** WRITE on `target` through the caller's own roles, as /access/users/me lists them. */
export function ownRolesWrite(roles: readonly ApiRole[], target: string): boolean {
  return ownRolesAllowWrite(roles, target)
}

export { permissionRegex }

// A pattern the portal cannot read counts as matching for a DENY and as not matching for a grant.
function matches(pattern: string, target: string, unread: boolean): boolean {
  return permissionRegex(pattern)?.test(target) ?? unread
}

/**
 * WRITE on `target` as the node decides it from the caller's own roles: a matching direct DENY
 * wins, else a matching WRITE grants. Patterns match as the node's glob matcher does.
 */
export function ownRolesAllowWrite(roles: readonly ApiRole[], target: string): boolean {
  const rules = roles.flatMap((role) => Object.entries(role.permissions)).map(([pattern, value]) => [pattern, value.toLowerCase()] as const)
  if (rules.some(([pattern, value]) => value === 'deny' && matches(pattern, target, true))) return false
  return rules.some(([pattern, value]) => value === 'write' && matches(pattern, target, false))
}

/** The gate of renaming, roles, secrets and deletion (ensure_group_admin); `admin/**` does not reach it. */
export function isGroupAdmin(detail: GroupDetailResponse | null, userId: string): boolean {
  if (!detail) return false
  return hasGroupWrite(detail, `/${detail.realm_id}/g/${detail.group_id}/admin`, userId)
}
