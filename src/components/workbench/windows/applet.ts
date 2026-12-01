// Whether an applet runs in a Desk window's frame or shows as a card, decided as the node's edge
// decides who may frame it: only a live, non-private applet, on its own host below the applet domain,
// when the host node names this portal's origin. Everything else shows the card.
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { getAppletSettings, type Applet, type AppletSettings } from '@/lib/api/applets'
import { addressOf } from '@/lib/applets/access'

/** The sandbox of the frame. Each permission is explained where the frame is drawn (AppletView.vue). */
export const APPLET_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'

export type CardReason = 'paused' | 'private' | 'waiting' | 'taken_down' | 'off' | 'unhosted' | 'desktop' | 'origin' | 'unknown'

export type AppletShow =
  | { kind: 'frame'; address: string }
  | { kind: 'card'; reason: CardReason; open: string | null }

const below = (host: string, domain: string) => host.toLowerCase().endsWith(`.${domain.toLowerCase()}`)

/** Whether `address` loads in `origin`; an address that cannot be read counts as the same. */
function sameOrigin(address: string, origin: string): boolean {
  try {
    return new URL(address).origin === new URL(origin).origin
  } catch {
    return true
  }
}

/**
 * `settings` are the host node's applet settings for the group; null while they cannot be read.
 * `open` is the applet's own address where a new tab can use it.
 */
export function appletShow(applet: Applet, settings: AppletSettings | null, origin: string, desktop: boolean): AppletShow {
  const card = (reason: CardReason, open: string | null = null): AppletShow => ({ kind: 'card', reason, open })
  if (applet.lifecycle === 'taken_down') return card('taken_down')
  if (applet.lifecycle === 'private' || applet.access === 'private') return card('private')
  if (applet.lifecycle === 'waiting_for_approval') return card('waiting')
  if (applet.lifecycle === 'paused' || applet.serving === 'paused') return card('paused')
  if (applet.serving === 'feature_paused' || settings?.feature_on === false) return card('off')
  if (applet.lifecycle !== 'live' || applet.serving !== 'live') return card(applet.serving === 'gone' ? 'unhosted' : 'private')
  const open = addressOf(applet.host)
  if (desktop) return card('desktop', open)
  if (!settings) return card('unknown', open)
  const hosting = settings.hosting
  if (!hosting) return card('unhosted')
  // The frame only ever loads the applet's own host; a custom domain admits no portal frame.
  if (!below(applet.host, hosting.applet_domain) || !hosting.portal_origin || hosting.portal_origin !== origin) return card('origin', open)
  // The sandbox allows scripts with the frame's own origin, which must never be the portal's.
  if (sameOrigin(open, origin)) return card('origin', open)
  return { kind: 'frame', address: open }
}

/** Offered in Add to Desk: live, not private and served now. */
export const offered = (applet: Applet) => applet.lifecycle === 'live' && applet.access !== 'private' && applet.serving === 'live'

const asked = new Map<string, Promise<AppletSettings>>()

/** The host node's applet settings for the group, asked once per session, group and node. */
export function hostSettings(groupId: string, nodeId: string): Promise<AppletSettings> {
  const epoch = sessionEpoch.value
  const key = `${epoch}|${groupId}|${nodeId}`
  let found = asked.get(key)
  if (!found) {
    found = nodeClientReady(nodeId, epoch).then((client) => getAppletSettings(groupId, client))
    // A failed read is asked again next time, never kept.
    found.catch(() => asked.delete(key))
    asked.set(key, found)
  }
  return found
}
