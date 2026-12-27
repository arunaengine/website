import { computed, defineComponent, h, nextTick, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import * as Wording from '@/lib/bucketEncryption'
import * as Utils from '@/lib/utils'
import * as Workspaces from '@/lib/workspaces'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault, typeValue } from '@/test/clientRender'

interface Option {
  value: string
  label: string
}

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const InputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('input', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
    }),
})
// The real Select is a radix listbox; the stub renders one button per option.
const SelectStub = defineComponent({
  props: { modelValue: String, options: { type: Array, default: () => [] }, ariaLabel: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h(
      'select',
      { 'aria-label': props.ariaLabel },
      (props.options as Option[]).map((option) =>
        h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label),
      ),
    ),
})
const SearchBoxStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue', 'select'],
  setup: (props) => () => h('input', { 'aria-label': 'Target bucket', value: props.modelValue }),
})
// The real Switch is a radix control; the stub toggles on click and shows its label.
const SwitchStub = defineComponent({
  props: { checked: Boolean, disabled: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () =>
    h('button', { disabled: props.disabled, 'data-checked': props.checked, onClick: () => emit('update:checked', !props.checked) }, String(attrs['aria-label'] ?? '')),
})
const DocsLinkStub = defineComponent({
  props: { section: String, icon: Boolean },
  setup: (props) => () => h('a', { 'data-section': props.section, 'data-icon': props.icon }),
})

const NODES = [
  { nodeId: 'node-a', label: 'Node A', isLocal: true, reachable: true, apiBase: 'http://a/api/v1' },
  { nodeId: 'node-b', label: 'Node B', isLocal: false, reachable: true, apiBase: 'http://b/api/v1' },
  { nodeId: 'node-c', label: 'Node C', isLocal: false, reachable: false, apiBase: null },
]
const createSyncRelationship = vi.fn()
const runSyncRelationship = vi.fn()
const sourceEncrypted = ref<boolean | null>(null)
const targetEncrypts = ref<boolean | null>(null)
let targetPending = { value: false }
let targetAsked: { value: unknown }[] = []
let targetTest = (_status: Api.BucketEncryptionResponse) => false
let sourcePending = { value: false }
let sourceStatus = ref<Api.BucketEncryptionResponse | null>(null)
let targetStatus = ref<Api.BucketEncryptionResponse | null>(null)

const dialog = compileClientComponent(new URL('./SyncBucketDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DocsLink.vue': moduleDefault(DocsLinkStub),
  '@/components/distributed/StorageFeatureLink.vue': moduleDefault({ render: () => null }),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogClose.vue': moduleDefault(Slotted('div')),
  '@/components/data/BucketSearchBox.vue': moduleDefault(SearchBoxStub),
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('http://a/api/v1'), createSyncRelationship, runSyncRelationship }) },
  '@/composables/useEncryptedSource': { encryptsWrites: (status: Api.BucketEncryptionResponse) => status.mode !== 'off', useEncryptedSource: (...args: unknown[]) => {
    if (args[3]) {
      targetAsked = [args[1], args[2]] as typeof targetAsked
      targetTest = args[3] as typeof targetTest
      targetPending = args[4] as { value: boolean }
      targetStatus = args[5] as typeof targetStatus
    } else {
      sourcePending = args[4] as { value: boolean }
      sourceStatus = args[5] as typeof sourceStatus
    }
    return args[3] ? targetEncrypts : sourceEncrypted
  } },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      nodes: computed(() => [...NODES, { nodeId: 'device-1', label: 'Laptop', isLocal: false, reachable: true, apiBase: 'http://d/api/v1', kind: 'user' }]),
      targets: computed(() => NODES),
      localNodeId: ref('node-a'),
      nodeById: (id: string) => NODES.find((node) => node.nodeId === id) ?? null,
      displayName: (id: string | null) => NODES.find((node) => node.nodeId === id)?.label ?? 'this node',
    }),
  },
  '@/lib/api': Api,
  '@/lib/bucketEncryption': Wording,
  '@/lib/workspaces': Workspaces,
  '@/lib/utils': Utils,
})

// The dialog resets its fields when `open` flips to true, as the page does.
const onCreated = vi.fn()

async function render(encrypted: boolean | null = null) {
  sourceEncrypted.value = encrypted
  createSyncRelationship.mockReset()
  createSyncRelationship.mockResolvedValue({ id: 's-1' })
  runSyncRelationship.mockReset().mockResolvedValue({ queued: 1 })
  onCreated.mockReset()
  const open = ref(false)
  const host = defineComponent({
    setup: () => () => h(dialog, { open: open.value, sourceBucket: 'reef-survey', sourcePrefix: '', sourceNodeId: null, onCreated }),
  })
  const { root } = await mountApp(host)
  open.value = true
  await flush()
  return root
}

describe('sync bucket dialog', () => {
  it('creates a one-off sync to the picked node with the defaults', async () => {
    const root = await render()

    expect(button(root, 'Sync now').props.disabled).toBe(true)
    expect(content(root)).not.toContain('Laptop')
    await click(button(root, 'Node B'))
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship).toHaveBeenCalledWith(
      {
        source: { bucket: 'reef-survey' },
        target: { node_id: 'node-b', bucket: 'reef-survey' },
        mode: 'once',
        reference_handling: 'materialize',
        replicate_deletes: false,
      },
      {},
    )
  })

  it('sends preserve for a reference sync and hides the reference choice', async () => {
    const root = await render()
    expect(content(root)).toContain('When a source file points at data elsewhere')

    await click(button(root, 'Node B'))
    await click(button(root, 'Reference'))
    expect(button(root, 'Reference').props['aria-pressed']).toBe(true)
    expect(content(root)).not.toContain('When a source file points at data elsewhere')

    await click(button(root, 'Create sync'))

    expect(createSyncRelationship.mock.calls[0][0]).toMatchObject({ mode: 'reference', reference_handling: 'preserve' })
  })

  it('offers the three ways to treat pointers as pressed options', async () => {
    const root = await render()

    await click(button(root, 'Node B'))
    await click(button(root, 'Keep in sync'))
    await click(button(root, 'Leave those files out'))
    await click(button(root, 'Create sync'))

    expect(button(root, 'Leave those files out').props['aria-pressed']).toBe(true)
    expect(createSyncRelationship.mock.calls[0][0]).toMatchObject({ mode: 'continuous', reference_handling: 'skip' })
  })

  it('creates the sync back on the target node', async () => {
    const root = await render()

    await click(button(root, 'Node B'))
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship).toHaveBeenCalledTimes(2)
    expect(createSyncRelationship.mock.calls[1]).toEqual([
      {
        source: { bucket: 'reef-survey' },
        target: { node_id: 'node-a', bucket: 'reef-survey' },
        mode: 'once',
        reference_handling: 'materialize',
        replicate_deletes: false,
      },
      { baseUrl: 'http://b/api/v1' },
    ])
  })

  it('sends the sync back to the node chosen at the start, whatever is chosen meanwhile', async () => {
    const root = await render()
    let finish = (_sync: { id: string }) => {}
    createSyncRelationship.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))

    await click(button(root, 'Node B'))
    await click(button(root, 'Sync in both directions'))
    void (button(root, 'Sync now').props.onClick as () => Promise<void>)()
    await flush()
    await click(button(root, 'Node A'))
    createSyncRelationship.mockRejectedValueOnce(new Error('boom'))
    finish({ id: 's-1' })
    await flush()

    expect(createSyncRelationship.mock.calls[1]).toMatchObject([{ target: { node_id: 'node-a' } }, { baseUrl: 'http://b/api/v1' }])
    expect(content(root)).toContain('The sync to Node B was created, but the sync back failed: boom')
  })

  it('makes no sync back from a node that gives no address', async () => {
    const root = await render()
    await click(button(root, 'Node B'))
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Node C (unreachable)'))
    expect(button(root, 'Sync in both directions').props['data-checked']).toBe(false)
    await click(button(root, 'Sync now'))
    expect(createSyncRelationship.mock.calls.map(([request]) => request.target.node_id)).toEqual(['node-c'])
  })

  it('keeps the dialog open when only the sync back fails', async () => {
    const root = await render()
    createSyncRelationship.mockResolvedValueOnce({ id: 's-1' }).mockRejectedValueOnce(new Error('boom'))

    await click(button(root, 'Node B'))
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Sync now'))

    expect(content(root)).toContain('The sync to Node B was created, but the sync back failed: boom')
    expect(button(root, 'Sync now').props.disabled).toBe(false)
    expect(onCreated.mock.calls).toEqual([[{ id: 's-1' }]])

    createSyncRelationship.mockResolvedValueOnce({ id: 's-2' })
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship).toHaveBeenCalledTimes(3)
    expect(createSyncRelationship.mock.calls[2][0]).toMatchObject({ target: { node_id: 'node-a' } })
    expect(content(root)).not.toContain('sync back failed')
    expect(onCreated.mock.calls).toEqual([[{ id: 's-1' }], [{ id: 's-2' }]])
  })

  it('starts the first copy of a sync that keeps up, in each direction on the node that holds it', async () => {
    const root = await render()
    createSyncRelationship.mockResolvedValueOnce({ id: 's-1' }).mockResolvedValueOnce({ id: 's-2' })

    await click(button(root, 'Node B'))
    await click(button(root, 'Keep in sync'))
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Create sync'))

    expect(runSyncRelationship.mock.calls).toEqual([['s-1', {}], ['s-2', { baseUrl: 'http://b/api/v1' }]])
  })

  it('leaves the first copy of a one-off sync to the node', async () => {
    const root = await render()
    await click(button(root, 'Node B'))
    await click(button(root, 'Sync now'))
    expect(runSyncRelationship).not.toHaveBeenCalled()
  })

  it('says that the sync exists when only its first copy did not start, and a retry starts only the copy', async () => {
    const root = await render()
    runSyncRelationship.mockRejectedValueOnce(new Error('node busy'))
    await click(button(root, 'Node B'))
    await click(button(root, 'Keep in sync'))
    await click(button(root, 'Create sync'))
    expect(content(root)).toContain('The sync to Node B was created, but its first copy did not start: node busy')

    await click(button(root, 'Create sync'))
    expect(createSyncRelationship).toHaveBeenCalledTimes(1)
    expect(runSyncRelationship).toHaveBeenCalledTimes(2)
    expect(content(root)).not.toContain('did not start')
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it('blocks the same bucket on the same node', async () => {
    const root = await render()

    await click(button(root, 'Node A'))

    expect(button(root, 'Sync now').props.disabled).toBe(true)
    expect(content(root)).toContain('Source and target are the same bucket and folder')
  })

  it('sends a typed folder with its slash, so a folder whose name only starts alike stays out', async () => {
    const root = await render()
    const type = (id: string, value: string) => typeValue(element(root, (node) => node.props.id === id), value)
    await type('sync-source-prefix', 'raw')
    await type('sync-target-prefix', 'copy')
    await click(button(root, 'Node B'))
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship.mock.calls.map(([request]) => [request.source.prefix, request.target.prefix])).toEqual([
      ['raw/', 'copy/'],
      ['copy/', 'raw/'],
    ])

    await type('sync-target-prefix', 'raw/')
    await click(button(root, 'Node A'))
    expect(content(root)).toContain('Source and target are the same bucket and folder')
  })

  it('offers an unencrypted copy only for an encrypted source', async () => {
    for (const state of [null, false]) {
      expect(content(await render(state))).not.toContain('Store the copy unencrypted')
    }

    const root = await render(true)
    expect(content(root)).toContain('Store the copy unencrypted')
    await click(button(root, 'Reference'))
    expect(content(root)).not.toContain('Store the copy unencrypted')
  })

  it('offers it for a reference on the same node unless the target encrypts', async () => {
    targetEncrypts.value = null
    const root = await render(true)
    await click(button(root, 'Node A'))
    await click(button(root, 'Reference'))
    expect(content(root)).toContain('Store the copy unencrypted')
    await typeValue(element(root, (node) => node.props.id === 'sync-target-prefix'), 'copy')
    await click(button(root, 'Create sync'))
    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')

    targetEncrypts.value = true
    await flush()
    expect(content(root)).not.toContain('Store the copy unencrypted')
    targetEncrypts.value = null
    await click(button(root, 'Node B'))
    expect(content(root)).not.toContain('Store the copy unencrypted')
  })

  it('says that a sync exists only for a duplicate and keeps the words of any other refusal', async () => {
    const root = await render()
    await click(button(root, 'Node B'))
    const several = 'a bucket stored on several nodes cannot be the source or target of a sync'
    for (const [message, shown] of [['sync relationship already exists', 'This sync relationship already exists.'], [several, several]]) {
      createSyncRelationship.mockRejectedValueOnce(new Api.ApiError(409, message!))
      await click(button(root, 'Sync now'))
      expect(content(root)).toContain(shown)
    }
    expect(content(root)).not.toContain('This sync relationship already exists.')
  })

  it('asks for an unencrypted copy with a warning, but not for the sync back', async () => {
    targetEncrypts.value = null
    const root = await render(true)

    await click(button(root, 'Node B'))
    await click(button(root, 'Store the copy unencrypted'))
    expect(content(root)).toContain('The copy is stored unencrypted at the target.')
    await click(button(root, 'Sync in both directions'))
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship.mock.calls[0][0]).toMatchObject({ plaintext: true })
    expect(createSyncRelationship.mock.calls[1][0]).not.toHaveProperty('plaintext')
  })

  it('asks for consent for the way back before creating a two-way reference between a plain and an encrypted bucket of one node', async () => {
    targetEncrypts.value = true
    const root = await render(false)

    await click(button(root, 'Node A'))
    await typeValue(element(root, (node) => node.props.id === 'sync-target-prefix'), 'copy')
    await click(button(root, 'Reference'))
    targetEncrypts.value = null
    sourcePending.value = true
    await click(button(root, 'Sync in both directions'))
    expect(button(root, 'Create sync').props.disabled).toBe(true)

    sourcePending.value = false
    targetPending.value = true
    await nextTick()
    expect(button(root, 'Create sync').props.disabled).toBe(true)

    targetEncrypts.value = true
    targetPending.value = false
    await nextTick()
    expect(content(root)).toContain('Store the copy unencrypted')
    expect(button(root, 'Create sync').props.disabled).toBe(true)

    await click(button(root, 'Store the copy unencrypted'))
    expect(content(root)).toContain('The copy is stored unencrypted at the source.')
    expect(button(root, 'Create sync').props.disabled).toBe(false)

    await click(button(root, 'Create sync'))
    expect(createSyncRelationship).toHaveBeenCalledTimes(2)
    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')
    expect(createSyncRelationship.mock.calls[1][0]).toMatchObject({ plaintext: true })
    targetEncrypts.value = null
  })

  it('asks for consent for the way back between two nodes before it creates anything, and names the sync that exists after a refusal', async () => {
    targetEncrypts.value = true
    const root = await render(false)
    await click(button(root, 'Node B'))
    expect(button(root, 'Sync now').props.disabled).toBe(false)
    await click(button(root, 'Sync in both directions'))

    expect(targetAsked.map((asked) => asked.value)).toEqual(['http://b/api/v1', true])
    // A bucket that is being decrypted still holds encrypted files to send back.
    expect(targetTest({ mode: 'off', generations: [{}] } as unknown as Api.BucketEncryptionResponse)).toBe(true)
    expect(content(root)).toContain('This is needed for the sync back')
    expect(button(root, 'Sync now').props.disabled).toBe(true)
    // A reference between two nodes copies no data.
    await click(button(root, 'Reference'))
    expect(content(root)).not.toContain('Store the copy unencrypted')
    expect(button(root, 'Create sync').props.disabled).toBe(false)
    await click(button(root, 'Once'))
    expect(createSyncRelationship).not.toHaveBeenCalled()

    await click(button(root, 'Store the copy unencrypted'))
    createSyncRelationship.mockResolvedValueOnce({ id: 's-1' }).mockRejectedValueOnce(new Api.ApiError(403, 'forbidden', 'not_holder'))
    await click(button(root, 'Sync now'))
    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')
    expect(createSyncRelationship.mock.calls[1]).toMatchObject([{ plaintext: true }, { baseUrl: 'http://b/api/v1' }])
    expect(content(root)).toContain('The sync to Node B was created, but the sync back failed: ')
    targetEncrypts.value = null
  })

  it('asks for the way back of a bucket that is being decrypted, and sends that consent only there', async () => {
    targetEncrypts.value = true
    const root = await render(true)
    sourceStatus.value = { mode: 'off', generations: [{}] } as unknown as Api.BucketEncryptionResponse
    await click(button(root, 'Node B'))
    targetStatus.value = { mode: 'sse', generations: [{}] } as unknown as Api.BucketEncryptionResponse
    await nextTick()
    expect(button(root, 'Sync now').props.disabled).toBe(false)
    await click(button(root, 'Sync in both directions'))
    expect(content(root)).toContain('This is needed for the sync back')
    expect(button(root, 'Sync now').props.disabled).toBe(true)

    await click(button(root, 'Store the copy unencrypted'))
    await click(button(root, 'Sync now'))
    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')
    expect(createSyncRelationship.mock.calls[1][0]).toMatchObject({ plaintext: true })
    targetEncrypts.value = null
  })

  it('names every direction that stores plain files, and takes a consent again when one is added', async () => {
    targetEncrypts.value = false
    const root = await render(true)
    const decrypting = { mode: 'off', generations: [{}] } as unknown as Api.BucketEncryptionResponse
    sourceStatus.value = decrypting
    await click(button(root, 'Node B'))
    targetStatus.value = decrypting
    await nextTick()
    await click(button(root, 'Store the copy unencrypted'))
    expect(content(root)).toContain('The copy is stored unencrypted at the target.')
    expect(content(root)).not.toContain('at the source.')
    expect(button(root, 'Sync now').props.disabled).toBe(false)

    await click(button(root, 'Sync in both directions'))
    expect(button(root, 'Sync now').props.disabled).toBe(true)
    expect(content(root)).toContain('This is needed when the target bucket is not encrypted')
    expect(content(root)).toContain('This is needed for the sync back')
    await click(button(root, 'Store the copy unencrypted'))
    expect(content(root)).toContain('The copy is stored unencrypted at the target.')
    expect(content(root)).toContain('The copy is stored unencrypted at the source.')
    await click(button(root, 'Sync now'))
    expect(createSyncRelationship.mock.calls.map(([request]) => (request as { plaintext?: boolean }).plaintext)).toEqual([true, true])
    targetEncrypts.value = null
  })

  it('asks for consent before it copies an encrypted bucket to an unencrypted one on another node', async () => {
    targetEncrypts.value = false
    const root = await render(true)
    await click(button(root, 'Node B'))

    expect(targetAsked.map((asked) => asked.value)).toEqual(['http://b/api/v1', true])
    expect(content(root)).toContain('Store the copy unencrypted')
    expect(button(root, 'Sync now').props.disabled).toBe(true)
    await click(button(root, 'Store the copy unencrypted'))
    expect(button(root, 'Sync now').props.disabled).toBe(false)
    // A reference between two nodes copies no data.
    await click(button(root, 'Reference'))
    expect(button(root, 'Create sync').props.disabled).toBe(false)
    targetEncrypts.value = null
  })

  it('waits until the source says whether it is encrypted', async () => {
    const root = await render(null)
    await click(button(root, 'Node B'))
    sourcePending.value = true
    await nextTick()
    expect(button(root, 'Sync now').props.disabled).toBe(true)
    await click(button(root, 'Reference'))
    expect(button(root, 'Create sync').props.disabled).toBe(false)
    sourcePending.value = false
  })

  it('takes a consent for one target only and asks no other node about it', async () => {
    targetEncrypts.value = false
    const root = await render(true)
    await click(button(root, 'Node B'))
    await click(button(root, 'Store the copy unencrypted'))
    targetEncrypts.value = null
    await click(button(root, 'Node C (unreachable)'))
    expect(targetAsked[1]!.value).toBe(false)
    await click(button(root, 'Sync now'))
    expect(createSyncRelationship.mock.calls[0][0]).toMatchObject({ target: { node_id: 'node-c' } })
    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')
  })

  it('sends no plaintext flag unless it is chosen', async () => {
    const root = await render(true)

    await click(button(root, 'Node B'))
    await click(button(root, 'Sync now'))

    expect(createSyncRelationship.mock.calls[0][0]).not.toHaveProperty('plaintext')
  })

  it('says the target bucket must exist and names a missing one', async () => {
    const root = await render()
    await click(button(root, 'Node B'))
    expect(content(root)).toContain('Must exist on Node B.')

    createSyncRelationship.mockRejectedValueOnce(new Api.ApiError(404, 'not found'))
    await click(button(root, 'Sync now'))
    expect(content(root)).toContain('The target bucket does not exist on Node B.')
  })

  it('names each refusal of a copy by its code and keeps the read access text otherwise', async () => {
    const root = await render(true)
    await click(button(root, 'Node B'))
    const refusals: Array<[string | undefined, string]> = [
      ['plaintext_required', 'The source bucket is encrypted and the target bucket is not'],
      ['not_holder', 'Only key holders of the source bucket may store a copy unencrypted.'],
      [undefined, 'You need read access on the source bucket to set up a sync.'],
    ]
    for (const [code, message] of refusals) {
      createSyncRelationship.mockRejectedValueOnce(new Api.ApiError(403, 'forbidden', code))
      await click(button(root, 'Sync now'))
      expect(content(root)).toContain(message)
    }
  })
})
