import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import type { SourceConnectorSummary } from '@/lib/api'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Field = (tag: string) => defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue }) })

const createGroupConnector = vi.fn()
const replaceGroupConnector = vi.fn()
const checkConnectorConfig = vi.fn()
const saving = ref(false)
const writesDisabled = ref(false)

const Dialog = compileClientComponent(new URL('./ConnectorDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(Plain('button')),
  '@/composables/useAruna': {
    useAruna: () => ({ createGroupConnector, replaceGroupConnector, checkConnectorConfig, saving }),
    isUnsupportedEndpoint: (err: unknown) => err instanceof ApiError && [404, 405, 501].includes(err.status),
  },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled }) },
  '@/lib/utils': await import('@/lib/utils'),
})

const STORED: SourceConnectorSummary = {
  connector_id: 'c1', group_id: 'g1', name: 'reference-data', kind: 's3', public_config: { endpoint: 'https://s3.example.org', bucket: 'refs' }, has_secret_config: true,
  created_at: '2026-11-20T08:00:00Z', updated_at: '2026-11-20T08:00:00Z', created_by: 'u1',
}

const field = (root: HostNode, suffix: string) => element(root, (node) => node.tag === 'input' && String(node.props.id ?? '').endsWith(suffix))
const typeInto = async (root: HostNode, suffix: string, value: string) => {
  ;(field(root, suffix).props['onUpdate:modelValue'] as (text: string) => void)(value)
  await flush()
}
const button = (root: HostNode, text: string) => element(root, (node) => node.tag === 'button' && content(node).includes(text))
const submit = async (root: HostNode) => {
  await (element(root, (node) => node.tag === 'form').props.onSubmit as (event: object) => Promise<void>)({ preventDefault: () => undefined })
  await flush()
}

async function shown(connector: SourceConnectorSummary | null = null) {
  const state = reactive({ open: false })
  const events: Array<[string, unknown]> = []
  const host = defineComponent(() => () => h(Dialog, {
    open: state.open, groupId: 'g1', nodeId: 'node-2', connector,
    onSaved: (saved: unknown) => events.push(['saved', saved]),
    'onUpdate:open': (value: boolean) => events.push(['open', value]),
  }))
  const mounted = await mountApp(host)
  state.open = true
  await flush()
  return { ...mounted, events }
}

beforeEach(() => {
  createGroupConnector.mockReset().mockImplementation(async (_group: string, body: object) => ({ connector_id: 'c9', ...body }))
  replaceGroupConnector.mockReset().mockImplementation(async (_group: string, id: string, body: object) => ({ connector_id: id, ...body }))
  checkConnectorConfig.mockReset()
  saving.value = false
  writesDisabled.value = false
})

describe('the data source dialog', () => {
  it('adds a source only once its name and endpoint are set, and sends only filled fields', async () => {
    const { root, app, events } = await shown()
    expect(content(root)).toContain('Add data source')
    expect(button(root, 'Add data source').props.disabled).toBe(true)
    await typeInto(root, '-name', '  genomes ')
    expect(button(root, 'Add data source').props.disabled).toBe(true)
    await typeInto(root, '-pub-endpoint', ' https://data.example.org ')
    await typeInto(root, '-sec-token', 'tok')
    expect(button(root, 'Add data source').props.disabled).toBe(false)
    await submit(root)
    expect(createGroupConnector).toHaveBeenCalledWith('g1', { name: 'genomes', kind: 'http', public_config: { endpoint: 'https://data.example.org' }, secret_config: { token: 'tok' } }, 'node-2')
    expect(events.map(([kind]) => kind)).toEqual(['saved', 'open'])
    app.unmount()
  })

  it('sends a public S3 bucket unsigned and without the credentials typed before', async () => {
    const { root, app } = await shown()
    ;(element(root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Kind').props['onUpdate:modelValue'] as (value: string) => void)('s3')
    await flush()
    await typeInto(root, '-name', 'open-refs')
    await typeInto(root, '-pub-endpoint', 'https://s3.example.org')
    await typeInto(root, '-pub-bucket', 'refs')
    await typeInto(root, '-sec-secret_access_key', 'hidden')
    ;(element(root, (node) => node.props['aria-label'] === 'Public bucket (no authentication)').props['onUpdate:checked'] as (value: boolean) => void)(true)
    await flush()
    expect(content(root)).toContain('A public bucket is read anonymously, so no credentials are sent.')
    await submit(root)
    expect(createGroupConnector.mock.calls[0]![1]).toEqual({ name: 'open-refs', kind: 's3', public_config: { endpoint: 'https://s3.example.org', bucket: 'refs', skip_signature: 'true' }, secret_config: {} })
    app.unmount()
  })

  it('warns that saving an edit without credentials removes the stored ones, and replaces the source', async () => {
    const httpStored: SourceConnectorSummary = { ...STORED, kind: 'http', public_config: { endpoint: 'https://data.example.org' } }
    const { root, app } = await shown(httpStored)
    expect(content(root)).toContain('Edit data source')
    expect(field(root, '-pub-endpoint').props.value).toBe('https://data.example.org')
    expect(content(root)).toContain('leave the fields blank to remove them')
    await typeInto(root, '-sec-token', 'tok')
    expect(content(root)).not.toContain('leave the fields blank to remove them')
    await submit(root)
    expect(replaceGroupConnector).toHaveBeenCalledWith('g1', 'c1', expect.objectContaining({ name: 'reference-data', secret_config: { token: 'tok' } }))
    app.unmount()
  })

  it('requires both S3 keys on a signed source and says so when editing', async () => {
    const { root, app } = await shown(STORED)
    expect(field(root, '-pub-bucket').props.value).toBe('refs')
    expect(button(root, 'Save changes').props.disabled).toBe(true)
    expect(button(root, 'Test connection').props.disabled).toBe(true)
    expect(content(root)).toContain('re-enter both keys to save changes')
    expect(content(root)).not.toContain('leave the fields blank to remove them')
    await typeInto(root, '-sec-access_key_id', 'AK')
    expect(button(root, 'Save changes').props.disabled).toBe(true)
    await typeInto(root, '-sec-secret_access_key', 'SK')
    expect(button(root, 'Save changes').props.disabled).toBe(false)
    expect(content(root)).not.toContain('re-enter both keys to save changes')
    await submit(root)
    expect(replaceGroupConnector).toHaveBeenCalledWith('g1', 'c1', expect.objectContaining({ name: 'reference-data', secret_config: { access_key_id: 'AK', secret_access_key: 'SK' } }))
    app.unmount()

    const fresh = await shown()
    ;(element(fresh.root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Kind').props['onUpdate:modelValue'] as (value: string) => void)('s3')
    await flush()
    await typeInto(fresh.root, '-name', 'signed-refs')
    await typeInto(fresh.root, '-pub-endpoint', 'https://s3.example.org')
    await typeInto(fresh.root, '-pub-bucket', 'refs')
    expect(button(fresh.root, 'Add data source').props.disabled).toBe(true)
    fresh.app.unmount()
  })

  it('tests the connection before saving and forgets the verdict once a field changes', async () => {
    checkConnectorConfig.mockResolvedValue({ ok: true, latency_ms: 12 })
    const { root, app } = await shown()
    await typeInto(root, '-pub-endpoint', 'https://data.example.org')
    await (button(root, 'Test connection').props.onClick as () => Promise<void>)()
    await flush()
    expect(checkConnectorConfig).toHaveBeenCalledWith('g1', { name: 'connection-test', kind: 'http', public_config: { endpoint: 'https://data.example.org' }, secret_config: {} }, 'node-2')
    expect(content(root)).toContain('Connection OK, 12 ms.')
    await typeInto(root, '-pub-root', 'datasets/')
    expect(content(root)).not.toContain('Connection OK')
    expect(createGroupConnector).not.toHaveBeenCalled()
    app.unmount()
  })

  it('hides the test where the node has no check, and says a failed check', async () => {
    checkConnectorConfig.mockRejectedValueOnce(new ApiError(500, 'checker crashed')).mockRejectedValueOnce(new ApiError(404, 'not found'))
    const { root, app } = await shown()
    await typeInto(root, '-pub-endpoint', 'https://data.example.org')
    await (button(root, 'Test connection').props.onClick as () => Promise<void>)()
    await flush()
    expect(content(root)).toContain('Connection test failed: checker crashed')
    await (button(root, 'Test connection').props.onClick as () => Promise<void>)()
    await flush()
    expect(content(root)).toContain('Connection tests are not supported by this node yet.')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).includes('Test connection'))).toBe(false)
    app.unmount()
  })

  it('saves nothing without a connection and says why', async () => {
    writesDisabled.value = true
    const { root, app } = await shown()
    await typeInto(root, '-name', 'genomes')
    await typeInto(root, '-pub-endpoint', 'https://data.example.org')
    expect(button(root, 'Add data source').props.disabled).toBe(true)
    expect(content(root)).toContain('saving a data source needs connectivity')
    await submit(root)
    expect(createGroupConnector).not.toHaveBeenCalled()
    app.unmount()
  })

  it('keeps the dialog open and says why the node refused the save', async () => {
    createGroupConnector.mockRejectedValue(new ApiError(400, 'endpoint must use https'))
    const { root, app, events } = await shown()
    await typeInto(root, '-name', 'genomes')
    await typeInto(root, '-pub-endpoint', 'http://data.example.org')
    await submit(root)
    expect(content(root)).toContain('endpoint must use https')
    expect(events).toEqual([])
    app.unmount()
  })

  it('offers only HTTP, S3 and WebDAV for new sources, keeping FTP only when editing one', async () => {
    const kindValues = (root: HostNode) =>
      (element(root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Kind').props.options as Array<{ value: string }>)
        .map((option) => option.value)

    const fresh = await shown()
    expect(kindValues(fresh.root)).toEqual(['http', 's3', 'webdav'])
    fresh.app.unmount()

    const legacy = await shown({ ...STORED, kind: 'ftp', public_config: { endpoint: 'ftp://ftp.example.org:21' } })
    expect(kindValues(legacy.root)).toEqual(['http', 's3', 'webdav', 'ftp'])
    legacy.app.unmount()
  })

  it('keeps an API-set weight when editing a data source of the same kind', async () => {
    const { root, app } = await shown({ ...STORED, public_config: { ...STORED.public_config, weight: '5' } })
    await typeInto(root, '-name', 'renamed-refs')
    await typeInto(root, '-sec-access_key_id', 'AK')
    await typeInto(root, '-sec-secret_access_key', 'SK')
    await submit(root)
    expect(replaceGroupConnector).toHaveBeenCalledWith(
      'g1',
      'c1',
      expect.objectContaining({ name: 'renamed-refs', public_config: { endpoint: 'https://s3.example.org', bucket: 'refs', weight: '5' } }),
    )
    app.unmount()
  })

  it('keeps an API-set weight also when the kind changes to one that takes it', async () => {
    const http: SourceConnectorSummary = { ...STORED, kind: 'http', has_secret_config: false, public_config: { endpoint: 'https://data.example.org', weight: '5' } }
    const { root, app } = await shown(http)
    ;(element(root, (node) => node.tag === 'select' && node.props['aria-label'] === 'Kind').props['onUpdate:modelValue'] as (value: string) => void)('webdav')
    await submit(root)
    expect(replaceGroupConnector).toHaveBeenLastCalledWith(
      'g1',
      'c1',
      expect.objectContaining({ kind: 'webdav', public_config: { endpoint: 'https://data.example.org', weight: '5' } }),
    )
    app.unmount()
  })
})
