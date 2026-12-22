// Whether an applet runs in a Desk window's frame or shows as a card, decided as the node's edge
// decides who may frame it: only a live, non-private applet, on its own host below the applet domain,
// when the host node names this portal's origin. Everything else shows the card.
import { computed, ref, watch, type Ref } from 'vue'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { getAppletSettings, type Applet, type AppletSettings } from '@/lib/api/applets'
import { addressOf } from '@/lib/applets/access'
import { isDesktop } from '@/lib/desktop'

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

/** How long a read of the host settings is used again; an admin's change shows after this. */
export const SETTINGS_FRESH_MS = 2 * 60_000

const asked = new Map<string, { at: number; found: Promise<AppletSettings> }>()

/** The host node's applet settings for the group, asked again per session, group and node once old. */
export function hostSettings(groupId: string, nodeId: string, now: () => number = Date.now): Promise<AppletSettings> {
  const epoch = sessionEpoch.value
  const key = `${epoch}|${groupId}|${nodeId}`
  const known = asked.get(key)
  if (known && now() - known.at < SETTINGS_FRESH_MS) return known.found
  const entry = { at: now(), found: nodeClientReady(nodeId, epoch).then((client) => getAppletSettings(groupId, client)) }
  // A failed read is asked again next time, never kept.
  entry.found.catch(() => {
    if (asked.get(key) === entry) asked.delete(key)
  })
  asked.set(key, entry)
  return entry.found
}

/** Whether the applet may run in a frame here, read from its host node; `read` says how far that is. */
export function useAppletShow(applet: Ref<Applet>, groupId: Ref<string>) {
  const settings = ref<AppletSettings | null>(null)
  const read = ref<'reading' | 'read' | 'failed'>('reading')
  let generation = 0
  watch([() => applet.value.host_node, groupId, sessionEpoch], async ([node, group]) => {
    const run = ++generation
    read.value = 'reading'
    settings.value = null
    try {
      const found = await hostSettings(group, node)
      if (run !== generation) return
      settings.value = found
      read.value = 'read'
    } catch {
      if (run === generation) read.value = 'failed'
    }
  }, { immediate: true })
  return { read, shown: computed(() => appletShow(applet.value, settings.value, window.location.origin, isDesktop())) }
}

/** Forgets every read of the host settings, so the Desk reads them again after a refresh. */
export function clearHostSettings() {
  asked.clear()
}
