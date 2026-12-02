import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import type { InstallSummary, PluginView } from '@/lib/api/plugins'
import * as Rules from '@/lib/plugins/rules'
import * as Words from '@/lib/plugins/words'

const previewInstall = vi.fn()
const installPlugin = vi.fn()
const listGroupSecrets = vi.fn()
const sessionEpoch = ref(1)

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const DialogStub = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null) })
const NoticeStub = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [props.title, slots.default?.()]) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { 'data-setting': attrs['data-setting'], value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: Array, disabled: Boolean },
  setup: (props, { attrs }) => () => h('select', { 'aria-label': attrs['aria-label'], value: props.modelValue, options: props.options, disabled: props.disabled }),
})
const SecretDialogStub = defineComponent({
  props: { open: Boolean, scope: String, groupId: String },
  emits: ['saved', 'update:open'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-secret-dialog': `${props.scope}:${props.groupId}` }, [h('button', { onClick: () => emit('saved', { name: 'api-key', kind: 'bearer' }) }, 'Save secret')]) : null),
})
const SummaryStub = defineComponent({ props: { summary: Object }, setup: (props) => () => h('p', `summary of ${(props.summary as InstallSummary).plugin}`) })

const InstallDialog = compileClientComponent(new URL('./InstallDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  './RightsFields.vue': moduleDefault(Empty),
  './SummaryView.vue': moduleDefault(SummaryStub),
  '@/components/secrets/SecretDialog.vue': moduleDefault(SecretDialogStub),
  './usePlugins': { pluginClient: async () => ({ baseUrl: 'https://node.test', token: 'T' }) },
  '@/lib/api/client': { ApiError },
  '@/lib/api/plugins': { installPlugin, listGroupSecrets, previewInstall },
  '@/lib/plugins/rules': Rules,
  '@/lib/plugins/words': Words,
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}` }) },
  '@/composables/aruna/state': { sessionEpoch },
})

const plugin = (name: string, version: string, digest: string): PluginView => ({ name, version, title: `${name} title`, digest, size: 1, published_by: 'u1', published_at_ms: 1 })
const PLUGINS = [plugin('fastq-check', '1.0.0', 'sha256:a1'), plugin('fastq-check', '1.2.0', 'sha256:a2'), plugin('plate-reader', '0.3.0', 'sha256:b1')]

function summary(extra: Partial<InstallSummary> = {}): InstallSummary {
  return { id: 'inst-1', plugin: 'fastq-check', title: 'Fastq check', version: '1.2.0', digest: 'sha256:a2', group: 'r/g/g1', permissions: [], connections: [], triggers: [], secrets: [], warnings: [], tasks: [], ...extra }
}

async function opened(installed: string[] = []) {
  const done = vi.fn()
  const close = vi.fn()
  const mounted = await mountApp(InstallDialog, { props: { open: true, groupId: 'g1', groupName: 'Reef', group: 'r/g/g1', plugins: PLUGINS, installed, onDone: done, 'onUpdate:open': close } })
  await flush()
  return { done, close, ...mounted }
}

function select(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.tag === 'select' && node.props['aria-label'] === label)
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionEpoch.value = 1
  listGroupSecrets.mockResolvedValue([])
  previewInstall.mockResolvedValue(summary())
  installPlugin.mockResolvedValue({ plugin: 'fastq-check', version: '1.2.0', receiver: 'n1', summary: { title: 'Fastq check' } })
})

describe('installing a plugin', () => {
  it('offers only plugins not installed yet, newest version first, and checks before it installs', async () => {
    const { root, done, close, app } = await opened(['plate-reader'])
    expect((select(root, 'Plugin').props.options as Array<{ value: string }>).map((option) => option.value)).toEqual(['fastq-check'])
    expect((select(root, 'Version').props.options as Array<{ label: string }>).map((option) => option.label)).toEqual(['1.2.0 (newest)', '1.0.0'])
    expect(previewInstall).toHaveBeenCalledWith('fastq-check', { group: 'g1', version: 'sha256:a2', settings: {}, grants: {}, secrets: {}, id: undefined }, { baseUrl: 'https://node.test', token: 'T' })
    expect(content(root)).toContain('summary of fastq-check')

    await click(button(root, 'Install'))
    expect(installPlugin).toHaveBeenCalledTimes(1)
    expect(installPlugin.mock.calls[0]?.[1]).toMatchObject({ id: 'inst-1', version: 'sha256:a2' })
    expect(done).toHaveBeenCalledWith('success', 'Installed Fastq check 1.2.0. It runs on Node n1.')
    expect(close).toHaveBeenCalledWith(false)
    app.unmount()
  })

  it('adds the setting the node asks for without an error and checks again with its value', async () => {
    previewInstall.mockRejectedValueOnce(new ApiError(400, 'settings: `endpoint` needs a value'))
    const { root, app } = await opened()
    const input = element(root, (node) => node.tag === 'input' && node.props['data-setting'] === 'endpoint')
    expect(content(root)).not.toContain('needs a value')
    expect(() => button(root, 'Install')).toThrow()
    ;(input.props.onInput as (value: string) => void)('https://api.example.org')
    await flush()
    await click(button(root, 'Check'))
    expect(previewInstall.mock.calls.at(-1)?.[1]).toMatchObject({ settings: { endpoint: 'https://api.example.org' } })
    expect(content(root)).toContain('summary of fastq-check')
    app.unmount()
  })

  it('says an install was not confirmed and never sends it again', async () => {
    installPlugin.mockRejectedValue(new ApiError(502, 'relay failed', 'relay_failed'))
    const { root, done, close, app } = await opened()
    await click(button(root, 'Install'))
    expect(content(root)).toContain('Not confirmed')
    expect(() => button(root, 'Install')).toThrow()
    await click(button(root, 'Read again'))
    expect(installPlugin).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledWith('warning', 'The node did not confirm the install. The list shows what is installed now.')
    expect(close).toHaveBeenCalledWith(false)
    app.unmount()
  })

  it('holds the install while a secret slot has no fitting group secret', async () => {
    previewInstall.mockResolvedValue(summary({ secrets: [{ slot: 'api_key', kind: 'bearer', secret: '', value: false }] }))
    const { root, app } = await opened()
    expect(content(root)).toContain('Reef has no secret for this yet.')
    expect(select(root, 'Api key secret').props.disabled).toBe(true)
    expect(button(root, 'Install').props.disabled).toBe(true)
    app.unmount()
  })

  it('creates a missing group secret in place and offers it at once', async () => {
    previewInstall.mockResolvedValue(summary({ secrets: [{ slot: 'api_key', kind: 'bearer', secret: '', value: false }] }))
    const { root, app } = await opened()
    expect(content(root)).toContain('Create one with New group secret.')

    await click(button(root, 'New group secret'))
    expect(element(root, (node) => node.props['data-secret-dialog'] !== undefined).props['data-secret-dialog']).toBe('group:g1')

    listGroupSecrets.mockResolvedValue([{ name: 'api-key', kind: 'bearer' }])
    await click(button(root, 'Save secret'))
    await flush()
    expect(listGroupSecrets).toHaveBeenCalledTimes(2)
    expect(select(root, 'Api key secret').props.disabled).toBe(false)
    expect(select(root, 'Api key secret').props.options).toEqual([{ value: 'group:api-key', label: 'api-key' }])
    app.unmount()
  })

  it('drops a check that answers after the session changed', async () => {
    let answer: (value: InstallSummary) => void = () => {}
    previewInstall.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, app } = await opened()
    sessionEpoch.value = 2
    answer(summary())
    await flush()
    expect(content(root)).not.toContain('summary of fastq-check')
    app.unmount()
  })
})
