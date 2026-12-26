import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Snippets from '@/lib/assistant/mcpSnippets'
import * as Utils from '@/lib/utils'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const NoticeStub = defineComponent({ inheritAttrs: false, props: { tone: String }, setup: (props, { attrs, slots }) => () => h('aside', { ...attrs, 'data-tone': props.tone }, slots.default?.()) })

const sessionEpoch = ref(1)
const authToken = ref('portal-token')
const sessionsError = ref<string | null>(null)
const reloadSessions = vi.fn(async () => undefined)
const createSession = vi.fn()

const Connect = compileClientComponent(new URL('./McpConnect.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/settings/SectionRow.vue': moduleDefault(defineComponent({ props: { title: String, note: String }, setup: (props, { slots }) => () => h('section', [props.title, props.note, slots.actions?.(), slots.default?.()]) })),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ realmInfo: ref({ interfaces: { mcp: { url: 'https://node.example.org/mcp' } } }), currentUser: ref({ user_id: 'u1' }) }) },
  '@/composables/useUserSessions': { useUserSessions: () => ({ load: reloadSessions, error: sessionsError }) },
  '@/lib/api': { createSession },
  '@/composables/aruna/state': { apiBaseUrl: ref('https://node.example.org/api/v1'), authToken, sessionEpoch },
  '@/composables/aruna/renewal': await import('@/composables/aruna/renewal'),
  '@/lib/assistant/mcpSnippets': Snippets,
  '@/lib/utils': Utils,
})

const SESSION = { token: 'mcp-token-1', expires_at: '2026-12-31T00:00:00Z' }
const tones = (root: HostNode) => nodes(root).filter((node) => node.tag === 'aside').map((node) => node.props['data-tone'])

beforeEach(() => {
  sessionEpoch.value = 1
  sessionsError.value = null
  reloadSessions.mockReset().mockResolvedValue(undefined)
  createSession.mockReset().mockResolvedValue(SESSION)
})

describe('connecting an MCP client', () => {
  it('offers no session to a visitor of another realm, whose session can create none', async () => {
    authToken.value = `x.${btoa(JSON.stringify({ sub: 'u1@home', iat: 1, exp: 2, session_kind: 'federated' }))}.x`
    const { root, app } = await mountApp(Connect)
    expect(content(root)).toContain('Needs a sign-in at this realm')
    expect(nodes(root).filter((node) => node.tag === 'button')).toHaveLength(0)
    authToken.value = 'portal-token'
    app.unmount()
  })

  it('keeps a new token shown with a warning when the session list cannot be read again', async () => {
    reloadSessions.mockImplementation(async () => {
      sessionsError.value = 'The node did not answer.'
    })
    const { root, app } = await mountApp(Connect)
    await click(button(root, 'Create session'))

    expect(content(root)).toContain('mcp-token-1')
    expect(content(root)).toContain('The session list could not be read again: The node did not answer.')
    expect(tones(root)).not.toContain('error')
    app.unmount()
  })

  it('drops the token and its snippet when the sign-in changes', async () => {
    const { root, app } = await mountApp(Connect)
    await click(button(root, 'Create session'))
    expect(content(root)).toContain('mcp-token-1')

    sessionEpoch.value++
    await flush()
    expect(content(root)).not.toContain('mcp-token-1')
    expect(nodes(root).some((node) => node.tag === 'pre')).toBe(false)
    app.unmount()
  })

  it('never shows a token that arrives after the sign-in changed', async () => {
    let answer: (value: typeof SESSION) => void = () => {}
    createSession.mockReturnValue(new Promise((done) => (answer = done)))
    const { root, app } = await mountApp(Connect)
    const sent = click(button(root, 'Create session'))
    sessionEpoch.value++
    answer(SESSION)
    await sent
    await flush()
    expect(content(root)).not.toContain('mcp-token-1')
    expect(reloadSessions).not.toHaveBeenCalled()
    app.unmount()
  })
})
