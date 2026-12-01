import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Grants from '@/lib/applets/grants'
import * as Signin from '@/lib/applets/signin'
import { NO_GRANTS } from '@/lib/applets/testing'
import type { SigninInfo } from '@/lib/api/applets'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const Consent = compileClientComponent(new URL('./VisitorConsent.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@/components/ui/Avatar.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/lib/applets/access': Access,
  '@/lib/applets/grants': Grants,
  '@/lib/applets/signin': Signin,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const USER = { id: 'u-1', name: 'Ada', email: 'ada@example.org', affiliation: '', avatarColor: '', initials: 'A' }
const INFO: SigninInfo = {
  name: 'Reef upload',
  slug: 'reef-upload',
  host: 'reef-upload.apps.example.org',
  host_node: 'n1',
  group_id: 'g1',
  group_name: 'Reef lab',
  access: 'group_members',
  published_by: null,
  grants: NO_GRANTS,
  session_ttl_s: 3600,
}

async function render(props: Partial<{ info: SigninInfo; preview: boolean; busy: boolean; error: string | null; onAllow: () => void }> = {}) {
  return mountApp(Consent, { props: { info: INFO, user: USER, preview: false, busy: false, error: null, ...props } })
}

describe('applet sign-in consent', () => {
  it('names the applet, its address, group and access from the node answer', async () => {
    const { root } = await render()

    expect(content(root)).toContain('Sign in to Reef upload as Ada?')
    expect(content(element(root, (node) => node.props['data-applet-address'] !== undefined))).toContain('reef-upload.apps.example.org')
    expect(content(element(root, (node) => node.props['data-applet-group'] !== undefined))).toBe('Reef lab')
    expect(content(element(root, (node) => node.props['data-applet-who'] !== undefined))).toBe('Members of the group')
    expect(content(root)).toContain('Not live yet')
    expect(content(root)).toContain('It reads, starts and takes in nothing.')
  })

  it('says a visitor folder and the grants the applet uses on its own', async () => {
    const grants = { ...NO_GRANTS, read: ['/r/g/g1/data/n1/raw/**'], submissions: { bucket: 'inbox', prefix: 'reads/' } }
    const { root } = await render({ info: { ...INFO, grants } })
    const gets = content(element(root, (node) => node.props['data-applet-gets'] !== undefined))

    expect(gets).toContain('Your account ID')
    expect(gets).toContain('A folder of its own for your files')
    expect(content(root)).toContain('raw/**')
    expect(content(root)).toContain('inbox/reads/, one folder per visitor')
  })

  it('calls a preview a preview and shows the error of the last try', async () => {
    const { root } = await render({ preview: true, error: 'The code expired.' })

    expect(content(root)).toContain('Preview Reef upload as Ada?')
    expect(content(root)).toContain('It shows the newest private version.')
    expect(content(element(root, (node) => node.props['data-applet-code-error'] !== undefined))).toBe('The code expired.')
  })

  it('asks to continue only once and not while busy', async () => {
    const allowed: number[] = []
    const { root } = await render({ onAllow: () => allowed.push(1) })
    await click(element(root, (node) => node.props['data-applet-continue'] !== undefined))
    expect(allowed).toEqual([1])

    const busy = await render({ busy: true })
    expect(element(busy.root, (node) => node.props['data-applet-continue'] !== undefined).props.disabled).toBe(true)
  })
})
