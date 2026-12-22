// A stand-in for the applet gateway at an applet's own host (frontends/gateway: signin.rs, session.rs,
// visit.rs), served at /__sim/hosts/{host}/. A walk answers the applet's address with it, so a
// visitor's sign-in runs end to end without a request leaving the machine.
import { escape, html } from '../control'
import type { SimState } from '../state'
import { appletArea, servingOf } from './store'
import type { Context } from '../context'

/** How long a sign-in code lives on the node (signin.rs CODE_LIFETIME). */
export const CODE_MS = 30_000

interface Pending {
  appletId: string
  host: string
  personId: string
  preview: boolean
  expiresMs: number
}

const codes = new WeakMap<SimState, Map<string, Pending>>()
const states = new WeakMap<SimState, Map<string, string>>()
const table = <T>(map: WeakMap<SimState, Map<string, T>>, state: SimState) => map.get(state) ?? map.set(state, new Map()).get(state)!

/** Keeps a minted code until the host redeems it once. */
export function rememberCode(state: SimState, code: string, pending: Omit<Pending, 'expiresMs'>) {
  table(codes, state).set(code, { ...pending, expiresMs: state.now() + CODE_MS })
}

/** The code once, while it lives and only for the host it was minted for (redeem_code). */
export function redeemCode(state: SimState, code: string, host: string): Pending | null {
  const pending = table(codes, state).get(code)
  table(codes, state).delete(code)
  return pending && pending.host === host && pending.expiresMs > state.now() ? pending : null
}

/** A path on this host, else the root; never the gateway's own routes (session.rs return_path). */
export function returnPath(raw: string | null): string {
  const fits = raw !== null && raw.startsWith('/') && !raw.startsWith('//') && raw.length <= 2048 && /^[\x21-\x7e]+$/.test(raw) && !raw.includes('\\')
  return fits && !/^\/(_aruna|_edge)(\/|$|[?#])/.test(raw) ? raw : '/'
}

const page = (title: string, text: string, status = 200) => html(`<h1 data-host-title>${escape(title)}</h1><p data-host-text>${escape(text)}</p>`, status)

export function standInHost(state: SimState, url: URL): Response {
  const found = /^\/__sim\/hosts\/([a-z0-9.-]+)(\/.*)?$/.exec(url.pathname)
  if (!found) return page('Not found', 'No applet serves this address.', 404)
  const host = found[1]!
  const rest = found[2] ?? '/'
  const applet = appletArea(state).applets.find((entry) => entry.host === host)
  if (!applet) {
    const custom = appletArea(state).applets.some((entry) => entry.domains.some((domain) => domain.host === host))
    return custom ? page('Sign-in is not available here', 'Open this applet at its own Aruna address to sign in.', 404) : page('Not found', 'No applet serves this address.', 404)
  }
  if (rest === '/_aruna/auth/start') {
    const signin = new URL('/applets/signin', url.origin)
    const back = returnPath(url.searchParams.get('return'))
    const id = state.secret(24, 'host-state')
    table(states, state).set(id, host)
    for (const [key, value] of [['applet', applet.id], ['host', host], ['node', applet.hostNode], ['return', back], ['state', id], ['preview', url.searchParams.get('preview') === '1' ? '1' : '0']] as const) signin.searchParams.set(key, value)
    return new Response(null, { status: 302, headers: { Location: signin.toString() } })
  }
  if (rest === '/_aruna/auth/callback') {
    const id = url.searchParams.get('state') ?? ''
    const known = table(states, state).get(id) === host
    table(states, state).delete(id)
    const pending = known ? redeemCode(state, url.searchParams.get('code') ?? '', host) : null
    if (!pending || pending.appletId !== applet.id) return page('Sign-in expired', 'Start the sign-in again from the applet.', 400)
    const person = state.world.people.find((entry) => entry.id === pending.personId)
    const node = state.world.nodes.find((entry) => entry.id === applet.hostNode) ?? state.world.nodes[0]!
    const serving = servingOf({ state, node, origin: url.origin } as Context, applet)
    const newest = Math.max(0, ...applet.versions.filter((entry) => entry.state === 'private').map((entry) => entry.version))
    // A preview of files the node holds goes on to that version's own page.
    if (pending.preview && serving === 'preview' && applet.versions.some((entry) => entry.version === newest && entry.contents)) {
      return new Response(null, { status: 302, headers: { Location: `/__sim/applets/${applet.id}/versions/${newest}/` } })
    }
    const shown = pending.preview && serving === 'preview' ? `Preview of version ${newest}` : applet.live !== null ? `Version ${applet.live}` : 'No version'
    const body = `<h1 data-host-title>${escape(applet.name)}</h1><p data-host-signed>Signed in as ${escape(person?.name ?? 'someone')}</p>`
      + `<p data-host-shown>${escape(shown)}</p><p data-host-return>${escape(returnPath(url.searchParams.get('return')))}</p>`
    return html(body)
  }
  return page(applet.name, 'The applet at its own address on the simulated node.')
}
