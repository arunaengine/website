// Mirrors the backend permission gates for a group. Public roles apply to every
// principal, so they count too.
import type { ApiRole, GroupDetailResponse } from '@/lib/api'

function grantsWrite(role: ApiRole, target: string): boolean {
  return Object.entries(role.permissions).some(([key, value]) => {
    if (value.toLowerCase() !== 'write') return false
    if (key === target) return true
    if (!key.endsWith('/**')) return false
    const base = key.slice(0, -3)
    return target === base || target.startsWith(`${base}/`)
  })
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

// A path separator stays itself, so a recursive segment can take the one before it.
const escapeRegex = (char: string) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A permission pattern as the node compiles it (globset, `literal_separator`, backslash
 * escapes): `*` and `?` stay within one segment, a whole `**` segment spans segments, and
 * `a/**` matches below `a` only. Classes and alternates return null, so callers decide safely.
 */
export function permissionRegex(pattern: string): RegExp | null {
  let regex = ''
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '\\') {
      index++
      if (index >= pattern.length) return null
      regex += escapeRegex(pattern[index])
    } else if ('[]{}'.includes(char)) {
      return null
    } else if (char === '?') {
      regex += '[^/]'
    } else if (char === '*' && pattern[index + 1] === '*') {
      const start = index === 0 || pattern[index - 1] === '/'
      const end = index + 2 === pattern.length || pattern[index + 2] === '/'
      if (!start || !end) regex += '[^/]*[^/]*'
      else if (index === 0 && index + 2 === pattern.length) regex += '.*'
      else if (index === 0) regex += '(?:/?|.*/)'
      else if (index + 2 === pattern.length) regex = `${regex.slice(0, -1)}/.*`
      else regex = `${regex.slice(0, -1)}(?:/|/.*/)`
      // A recursive prefix or middle also takes the separator after it.
      index += start && end && index + 2 < pattern.length ? 2 : 1
    } else if (char === '*') {
      regex += '[^/]*'
    } else {
      regex += escapeRegex(char)
    }
  }
  return new RegExp(`^${regex}$`)
}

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
