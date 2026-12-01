// A change of who may open an applet, or a new site that may frame it, goes live only with an
// approval. Such a change asks again for the request that waits, else for the version that serves,
// with everything else as it is; a new request replaces the one that waits (record.rs).
import type { Applet, ApprovalRequest } from '@/lib/api/applets'

export interface AskChange {
  access?: Applet['access']
  origins?: string[]
}

/** The request that carries the change, or null when no version can be asked for. */
export function askRequest(applet: Pick<Applet, 'pending' | 'live_version' | 'versions' | 'access' | 'grants' | 'embedding'>, change: AskChange): ApprovalRequest | null {
  const pending = applet.pending
  if (pending) return { version: pending.version, access: change.access ?? pending.access, grants: pending.grants, origins: change.origins ?? pending.origins }
  const open = applet.versions.filter((entry) => entry.state !== 'taken_down')
  const version = applet.live_version ?? open[open.length - 1]?.version
  if (version === undefined) return null
  return { version, access: change.access ?? applet.access, grants: applet.grants, origins: change.origins ?? applet.embedding.origins }
}

/** The sites that wait for approval: asked for, not approved yet. */
export function waitingSites(applet: Pick<Applet, 'pending' | 'embedding'>): string[] {
  return (applet.pending?.origins ?? []).filter((origin) => !applet.embedding.origins.includes(origin))
}

/**
 * A site as the node stores it (hosts.rs embedding_origin): `https://`, the host in lower case
 * and a port other than the default 443, so one site never shows twice.
 */
export function siteOrigin(text: string): string | null {
  const value = text.trim().replace(/\/+$/, '')
  const match = /^https:\/\/([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)(:(\d{1,5}))?$/i.exec(value)
  if (!match) return null
  const port = match[6] === undefined ? null : Number(match[6])
  if (port !== null && (port < 1 || port > 65535)) return null
  return `https://${match[1]!.toLowerCase()}${port === null || port === 443 ? '' : `:${port}`}`
}
