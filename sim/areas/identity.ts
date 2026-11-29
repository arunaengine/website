// The example identity provider: OIDC discovery, a page to choose an example person, code and PKCE.
import type { OidcDiscoveryDocument, OidcTokenResponse } from '../../src/lib/oidc'
import { escape, html } from '../control'
import { json } from '../router'
import type { SimState } from '../state'

const AUDIENCE = 'aruna-portal'

export async function handleIdentity(state: SimState, request: Request, rest: string): Promise<Response> {
  const url = new URL(request.url)
  const issuer = `${url.origin}/__sim/idp`
  if (rest === '/.well-known/openid-configuration') {
    const discovery: OidcDiscoveryDocument = {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      end_session_endpoint: `${issuer}/logout`,
    }
    return json(discovery)
  }
  if (rest === '/authorize') return choosePage(state, url)
  if (rest === '/choose') return chosen(state, url)
  if (rest === '/token' && request.method === 'POST') return token(state, issuer, await request.text())
  if (rest === '/logout') {
    const back = url.searchParams.get('post_logout_redirect_uri')
    return back ? Response.redirect(back, 302) : html('<p>You are signed out of the example identity provider.</p>')
  }
  return new Response('Not found', { status: 404 })
}

function choosePage(state: SimState, url: URL): Response {
  const keep = ['redirect_uri', 'state', 'code_challenge']
  const carried = keep.map((name) => `<input type="hidden" name="${name}" value="${escape(url.searchParams.get(name) ?? '')}">`).join('')
  const rows = state.world.people
    .filter((person) => person.example)
    .map((person) => `<li><button name="subject" value="${escape(person.subject)}"><strong>${escape(person.name)}</strong><span>${escape(person.role)}</span></button></li>`)
    .join('')
  return html(`<h1>Choose an example person</h1>
<p>The simulated node signs you in as the person you choose. No password is needed.</p>
<form method="get" action="choose">${carried}<ul>${rows}</ul></form>`)
}

function chosen(state: SimState, url: URL): Response {
  const redirect = url.searchParams.get('redirect_uri') ?? ''
  const subject = url.searchParams.get('subject') ?? ''
  if (!redirect || !state.world.people.some((person) => person.subject === subject)) return html('<p>That example person does not exist.</p>', 400)
  const code = state.secret(32, 'code')
  state.codes.set(code, { subject, challenge: url.searchParams.get('code_challenge') ?? '', redirect })
  const target = new URL(redirect)
  target.searchParams.set('code', code)
  target.searchParams.set('state', url.searchParams.get('state') ?? '')
  return Response.redirect(target.toString(), 302)
}

async function token(state: SimState, issuer: string, body: string): Promise<Response> {
  const form = new URLSearchParams(body)
  const code = state.codes.get(form.get('code') ?? '')
  if (!code) return json({ error: 'invalid_grant', error_description: 'The code is unknown or used.' }, 400)
  state.codes.delete(form.get('code')!)
  if (code.challenge && (await challengeOf(form.get('code_verifier') ?? '')) !== code.challenge) {
    return json({ error: 'invalid_grant', error_description: 'The code verifier does not match.' }, 400)
  }
  const person = state.world.people.find((entry) => entry.subject === code.subject)!
  const idToken = state.issueOidcToken(person, issuer, AUDIENCE)
  const answer: OidcTokenResponse = { access_token: idToken, id_token: idToken, token_type: 'Bearer', expires_in: 300 }
  return json(answer)
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
