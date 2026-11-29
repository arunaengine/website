// What a preview at an applet's own address shows (record.rs Applet::serving, the gateway's visit.rs):
// before the applet is live, its newest private version, to its creator and approvers. Its sign-in
// start carries no pick of a version or draft, so a new tab only ever shows that version.
import type { Applet } from '@/lib/api/applets'

type Served = Pick<Applet, 'serving' | 'versions'>

/** The version a preview shows now; null when it shows none of the private versions. */
export function previewedVersion(applet: Served): number | null {
  if (applet.serving !== 'preview') return null
  const versions = applet.versions.filter((entry) => entry.state === 'private').map((entry) => entry.version)
  return versions.length ? Math.max(...versions) : null
}

/** The sign-in start of a preview on the applet's own host, never on a custom domain. */
export function previewAddress(applet: Pick<Applet, 'host'>): string {
  return `https://${applet.host}/_aruna/auth/start?preview=1&return=%2F`
}

/** Why a private version has no preview, in one line; null when it has one or the reason is plain. */
export function noPreviewWhy(applet: Served & Pick<Applet, 'lifecycle'>, version: number): string | null {
  const shown = previewedVersion(applet)
  if (shown === version) return null
  if (applet.lifecycle === 'live') return 'While the applet is live, a preview shows no private version.'
  if (shown !== null) return `A preview shows only the newest private version, version ${shown}.`
  return null
}

export const DRAFT_NO_PREVIEW = 'A draft has no preview. Keep it as a private version: before the applet is live, the newest one has a preview.'
