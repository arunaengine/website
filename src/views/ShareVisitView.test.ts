import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as ShareLinks from '@/lib/shareLinks'
import type { VisitShare } from '@/lib/api'

const phase = ref('opening')
const share = ref<Partial<VisitShare> | null>(null)
const error = ref<string | null>(null)
const busy = ref(false)
const start = vi.fn()
const open = vi.fn()
const visit = vi.fn()
const requestSignIn = vi.fn()
const route = reactive({ params: { node: 'n2' }, hash: '#first' })

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())) })
const Titled = defineComponent({ props: { title: String, description: String }, setup: (props) => () => h('div', `${props.title} ${props.description}`) })
const Refusal = defineComponent({ props: { message: String }, setup: (props) => () => h('aside', props.message) })
// Each visit area shows which one it is and the props it got, so the test sees what the page chose.
const Area = (name: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('section', { 'data-area': name, ...attrs }) })

const View = compileClientComponent(new URL('./ShareVisitView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => route },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/layout/AppLogo.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(Titled),
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/RefusalNote.vue': moduleDefault(Refusal),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('p', props.label) })),
  '@/components/shares/VisitDataset.vue': moduleDefault(Area('dataset')),
  '@/components/shares/VisitFiles.vue': moduleDefault(Area('files')),
  '@/components/shares/VisitUpload.vue': moduleDefault(Area('upload')),
  '@/composables/useAuth': { useAuth: () => ({ requestSignIn }) },
  '@/composables/useShareVisit': { useShareVisit: () => ({ phase, share, error, busy, start, open, visit }) },
  '@/lib/shareLinks': ShareLinks,
  '@/lib/utils': await import('@/lib/utils'),
})

const areas = (root: HostNode) => nodes(root).filter((node) => node.props['data-area']).map((node) => node.props['data-area'])
const button = (root: HostNode, text: string) => element(root, (node) => node.tag === 'button' && content(node).includes(text))

async function shown() {
  const mounted = await mountApp(View)
  await flush()
  return mounted
}

beforeEach(() => {
  vi.clearAllMocks()
  phase.value = 'opening'
  share.value = null
  error.value = null
  busy.value = false
  route.hash = '#first'
})

describe('the page a share link opens', () => {
  it('opens the link of the node the address names', async () => {
    const { root, app } = await shown()
    expect(start).toHaveBeenCalledWith('n2')
    expect(content(root)).toContain('Opening the link')
    app.unmount()
  })

  it('asks for the password and opens nothing until one is typed', async () => {
    phase.value = 'password'
    const { root, app } = await shown()
    expect(content(root)).toContain('This link has a password')
    expect(button(root, 'Open').props.disabled).toBe(true)
    const submit = () => (element(root, (node) => node.tag === 'form').props.onSubmit as (event: object) => void)({ preventDefault: () => undefined })
    submit()
    expect(open).not.toHaveBeenCalled()

    ;(element(root, (node) => node.props.id === 'share-visit-password').props['onUpdate:modelValue'] as (value: string) => void)('s3cret')
    await flush()
    expect(button(root, 'Open').props.disabled).toBe(false)
    submit()
    expect(open).toHaveBeenCalledWith('s3cret')
    expect(areas(root)).toEqual([])
    app.unmount()
  })

  it('says a wrong password beside the form and keeps the files closed', async () => {
    phase.value = 'password'
    error.value = 'The password is not right.'
    const { root, app } = await shown()
    expect(content(element(root, (node) => node.tag === 'form'))).toContain('The password is not right.')
    expect(areas(root)).toEqual([])
    app.unmount()
  })

  it('shows only the upload area for an upload-only link, never a file list', async () => {
    phase.value = 'ready'
    share.value = { kind: 'folder', mode: 'upload', name: 'Plate scans', expires_at: null }
    const { root, app } = await shown()
    expect(areas(root)).toEqual(['upload'])
    const upload = element(root, (node) => node.props['data-area'] === 'upload')
    expect(upload.props).toMatchObject({ prefix: '', 'upload-only': '' })
    expect(upload.props.visit).toBe(visit)
    expect(content(root)).toContain('Plate scans')
    expect(content(root)).toContain('No expiry')
    app.unmount()
  })

  it('lists the files of a read link, with uploads only where the link allows them', async () => {
    phase.value = 'ready'
    share.value = { kind: 'folder', mode: 'read', name: null, expires_at: null }
    const { root, app } = await shown()
    expect(areas(root)).toEqual(['files'])
    expect(element(root, (node) => node.props['data-area'] === 'files').props).toMatchObject({ 'root-name': 'Shared files', uploads: false, visit })

    share.value = { ...share.value, mode: 'read_upload' }
    await flush()
    expect(element(root, (node) => node.props['data-area'] === 'files').props.uploads).toBe(true)
    app.unmount()
  })

  it('opens a shared dataset in its own area', async () => {
    phase.value = 'ready'
    share.value = { kind: 'dataset', mode: 'read', name: null, expires_at: null }
    const { root, app } = await shown()
    expect(areas(root)).toEqual(['dataset'])
    expect(content(root)).toContain('Shared dataset')
    app.unmount()
  })

  it('gives every link that does not work the same answer', async () => {
    phase.value = 'broken'
    const { root, app } = await shown()
    expect(content(root)).toContain('This link does not work')
    expect(areas(root)).toEqual([])
    app.unmount()
  })

  it('offers to try again when opening failed', async () => {
    error.value = 'The node did not answer.'
    const { root, app } = await shown()
    expect(content(root)).toContain('The node did not answer.')
    ;(button(root, 'Try again').props.onClick as () => void)()
    expect(open).toHaveBeenCalledWith()
    app.unmount()
  })

  it('loads the page again for another link in the same tab', async () => {
    const reload = vi.fn()
    vi.stubGlobal('window', { ...window, location: { reload } })
    const { app } = await shown()
    route.hash = ''
    await flush()
    expect(reload).not.toHaveBeenCalled()
    route.hash = '#second'
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
    app.unmount()
    vi.unstubAllGlobals()
  })
})
