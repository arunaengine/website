import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PortalEvents from '@/composables/usePortalEvents'
import * as DeletionRequest from '@/lib/deletion/request'
import * as ObjectMove from '@/lib/objectMove'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean },
  setup: (props, { attrs, slots }) => () => h('button', { ...attrs, disabled: props.disabled }, slots.default?.()),
})

const ConfirmStub = defineComponent({
  props: { open: Boolean, description: String, confirmLabel: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () =>
    props.open
      ? h('section', [
          h('p', props.description),
          h('button', { onClick: () => emit('confirm') }, props.confirmLabel),
          h('button', { onClick: () => emit('update:open', false) }, 'Keep'),
        ])
      : null,
})

const writesDisabled = ref(false)
const activeContext = ref({ userId: 'u-1', nodeId: 'n-1', groupId: 'g-1', session: { accessKeyId: 'key-1' } })
const existing = ['raw/a.txt', 'raw/b.txt']
const s3 = {
  activeContext,
  referenceForContext: (_node: string | null, groupId: string) => ({ nodeId: 'n-1', groupId, accessKeyId: 'key-1' }),
  canWritePrefix: () => true,
  listObjectsRecursive: vi.fn(),
  copyObject: vi.fn(async (..._args: unknown[]) => undefined),
  deleteObject: vi.fn(async (..._args: unknown[]) => undefined),
  headObject: vi.fn(async (_bucket: string, key: string) => {
    if (!existing.includes(key)) throw Object.assign(new Error('Not Found'), { $metadata: { httpStatusCode: 404 } })
    return { etag: 'v1' }
  }),
}

const dialog = compileClientComponent(new URL('./TransferDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Input.vue': moduleDefault(Slotted('input')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/composables/useS3': { useS3: () => s3, s3ErrorMessage: (err: Error) => err.message },
  '@/composables/usePortalEvents': PortalEvents,
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled }) },
  '@/lib/deletion/request': DeletionRequest,
  '@/lib/objectMove': ObjectMove,
})

const sources = [{ key: 'raw/a.txt', folder: false }]

async function open() {
  const { root } = await mountApp(dialog, {
    props: { open: true, mode: 'copy', bucket: 'reef', prefix: 'raw/', nodeId: null, sources },
  })
  return root
}

describe('transfer dialog', () => {
  it('says that any bucket of this node may be the target', async () => {
    const text = content(await open())

    expect(text).toContain('Type the bucket and folder to copy to, such as other-bucket/raw/.')
    expect(text).toContain('Bucket and folder')
  })

  it('offers the copy online and blocks it offline', async () => {
    expect(button(await open(), 'Copy').props.disabled).toBe(false)

    writesDisabled.value = true
    try {
      const root = await open()
      expect(button(root, 'Copy').props.disabled).toBe(true)
      expect(button(root, 'Copy').props.title).toBe('offline')
      await click(button(root, 'Copy'))
      expect(s3.copyObject).not.toHaveBeenCalled()
    } finally {
      writesDisabled.value = false
    }
  })

  it('asks before a rename replaces an existing file', async () => {
    s3.copyObject.mockClear()
    s3.deleteObject.mockClear()
    const onDone = vi.fn()
    const { root } = await mountApp(dialog, {
      props: { open: true, mode: 'rename', bucket: 'reef', prefix: 'raw/', nodeId: null, sources, onDone },
    })
    const field = element(root, (node) => node.tag === 'input')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('b.txt')
    await flush()

    await click(button(root, 'Rename'))
    expect(s3.copyObject).not.toHaveBeenCalled()
    expect(content(root)).toContain('b.txt already in reef/raw/. Files with the same name are replaced.')

    await click(button(root, 'Keep'))
    expect(content(root)).not.toContain('already in')
    await click(button(root, 'Rename'))
    expect(s3.copyObject).not.toHaveBeenCalled()

    await click(button(root, 'Replace'))
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(onDone).toHaveBeenCalledWith(['raw/a.txt'])
    expect(s3.copyObject).toHaveBeenCalledTimes(1)
    expect(s3.deleteObject.mock.calls.map(([, key]) => key)).toEqual(['raw/a.txt'])
  })

  it('stops a move when another account takes over during the first copy', async () => {
    s3.copyObject.mockClear()
    s3.deleteObject.mockClear()
    s3.copyObject.mockImplementationOnce(async () => {
      activeContext.value = { userId: 'u-2', nodeId: 'n-1', groupId: 'g-2', session: { accessKeyId: 'key-2' } }
    })
    const onDone = vi.fn()
    const sources = [
      { key: 'raw/a.txt', folder: false },
      { key: 'raw/b.txt', folder: false },
    ]
    const { root } = await mountApp(dialog, {
      props: { open: true, mode: 'move', bucket: 'reef', prefix: 'raw/', nodeId: null, sources, onDone },
    })
    const field = element(root, (node) => node.tag === 'input')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('reef/archive/')
    await flush()

    await click(button(root, 'Move'))

    expect(s3.copyObject).toHaveBeenCalledTimes(1)
    // The one copy ran with the session the move started in.
    expect(s3.copyObject.mock.calls[0]?.[4]).toEqual({ nodeId: 'n-1', groupId: 'g-1', accessKeyId: 'key-1' })
    expect(s3.deleteObject).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledWith([])
    expect(content(root)).toContain('The session changed. The move stopped.')
  })

  it('stays open while a move runs so a later failure is shown', async () => {
    s3.copyObject.mockClear()
    let fail!: (err: Error) => void
    s3.copyObject.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    const openChanges: boolean[] = []
    const { root } = await mountApp(dialog, {
      props: {
        open: true,
        mode: 'move',
        bucket: 'reef',
        prefix: 'raw/',
        nodeId: null,
        sources,
        'onUpdate:open': (value: boolean) => openChanges.push(value),
      },
    })
    const field = element(root, (node) => node.tag === 'input')
    ;(field.props['onUpdate:modelValue'] as (value: string) => void)('reef/archive/')
    await flush()

    const running = click(button(root, 'Move'))
    await vi.waitFor(() => expect(s3.copyObject).toHaveBeenCalledTimes(1))
    await flush()
    expect(button(root, 'Cancel').props.disabled).toBe(true)
    await click(button(root, 'Cancel'))
    const modal = element(root, (node) => node.tag === 'div' && typeof node.props['onUpdate:open'] === 'function')
    ;(modal.props['onUpdate:open'] as (value: boolean) => void)(false)
    await flush()
    expect(openChanges).toEqual([])

    fail(new Error('copy failed'))
    await running
    await flush()
    expect(content(root)).toContain('copy failed')
    expect(button(root, 'Cancel').props.disabled).toBe(false)
    await click(button(root, 'Cancel'))
    expect(openChanges).toEqual([false])
  })
})
