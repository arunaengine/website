import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp } from '@/test/clientRender'

const getBucketCheck = vi.fn()
// Another node's address, unknown until the realm read with the token names the node.
const farBase = ref<string | null>('https://b.test/api/v1')
const startBucketCheck = vi.fn()
const cleanBucketCheck = vi.fn()

const Slot = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { role: 'dialog' }, slots.default?.()) : null),
})

const Section = compileClientComponent(new URL('./BucketCheckSection.vue', import.meta.url), {
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogClose.vue': moduleDefault(Slot),
  '@/components/ui/DialogContent.vue': moduleDefault(Slot),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slot),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slot),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slot),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slot),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
  '@/composables/useAruna': { isUnsupportedEndpoint: (err: unknown) => err instanceof Api.ApiError && err.status === 404 },
  '@/composables/aruna/state': { apiBaseUrl: ref('https://a.test/api/v1'), authToken: ref('token') },
  '@/composables/s3/endpoints': { localNodeId: () => 'n1', nodeApiBase: (node: string) => (node === 'n1' ? 'https://a.test/api/v1' : farBase.value) },
  '@/lib/api': { ...Api, getBucketCheck, startBucketCheck, cleanBucketCheck },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/utils': Utils,
})

const done = (broken: number, failed = 0) => ({
  bucket: 'reef',
  broken: Array.from({ length: broken }, (_, index) => ({
    key: `k${index}`,
    version_id: 'v',
    reason: 'missing_blob',
    found_at_ms: 1,
  })),
  progress: { checked: 1200, broken, failed, started_at_ms: 1, finished_at_ms: 2 },
})

async function mount() {
  const mounted = await mountApp(defineComponent(() => () => h(Section, { bucket: 'reef', nodeId: null })))
  await flush()
  if (mounted.errors.length) throw mounted.errors[0]
  return mounted
}

beforeEach(() => {
  vi.clearAllMocks()
  startBucketCheck.mockResolvedValue({})
  cleanBucketCheck.mockResolvedValue({ bucket: 'reef', deleted: 3, kept: 0, denied: 0 })
})

describe('BucketCheckSection', () => {
  it('reads another node once its address is known, without an error before', async () => {
    farBase.value = null
    getBucketCheck.mockResolvedValue(done(2))
    const mounted = await mountApp(defineComponent(() => () => h(Section, { bucket: 'reef', nodeId: 'n2' })))
    await flush()
    expect(getBucketCheck).not.toHaveBeenCalled()

    farBase.value = 'https://b.test/api/v1'
    await flush()
    expect(getBucketCheck).toHaveBeenCalledWith('reef', { limit: 1000 }, { baseUrl: 'https://b.test/api/v1', token: 'token' })
    mounted.app.unmount()
  })

  it('starts a check', async () => {
    getBucketCheck.mockResolvedValue({ bucket: 'reef', broken: [] })
    const mounted = await mount()
    await click(button(mounted.root, 'Check files'))
    expect(startBucketCheck).toHaveBeenCalledWith('reef', expect.anything())
    mounted.app.unmount()
  })

  it('shows the wait on Check files only while the start is on its way', async () => {
    getBucketCheck.mockResolvedValue(done(3))
    let answer: (value: unknown) => void = () => {}
    startBucketCheck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const mounted = await mount()
    void (button(mounted.root, 'Check files').props.onClick as () => Promise<void>)()
    await flush()
    expect(button(mounted.root, 'Starting the check').props['aria-busy']).toBe(true)
    expect(button(mounted.root, 'Clean up').props['aria-busy']).toBe(false)
    answer({})
    await flush()
    await flush()
    expect(button(mounted.root, 'Check files').props['aria-busy']).toBe(false)
    mounted.app.unmount()
  })

  it('shows the broken count and cleans up after a confirmation', async () => {
    getBucketCheck.mockResolvedValue(done(3))
    const mounted = await mount()
    expect(content(mounted.root)).toContain('3 missing')
    await click(button(mounted.root, 'Clean up'))
    expect(cleanBucketCheck).not.toHaveBeenCalled()
    await click(button(element(mounted.root, (node) => node.props.role === 'dialog'), 'Clean up'))
    expect(cleanBucketCheck).toHaveBeenCalledWith('reef', undefined, expect.anything())
    expect(content(mounted.root)).toContain('Removed 3 files.')
    mounted.app.unmount()
  })

  it('follows the cleanup cursor and names what stayed', async () => {
    getBucketCheck.mockResolvedValue(done(3))
    cleanBucketCheck
      .mockResolvedValueOnce({ bucket: 'reef', deleted: 2, kept: 1, denied: 0, next: 'ab' })
      .mockResolvedValueOnce({ bucket: 'reef', deleted: 1, kept: 0, denied: 2 })
    const mounted = await mount()
    await click(button(mounted.root, 'Clean up'))
    await click(button(element(mounted.root, (node) => node.props.role === 'dialog'), 'Clean up'))
    expect(cleanBucketCheck).toHaveBeenLastCalledWith('reef', 'ab', expect.anything())
    expect(content(mounted.root)).toContain('Removed 3 files. Left: 1 changed or not removable, 2 not allowed.')
    mounted.app.unmount()
  })

  it('keeps a cleanup refusal after the refresh', async () => {
    getBucketCheck.mockResolvedValue(done(3))
    cleanBucketCheck.mockRejectedValue(new Api.ApiError(503, 'scan limit reached'))
    const mounted = await mount()
    await click(button(mounted.root, 'Clean up'))
    await click(button(element(mounted.root, (node) => node.props.role === 'dialog'), 'Clean up'))
    await flush()
    expect(getBucketCheck).toHaveBeenCalledTimes(2)
    expect(content(mounted.root)).toContain('scan limit reached')
    mounted.app.unmount()
  })

  it('shows the wait on Clean up through every page, runs it once and frees it when a page fails', async () => {
    getBucketCheck.mockResolvedValue(done(3))
    let refuse: (err: Error) => void = () => {}
    cleanBucketCheck
      .mockResolvedValueOnce({ bucket: 'reef', deleted: 2, kept: 0, denied: 0, next: 'ab' })
      .mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
    const mounted = await mount()
    const dialogButton = () => button(element(mounted.root, (node) => node.props.role === 'dialog'), 'Clean up')
    await click(button(mounted.root, 'Clean up'))
    void (dialogButton().props.onClick as () => Promise<void>)()
    await flush()
    await flush()
    expect(cleanBucketCheck).toHaveBeenCalledTimes(2)
    const header = button(mounted.root, 'Removing the broken files')
    expect(header.props['aria-busy']).toBe(true)
    expect(header.props.disabled).toBe(true)
    expect(button(mounted.root, 'Check files').props['aria-busy']).toBe(false)
    expect(button(mounted.root, 'Check files').props.disabled).toBe(true)
    await click(header)
    await click(dialogButton())
    expect(cleanBucketCheck).toHaveBeenCalledTimes(2)
    refuse(new Api.ApiError(503, 'scan limit reached'))
    await flush()
    await flush()
    expect(button(mounted.root, 'Clean up').props['aria-busy']).toBe(false)
    expect(button(mounted.root, 'Clean up').props.disabled).toBe(false)
    expect(content(mounted.root)).toContain('scan limit reached')
    mounted.app.unmount()
  })

  it('offers clean up for files a move recorded without a check', async () => {
    getBucketCheck.mockResolvedValue({ ...done(2), progress: null })
    const mounted = await mount()
    expect(button(mounted.root, 'Clean up')).toBeTruthy()
    mounted.app.unmount()
  })

  it('does not call a check with failures clean', async () => {
    getBucketCheck.mockResolvedValue(done(0, 100))
    const mounted = await mount()
    expect(content(mounted.root)).toContain('Could not check 100 files.')
    expect(content(mounted.root)).not.toContain('None missing')
    mounted.app.unmount()
  })

  it('offers no clean up when nothing is broken', async () => {
    getBucketCheck.mockResolvedValue(done(0))
    const mounted = await mount()
    expect(content(mounted.root)).toContain('None missing')
    expect(() => button(mounted.root, 'Clean up')).toThrow()
    mounted.app.unmount()
  })

  it('hides itself on a node without the check', async () => {
    getBucketCheck.mockRejectedValue(new Api.ApiError(404, 'not found'))
    const mounted = await mount()
    expect(content(mounted.root)).not.toContain('Check files')
    mounted.app.unmount()
  })
})
