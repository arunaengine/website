// The portal's side of an applet sign-in (signin.rs, the gateway's signin.rs and session.rs): what the
// applet's host asked for, where the browser goes back to, and the refusals in plain words. The
// browser only ever goes back to the applet's own host as its node names it.
import type { AppletRefusal, SigninInfo } from '@/lib/api/applets'

/** What the applet's host put in the page's address; every value is untrusted. */
export interface SigninAsk {
  applet: string
  host: string
  node: string | null
  back: string | null
  state: string
  preview: boolean
}

type Query = Record<string, unknown>
const text = (query: Query, key: string) => {
  const value = Array.isArray(query[key]) ? (query[key] as unknown[])[0] : query[key]
  return typeof value === 'string' ? value : ''
}

/** The request of the page's address, or null when the applet, its host or the state is missing. */
export function readAsk(query: Query): SigninAsk | null {
  const ask = {
    applet: text(query, 'applet').trim(),
    host: text(query, 'host').trim(),
    node: text(query, 'node').trim() || null,
    back: text(query, 'return') || null,
    state: text(query, 'state'),
    preview: text(query, 'preview') === '1',
  }
  return ask.applet && ask.host && ask.state ? ask : null
}

const RESERVED = /^\/(_aruna|_edge)(\/|$|[?#])/

/**
 * The path on the applet's host to go back to: a path on that host, or an address of exactly that
 * host, as the gateway accepts it. Anything else is refused with null.
 */
export function returnPath(raw: string | null, host: string): string | null {
  if (raw === null || raw === '') return '/'
  let path = raw
  if (!raw.startsWith('/')) {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      return null
    }
    if (url.protocol !== 'https:' || url.host !== host || url.username || url.password) return null
    path = `${url.pathname}${url.search}${url.hash}`
  }
  const fits = path.startsWith('/') && !path.startsWith('//') && path.length <= 2048 && /^[\x21-\x7e]+$/.test(path) && !path.includes('\\')
  return fits && !RESERVED.test(path) ? path : null
}

/** The applet's own callback with the one-use code; the host is the node's, never the address's. */
export function callbackAddress(info: Pick<SigninInfo, 'host'>, code: string, state: string, path: string): string {
  const query = new URLSearchParams({ code, state, return: path })
  return `https://${info.host}/_aruna/auth/callback?${query.toString()}`
}

/** What the applet's page learns about the visitor (runtime.rs session): the account ID, a folder name. */
export function visitorFacts(info: Pick<SigninInfo, 'grants'>): string[] {
  const facts = ['Your account ID']
  if (info.grants.submissions) facts.push('A folder of its own for your files, named apart from your account ID')
  return facts
}

export interface Refused {
  title: string
  text: string
  /** Asking again may help: the node did not answer, or answered in a way that may pass. */
  retry: boolean
}

export const NO_ANSWER: Refused = {
  title: 'The node did not answer',
  text: 'Whether you may open this applet is not known. Try again in a moment.',
  retry: true,
}

/** Why the node will not sign this person in to the applet; null is no answer at all. */
export function refusedWords(refusal: AppletRefusal | null): Refused {
  switch (refusal?.kind) {
    case 'not_found':
      return { title: 'You may not open this applet', text: 'It is only for members of its group, or only for its creator and approvers, or it does not exist.', retry: false }
    case 'gone':
      return { title: 'This applet is not open', text: 'It was taken down, or it is not live yet.', retry: false }
    case 'paused':
      return { title: 'This applet is paused', text: 'Its owners paused it. Try again later.', retry: false }
    case 'feature_off':
      return { title: 'Applets are off', text: 'Applets are turned off for the group that owns this applet, or on its node.', retry: false }
    case 'unavailable':
      return { title: 'This node hosts no applets', text: 'Open the applet from its own address again later.', retry: false }
    case 'invalid':
      return { title: 'This address does not belong to the applet', text: 'Open the applet at its own Aruna address to sign in. Custom domains never sign in.', retry: false }
    case 'elsewhere':
      return { title: 'Another node hosts this applet', text: 'Open the applet from its own address again.', retry: false }
    case 'forbidden':
      return { title: 'You may not preview this applet', text: 'Only its creator and the people who approve it preview it.', retry: false }
    case 'limited':
      return { title: 'The node is busy', text: 'Try again in a moment.', retry: true }
    default:
      return refusal ? { title: 'Sign-in did not work', text: 'The node refused it. Try again later.', retry: true } : NO_ANSWER
  }
}
