// Mirrors the backend permission gates for a group. Public roles apply to every
// principal, so they count too.
import type { ApiRole, GroupDetailResponse, GroupMember } from '@/lib/api'
import { literalPath, permissionRegex } from '@/lib/permissionGlob'

function grantsWrite(role: ApiRole, target: string): boolean {
  return Object.entries(role.permissions).some(([rule, value]) => {
    if (value.toLowerCase() !== 'write') return false
    const key = literalPath(rule)
    if (key === target) return true
    if (!key.endsWith('/**')) return false
    const base = key.slice(0, -3)
    return target === base || target.startsWith(`${base}/`)
  })
}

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
  return detail.roles.some((role) => (role.public || role.assigned_users?.includes(userId)) && grantsWrite(role, target))
}

/** WRITE on `target` through the caller's own roles, as /access/users/me lists them. */
export function ownRolesWrite(roles: readonly ApiRole[], target: string): boolean {
  return roles.some((role) => grantsWrite(role, target))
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

/** The gate group storage, routing and request policies share (ensure_group_admin). */
export function isGroupAdmin(detail: GroupDetailResponse | null, userId: string): boolean {
  if (!detail) return false
  return hasGroupWrite(detail, `/${detail.realm_id}/g/${detail.group_id}/admin/**`, userId)
}
