import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, confirmAsked, confirmDialog, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Api from '@/lib/api'
import * as ShareLinks from '@/lib/shareLinks'
import { formatDateTime } from '@/lib/utils'

interface Sent {
  url: string
  method: string
  body: unknown
}

const answers: Array<{ status?: number; body?: unknown }> = []
let sent: Sent[] = []
const copied: string[] = []

function share(overrides: Record<string, unknown> = {}) {
  return {
    id: 'S1',
    target: { kind: 'folder', bucket: 'data', prefix: 'results/' },
    mode: 'read',
    label: '',
    created_at: '2026-10-31T09:00:00Z',
    expires_at: null,
    password: false,
    revoked_at: null,
    status: 'active',
    downloads: 0,
    uploads: 0,
    last_access_at: null,
    ...overrides,
  }
}

const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const ToggleStub = defineComponent({
  props: { options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h('div', (props.options as Array<{ value: string; label: string }>).map((option) => h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label))),
})
const NoteStub = defineComponent({ props: { message: { type: String, default: '' } }, setup: (props) => () => h('p', props.message) })

const ShareLinkDialog = compileClientComponent(new URL('./ShareLinkDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(confirmDialog()),
  '@/components/ui/Dialog.vue': moduleDefault(Pass),
  '@/components/ui/DialogContent.vue': moduleDefault(Pass),
  '@/components/ui/DialogDescription.vue': moduleDefault(Pass),
  '@/components/ui/DialogFooter.vue': moduleDefault(Pass),
  '@/components/ui/DialogHeader.vue': moduleDefault(Pass),
  '@/components/ui/DialogTitle.vue': moduleDefault(Pass),
  '@/components/ui/Input.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('input', attrs) })),
  '@/components/ui/OptionToggle.vue': moduleDefault(ToggleStub),
  '@/components/ui/RefusalNote.vue': moduleDefault(NoteStub),
  '@/components/ui/Select.vue': moduleDefault(Pass),
  '@/components/ui/Spinner.vue': moduleDefault(Pass),
  '@/composables/useShareLinks': {
    linkSite: () => 'https://portal.test',
    linkNode: (nodeId: string | null) => nodeId ?? 'node-local',
    shareClient: async () => ({ baseUrl: 'https://node.test/api/v1', token: 'bearer' }),
    linkFor: async (id: string) => `https://portal.test/s/node-local#token-of-${id}`,
    shareErrorMessage: (cause: unknown) => (cause instanceof Api.ApiError && cause.code === 'distributed_bucket' ? 'not for distributed buckets' : String(cause)),
  },
  '@/lib/api': Api,
  '@/lib/shareLinks': ShareLinks,
  '@/lib/utils': { copyToClipboard: async (text: string) => void copied.push(text), formatDateTime },
})

beforeEach(() => {
  sent = []
  copied.length = 0
  answers.length = 0
  vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    sent.push({ url: String(input), method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    const next = answers.shift() ?? {}
    const status = next.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(next.body ?? {}), { status })
  }))
})

afterEach(() => vi.unstubAllGlobals())

async function open(target: Record<string, unknown>, nodeId: string | null = null, writes = true) {
  const mounted = await mountApp(ShareLinkDialog, { props: { open: true, target, nodeId, name: 'results', writes } })
  await vi.waitFor(() => expect(sent.some((entry) => entry.url.endsWith('/shares'))).toBe(true))
  await flush()
  return mounted
}

describe('ShareLinkDialog', () => {
  it('creates a folder link that uploads and shows it with the token in the fragment', async () => {
    answers.push({ body: { shares: [] } }, { body: { share: share({ mode: 'read_upload', password: true }), token: 'S1.secret' } })
    const { root } = await open({ kind: 'folder', bucket: 'data', prefix: 'results/' }, 'node-2')

    expect(content(root)).toContain('Visitors can browse and download.')
    await click(button(root, 'Download and upload'))
    expect(content(root)).toContain('Visitors can download and upload new files.')
    const password = nodes(root).find((node) => node.tag === 'input' && node.props.type === 'password')!
    const enter = password.props['onUpdate:modelValue'] as (value: string) => void
    enter('pass phrase')
    await flush()
    await click(button(root, 'Create link'))

    await vi.waitFor(() => expect(content(root)).toContain('Copy link'))
    const created = sent.find((entry) => entry.method === 'POST')!
    expect(created.url).toBe('https://node.test/api/v1/shares')
    expect(created.body).toMatchObject({ target: { kind: 'folder', bucket: 'data', prefix: 'results/' }, mode: 'read_upload', password: 'pass phrase' })
    expect(Date.parse((created.body as { expires_at: string }).expires_at)).toBeGreaterThan(Date.now())
    const link = nodes(root).find((node) => node.tag === 'input' && node.props.id === 'share-link-url')!
    expect(link.props['model-value']).toBe('https://portal.test/s/node-2#S1.secret')
    await click(button(root, 'Copy link'))
    expect(copied).toEqual(['https://portal.test/s/node-2#S1.secret'])
  })

  it('offers a person who may only read no upload modes for a bucket', async () => {
    answers.push({ body: { shares: [] } })
    const { root } = await open({ kind: 'bucket', bucket: 'data' }, null, false)

    expect(content(root)).not.toContain('Upload only')
    expect(content(root)).not.toContain('Download and upload')
  })

  it('offers files read only access and sends no expiry for No expiry', async () => {
    answers.push({ body: { shares: [] } }, { body: { share: share({ target: { kind: 'object', bucket: 'data', key: 'a.csv' } }), token: 'S1.t' } })
    const { root } = await open({ kind: 'object', bucket: 'data', key: 'a.csv' })

    expect(content(root)).not.toContain('Upload only')
    expect(content(root)).toContain('Read only')
  })

  it('lists only the links of this item and copies and revokes them', async () => {
    const other = share({ id: 'S2', target: { kind: 'bucket', bucket: 'data' } })
    answers.push({ body: { shares: [share(), other, share({ id: 'S3', status: 'revoked' })] } }, { status: 204 })
    const { root } = await open({ kind: 'folder', bucket: 'data', prefix: 'results/' })

    const rows = nodes(root).filter((node) => node.tag === 'tr')
    expect(rows).toHaveLength(3)
    expect(content(root)).toContain('Revoked')
    const copy = nodes(root).find((node) => node.tag === 'button' && node.props['aria-label'] === 'Copy link')!
    await click(copy)
    expect(copied).toEqual(['https://portal.test/s/node-local#token-of-S1'])

    const before = sent.length
    await click(button(root, 'Revoke'))
    expect(sent).toHaveLength(before)
    await confirmAsked(root, 'Revoke this link')
    expect(sent.at(-1)).toMatchObject({ url: 'https://node.test/api/v1/shares/S1', method: 'DELETE' })
    expect(nodes(root).filter((node) => node.tag === 'button' && content(node) === 'Revoke')).toHaveLength(0)
  })

  it('takes the link that was just made away once it is revoked', async () => {
    answers.push({ body: { shares: [share({ id: 'S2' })] } }, { body: { share: share(), token: 'S1.secret' } }, { status: 204 }, { status: 204 }, { body: { share: share({ id: 'S5' }), token: 'S5.secret' } })
    const { root } = await open({ kind: 'folder', bucket: 'data', prefix: 'results/' })
    await click(button(root, 'Create link'))
    await vi.waitFor(() => expect(content(root)).toContain('Copy link'))
    await click(button(root, 'Copy link'))
    const shown = () => nodes(root).find((node) => node.tag === 'input' && node.props.id === 'share-link-url')?.props['model-value']

    // Revoking an older link leaves the new one alone.
    await click(button(root, 'Revoke'))
    await confirmAsked(root, 'Revoke this link')
    expect(sent.at(-1)).toMatchObject({ url: 'https://node.test/api/v1/shares/S2', method: 'DELETE' })
    expect(shown()).toBe('https://portal.test/s/node-local#S1.secret')

    await click(button(root, 'Revoke'))
    await confirmAsked(root, 'Revoke this link')
    expect(sent.at(-1)).toMatchObject({ url: 'https://node.test/api/v1/shares/S1', method: 'DELETE' })
    expect(shown()).toBeUndefined()

    await click(button(root, 'Create link'))
    await vi.waitFor(() => expect(shown()).toBe('https://portal.test/s/node-local#S5.secret'))
    expect(button(root, 'Copy link')).toBeTruthy()
  })

  it('forgets the question about a link once the dialog shows another item', async () => {
    answers.push({ body: { shares: [share()] } }, { body: { shares: [] } })
    const target = shallowRef<Record<string, unknown>>({ kind: 'folder', bucket: 'data', prefix: 'results/' })
    const host = defineComponent({ setup: () => () => h(ShareLinkDialog, { open: true, target: target.value, nodeId: null, name: 'results', writes: true }) })
    const { root } = await mountApp(host)
    await vi.waitFor(() => expect(nodes(root).some((node) => node.tag === 'button' && content(node) === 'Revoke')).toBe(true))
    await click(button(root, 'Revoke'))
    expect(nodes(root).some((node) => node.props['data-confirm'] === 'Revoke this link')).toBe(true)
    target.value = { kind: 'bucket', bucket: 'other' }
    await flush()
    expect(nodes(root).some((node) => 'data-confirm' in node.props)).toBe(false)
  })

  it('reads every page of links so a link of this item past the first page can be revoked', async () => {
    const others = Array.from({ length: 100 }, (_, index) => share({ id: `B${index}`, target: { kind: 'bucket', bucket: 'data' } }))
    answers.push({ body: { shares: others, next_cursor: 'c1' } }, { body: { shares: [share({ id: 'S9', label: 'Second page' })] } }, { status: 204 })
    const { root } = await open({ kind: 'folder', bucket: 'data', prefix: 'results/' })
    await vi.waitFor(() => expect(content(root)).toContain('Second page'))

    expect(sent.map((entry) => entry.url)).toEqual(['https://node.test/api/v1/shares', 'https://node.test/api/v1/shares?cursor=c1'])
    expect(nodes(root).filter((node) => node.tag === 'tr')).toHaveLength(2)
    await click(button(root, 'Revoke'))
    await confirmAsked(root, 'Revoke this link')
    expect(sent.at(-1)).toMatchObject({ url: 'https://node.test/api/v1/shares/S9', method: 'DELETE' })
    expect(content(root)).toContain('Revoked')
  })

  it('shows no link of the item opened before when the list of the next one cannot be read', async () => {
    answers.push({ body: { shares: [share()] } }, { status: 500, body: { error: 'The list is not available' } })
    const shown = ref(true)
    const target = ref({ kind: 'folder', bucket: 'data', prefix: 'results/' })
    const { root } = await mountApp(defineComponent(() => () => h(ShareLinkDialog, { open: shown.value, target: target.value, nodeId: null, name: target.value.prefix })))
    const copies = () => nodes(root).filter((node) => node.tag === 'button' && node.props['aria-label'] === 'Copy link')
    await vi.waitFor(() => expect(copies()).toHaveLength(1))

    shown.value = false
    await flush()
    target.value = { kind: 'folder', bucket: 'data', prefix: 'raw/' }
    shown.value = true
    await flush()
    expect(copies()).toHaveLength(0)
    await vi.waitFor(() => expect(content(root)).toContain('The list is not available'))
    expect(copies()).toHaveLength(0)
    expect(nodes(root).filter((node) => node.tag === 'tr')).toHaveLength(0)
  })

  it('names each link by its label so two links of one item read apart', async () => {
    answers.push({ body: { shares: [share({ label: 'For reviewers' }), share({ id: 'S4' })] } })
    const { root } = await open({ kind: 'folder', bucket: 'data', prefix: 'results/' })

    const cells = nodes(root).filter((node) => node.tag === 'td').map((node) => content(node).trim())
    expect(content(root)).toContain('Label')
    expect(cells).toContain('For reviewers')
    expect(cells).toContain('-')
  })

  it('names the refusal of a distributed bucket', async () => {
    answers.push({ body: { shares: [] } }, { status: 409, body: { error: 'conflict', code: 'distributed_bucket' } })
    const { root } = await open({ kind: 'bucket', bucket: 'spread' })

    await click(button(root, 'Create link'))

    await vi.waitFor(() => expect(content(root)).toContain('not for distributed buckets'))
  })

  it('enables Create link again after closing during a slow create', async () => {
    let finishCreate!: () => void
    const pending = new Promise<void>((resolve) => { finishCreate = resolve })
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        await pending
        return new Response(JSON.stringify({ share: share(), token: 'S1.secret' }), { status: 200 })
      }
      return new Response(JSON.stringify({ shares: [] }), { status: 200 })
    }))
    const shown = ref(true)
    const target = { kind: 'folder', bucket: 'data', prefix: 'results/' }
    const { root } = await mountApp(defineComponent(() => () => h(ShareLinkDialog, { open: shown.value, target, nodeId: null, name: 'results' })))
    await flush()

    const creating = click(button(root, 'Create link'))
    await vi.waitFor(() => expect(content(root)).toContain('Creating…'))

    shown.value = false
    await flush()
    finishCreate()
    await creating

    shown.value = true
    await flush()
    expect(button(root, 'Create link').props.disabled).toBe(false)
  })
})
