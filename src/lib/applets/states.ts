// The state of an applet, its versions, drafts and custom domains as a person reads them: one word
// and the tone of its pill, the line under the name, and the chips of the list.
import type { Applet, AppletDraft, AppletLifecycle, AppletVersion, CustomDomain, DomainState, DraftState } from '@/lib/api/applets'
import type { StateTone } from '@/lib/stateBadge'
import { STATE_WORDS } from '@/lib/terms'

export interface StateWord {
  label: string
  tone: StateTone
}

const UNKNOWN: StateWord = { label: STATE_WORDS.unknown, tone: 'count' }

export const LIFECYCLE_WORDS: Record<AppletLifecycle, string> = {
  private: 'Private',
  waiting_for_approval: 'Waiting for approval',
  live: 'Live',
  paused: 'Paused',
  taken_down: 'Taken down',
}

const LIFECYCLE_TONES: Record<AppletLifecycle, StateTone> = {
  private: 'idle',
  waiting_for_approval: 'attention',
  live: 'done',
  paused: 'idle',
  taken_down: 'idle',
}

type Served = Pick<Applet, 'lifecycle' | 'serving'>

/** A published applet that its host does not serve now (feature off, or the node hosts none). */
export function notServed(applet: Served): boolean {
  return (applet.lifecycle === 'live' || applet.lifecycle === 'paused') && (applet.serving === 'gone' || applet.serving === 'feature_paused')
}

/** The pill says what is served now; an unknown lifecycle stays unknown. */
export function appletState(applet: Served): StateWord {
  if (notServed(applet)) return { label: 'Not served', tone: 'attention' }
  const label = LIFECYCLE_WORDS[applet.lifecycle]
  return label ? { label, tone: LIFECYCLE_TONES[applet.lifecycle] } : UNKNOWN
}

/** The short line under the name: why it is not served or paused, what waits, why a taken down one stays. */
export function appletNote(applet: Pick<Applet, 'lifecycle' | 'serving' | 'pending' | 'account_off'>): string | null {
  const lines: string[] = []
  if (applet.serving === 'feature_paused') lines.push('Applets are off for this group')
  else if (notServed(applet)) lines.push('This node hosts no applets')
  if (applet.account_off) lines.push('The account of this applet is switched off. A group admin can restart it')
  if (applet.pending && applet.lifecycle !== 'waiting_for_approval') lines.push(`Version ${applet.pending.version} waits for approval`)
  // The node keeps a taken down record and its host, so the address never goes to another applet.
  if (applet.lifecycle === 'taken_down') lines.push('Kept so its address is never reused')
  return lines.length ? lines.join('. ') : null
}

const VERSION_WORDS: Record<AppletVersion['state'], StateWord> = {
  private: { label: 'Private', tone: 'idle' },
  approved: { label: 'Approved', tone: 'idle' },
  taken_down: { label: 'Taken down', tone: 'idle' },
}

/** Live and Waiting for approval come from the record; a taken down applet has no live version. */
export function versionState(version: Pick<AppletVersion, 'version' | 'state'>, applet: Pick<Applet, 'live_version' | 'pending' | 'lifecycle'>): StateWord {
  if (version.version === applet.live_version && applet.lifecycle !== 'taken_down') return { label: 'Live', tone: 'done' }
  if (applet.pending?.version === version.version) return { label: 'Waiting for approval', tone: 'attention' }
  return VERSION_WORDS[version.state] ?? UNKNOWN
}

const DRAFT_WORDS: Record<DraftState, StateWord> = {
  building: { label: 'Building', tone: 'progress' },
  ready: { label: 'Ready', tone: 'done' },
  failed: { label: 'Failed', tone: 'failed' },
}

export function draftState(draft: Pick<AppletDraft, 'state'>): StateWord {
  return DRAFT_WORDS[draft.state] ?? UNKNOWN
}

/** A build that ended without a site; its reason is the node's text, shown under the pill. */
export function buildFailed(draft: Pick<AppletDraft, 'state'>): boolean {
  return draft.state === 'failed'
}

const DOMAIN_WORDS: Record<DomainState, StateWord> = {
  pending: { label: 'Waiting for check', tone: 'attention' },
  active: { label: 'Active', tone: 'done' },
  suspended: { label: 'Suspended', tone: 'attention' },
}

export function domainState(domain: Pick<CustomDomain, 'state'>): StateWord {
  return DOMAIN_WORDS[domain.state] ?? UNKNOWN
}

/** The chips of the list; it opens on `in_use`, which leaves out taken down applets. */
export type ListChip = 'in_use' | AppletLifecycle

export const LIST_CHIPS: ReadonlyArray<{ chip: ListChip; label: string }> = [
  { chip: 'in_use', label: 'In use' },
  ...(['live', 'waiting_for_approval', 'paused', 'private', 'taken_down'] as const).map((chip) => ({ chip, label: LIFECYCLE_WORDS[chip] })),
]

export const DEFAULT_CHIP: ListChip = 'in_use'

/** A live applet that its node does not serve counts as in use, never as live. */
export function inChip(applet: Served, chip: ListChip): boolean {
  if (chip === 'in_use') return applet.lifecycle !== 'taken_down'
  return applet.lifecycle === chip && !(chip === 'live' && notServed(applet))
}
