import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import * as Utils from '@/lib/utils'
import { isUnsupportedEndpoint } from '@/composables/aruna/connectors'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'

const listGroupConnectors = vi.fn()
const deleteGroupConnector = vi.fn()
const checkGroupConnector = vi.fn()

const Empty = defineComponent(() => () => null)
const Slot = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})

const Section = compileClientComponent(new URL('./ConnectorsSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/plugins/ActionMenu.vue': { __esModule: true, default: defineComponent({ props: { name: String, groups: Array }, emits: ['pick'], setup: (props, { emit }) => () => h('nav', (props.groups as Array<Array<{ key: string; label: string }>>).flat().map((action) => h('button', { 'aria-label': `${action.label} ${props.name}`, onClick: () => emit('pick', action.key) }))) }) },
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ setup: (_, { slots }) => () => h('header', slots.actions?.()) })),
  '@/components/groups/MiddleText.vue': moduleDefault(defineComponent({ props: { text: String }, setup: (props) => () => h('span', props.text) })),
  '@/components/ui/InfoHint.vue': moduleDefault(Empty),
  'vue-router': { useRoute: () => ({ query: {} }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Badge.vue': moduleDefault(Slot),
  '@/components/settings/SectionRow.vue': moduleDefault(Slot),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/Dialog.vue': moduleDefault(Empty),
  '@/components/ui/DialogContent.vue': moduleDefault(Slot),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slot),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slot),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slot),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/components/groups/ConnectorDialog.vue': moduleDefault(defineComponent({ emits: ['saved'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('saved') }, 'Saved') })),
  '@/components/data/ConnectorEntriesBrowser.vue': moduleDefault(Empty),
  '@/composables/useAruna': {
    isUnsupportedEndpoint,
    useAruna: () => ({ listGroupConnectors, deleteGroupConnector, checkGroupConnector, saving: ref(false) }),
  },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/utils': Utils,
  '@/lib/api': Api,
})

const CONNECTOR = {
  connector_id: 'c1',
  group_id: 'g1',
  name: 'mirror',
  kind: 'ftp',
  public_config: { endpoint: 'ftp://mirror.test' },
  created_at: '',
  updated_at: '',
  created_by: 'u1',
  has_secret_config: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  listGroupConnectors.mockResolvedValue({ connectors: [CONNECTOR] })
})

describe('ConnectorsSection', () => {
  it('shows the wait on the confirmed Delete, sends it once and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    deleteGroupConnector.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    const { root } = await mountApp(defineComponent(() => () => h(Section, { groupId: 'g1', canWrite: true })))
    await flush()
    await click(element(root, (node) => node.props['aria-label'] === 'Delete mirror'))
    void (button(root, 'Delete').props.onClick as () => Promise<void>)()
    await flush()
    const waiting = button(root, 'Deleting the data source')
    expect(waiting.props['aria-busy']).toBe(true)
    expect(waiting.props.disabled).toBe(true)
    await (waiting.props.onClick as () => Promise<void>)()
    expect(deleteGroupConnector).toHaveBeenCalledTimes(1)
    refuse(new Error('still in use'))
    await flush()
    expect(button(root, 'Delete').props['aria-busy']).toBe(false)
    expect(button(root, 'Delete').props.disabled).toBe(false)
    expect(content(root)).toContain('still in use')
  })

  const test = (name: string) => (node: { props: Record<string, unknown> }) => node.props['aria-label'] === `Test connection ${name}`

  it('forgets a test result once the settings changed, also of a test still on its way', async () => {
    checkGroupConnector.mockResolvedValue({ ok: true, latency_ms: 12 })
    const { root } = await mountApp(defineComponent(() => () => h(Section, { groupId: 'g1', canWrite: true })))
    await flush()
    await click(element(root, test('mirror')))
    await flush()
    expect(content(root)).toContain('Reachable')
    await click(button(root, 'Saved'))
    await flush()
    expect(content(root)).toContain('Reachable')

    let answer: (value: unknown) => void = () => {}
    checkGroupConnector.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    void (element(root, test('mirror')).props.onClick as () => void)()
    listGroupConnectors.mockResolvedValue({ connectors: [{ ...CONNECTOR, updated_at: 'later', public_config: { endpoint: 'ftp://moved.test' } }] })
    await click(button(root, 'Saved'))
    await flush()
    answer({ ok: true, latency_ms: 12 })
    await flush()
    expect(content(root)).toContain('ftp://moved.test')
    expect(content(root)).not.toContain('Reachable')
  })

  it('keeps the test of the others when one data source was deleted elsewhere', async () => {
    listGroupConnectors.mockResolvedValue({ connectors: [CONNECTOR, { ...CONNECTOR, connector_id: 'c2', name: 'archive' }] })
    checkGroupConnector.mockRejectedValueOnce(new Api.ApiError(404, 'Not found', 'NotFound', { error: 'Not found' }))
    const { root } = await mountApp(defineComponent(() => () => h(Section, { groupId: 'g1', canWrite: true })))
    await flush()
    await click(element(root, test('mirror')))
    await flush()
    expect(content(root)).toContain('This data source does not exist any more.')
    expect(element(root, test('archive'))).toBeDefined()

    // A node that predates the operation answers without a body.
    checkGroupConnector.mockRejectedValueOnce(new Api.ApiError(404, '404 Not Found'))
    await click(element(root, test('archive')))
    await flush()
    expect(() => element(root, test('archive'))).toThrow()
  })
})
