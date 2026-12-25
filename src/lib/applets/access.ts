// Who may open an applet and use its forms, where it is served, which other sites may frame it and
// what guests may do, in plain words. The node knows three access kinds (record.rs) and guests.
import type { Applet, AppletAccess, CustomDomain, GuestPolicy } from '@/lib/api/applets'
import { formatBytes, formatDate, formatNumber } from '@/lib/utils'
import { runWords, uses } from './grants'

const NB = ' '

export interface AccessWords {
  /** The choice in a menu. */
  label: string
  /** Who opens its pages. */
  visitors: string
  /** Who may send its forms and files. */
  submissions: string
}

export const ACCESS_WORDS: Record<AppletAccess, AccessWords> = {
  private: {
    label: 'Only its creator and approvers',
    visitors: 'Only its creator and the people who approve it open it.',
    submissions: 'Only they can try its forms.',
  },
  group_members: {
    label: 'Members of the group',
    visitors: 'Members of the group open it after they sign in.',
    submissions: 'Members of the group send its forms and files.',
  },
  public: {
    label: 'Anyone with the address',
    visitors: 'Anyone with the address opens it, without signing in.',
    submissions: 'Sending its forms and files needs a sign-in to the realm, unless guests are allowed.',
  },
}

export const ACCESS_ORDER: readonly AppletAccess[] = ['private', 'group_members', 'public']

/** Whether visitors from outside the group reach its forms, which a linked automation must allow. */
export function outsideInput(applet: Pick<Applet, 'access' | 'guests'>): boolean {
  return applet.access === 'public' || applet.guests !== null
}

/** Where the applet is served: its own address, then its active custom domains. */
export function servedAt(applet: Pick<Applet, 'host' | 'domains'>): string[] {
  return [applet.host, ...applet.domains.filter((domain) => domain.state === 'active').map((domain) => domain.host)]
}

/** The address a person opens, as a link. */
export const addressOf = (host: string) => `https://${host}/`

/** What a custom domain still needs, in the order a person does it. */
export function domainSteps(domain: Pick<CustomDomain, 'host' | 'txt_value' | 'state'>, appletHost: string): string[] {
  if (domain.state === 'active') return []
  return [
    `Add a TXT record named _aruna-verify.${domain.host} with the value ${domain.txt_value}.`,
    `Point ${domain.host} at ${appletHost} with a CNAME record.`,
    'Then check it here. It serves once a check passes.',
  ]
}

export const DOMAIN_NOTES: Record<CustomDomain['state'], string> = {
  pending: 'It serves once a check passes.',
  active: 'It serves now. The node checks it again by itself.',
  suspended: 'Two checks in a row failed, so it does not serve. Fix the records and check it again.',
}

/** Embedding in a sentence: off, or the approved sites that may frame it. */
export function embeddingText(applet: Pick<Applet, 'embedding'>): string {
  const { enabled, origins } = applet.embedding
  if (!enabled) return 'Other sites may not show it in a frame.'
  if (!origins.length) return 'Embedding is on, but no other site is approved yet.'
  return `These sites may show it in a frame: ${origins.join(', ')}.`
}

/** Guest submissions as labeled sentences; null means guests are off. `deletedFrom` is when the node starts to delete their files. */
export function guestWords(guests: GuestPolicy | null, deletedFrom?: string | null): Array<[string, string]> {
  if (!guests) return [['Guests', 'Off. Visitors sign in to send forms and files']]
  const often = `Up to ${uses(guests.hourly)} an hour and ${formatNumber(guests.daily)} a day`
  const days = `${formatNumber(guests.expiry_days)}${NB}${guests.expiry_days === 1 ? 'day' : 'days'}`
  const from = deletedFrom ? formatDate(deletedFrom) : ''
  // With 0 days the node goes on with the number before, which it does not name.
  const after = guests.expiry_days ? ` ${days} after the upload` : ''
  const kept = from ? `, deleted${after}, not before ${from}` : guests.expiry_days ? `, kept ${days}` : ''
  return [
    ['Each guest', often],
    ['Files', `Up to ${formatBytes(guests.file_bytes)} each${kept}`],
    ['Each run', capital(runWords(guests.cpu_cores, guests.ram_bytes, guests.walltime_ms))],
    ['In frames on other sites', guests.in_frames ? 'Guests may submit' : 'Guests may not submit'],
  ]
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
