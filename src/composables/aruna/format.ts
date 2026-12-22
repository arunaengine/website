/** People wear slate, in three depths; white initials read on each of them. */
export function personColor(id: string): string {
  const shades = ['#3D5291', '#54699F', '#2F3F73']
  return shades[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % shades.length]
}

export function colorFor(value: string): string {
  // The brand's blues; white initials read on each of them, and green stays a state.
  const colors = ['#335DC6', '#0C6EA6', '#3D5291', '#0F6F86', '#363EC9', '#3B65A1', '#08216C']
  let hash = 0
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return colors[hash % colors.length]
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || '?'
}

export function shortId(id: string): string {
  return id.length > 12 ? id.slice(0, 8) : id
}

export function truncateLabel(value: string, max = 24): string {
  return value.length > max ? `${value.slice(0, max).trimEnd()}…` : value
}

export function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export function roleSummary(roles: Array<{ name: string }>): string {
  return roles.length ? `Roles: ${roles.map((role) => role.name).join(', ')}` : ''
}
