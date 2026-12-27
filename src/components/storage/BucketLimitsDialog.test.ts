import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'
import type { BucketOverflowResponse } from '@/lib/api'
import * as BucketLimits from '@/lib/bucketLimits'
import * as Utils from '@/lib/utils'

const api = { getBucketOverflow: vi.fn(), putBucketOverflow: vi.fn(), deleteBucketOverflow: vi.fn(), getImportRenames: vi.fn() }
const sessionEpoch = ref(0)
const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const Input = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, invalid: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h('input', { ...attrs, value: props.modelValue, 'data-invalid': props.invalid, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const ui = {
  vue: { ...VueRuntime, useId: () => 'f' },
  'vue-router': { RouterLink: defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()) }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/lib/bucketLimits': BucketLimits,
  '@/lib/utils': Utils,
}
const Fields = compileClientComponent(new URL('./BucketLimitFields.vue', import.meta.url), {
  ...ui,
  '@/components/ui/Input.vue': moduleDefault(Input),
  '@/components/ui/Select.vue': moduleDefault(Input),
})
const Flow = defineComponent({
  props: { steps: { type: Array, required: true }, note: String },
  setup: (props) => () => h('p', [...(props.steps as { name: string; text: string; open: boolean }[]).map((step) => `${step.name}${step.open ? ' [new files]' : ''} ${step.text}; `), props.note]),
})
const Dialog = compileClientComponent(new URL('./BucketLimitsDialog.vue', import.meta.url), {
  ...ui,
  '@/components/storage/BucketFlow.vue': moduleDefault(Flow),
  '@/components/storage/BucketLimitFields.vue': moduleDefault(Fields),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  ...Object.fromEntries(['Dialog', 'DialogClose', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slot)])),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String, showLabel: Boolean }, setup: (props) => () => (props.showLabel ? props.label : null) })),
  '@/composables/useAruna': { useAruna: () => ({ nodeClientReady: async (id: string | null) => ({ baseUrl: id ?? 'home' }), sessionEpoch }) },
  '@/lib/api': api,
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
})

const store = (name: string, open: boolean, objects?: number, bytes?: number) => ({ import_id: name, backend_id: 's', bucket: name, open, objects, bytes })
type Root = Parameters<typeof content>[0]
const files = (root: Root) => element(root, (node) => node.props.id === 'f-files')
const size = (root: Root) => element(root, (node) => node.props.id === 'f-size')
const save = (root: Root) => element(root, (node) => node.tag === 'button' && node.props.type === 'submit')
const after = (root: Root) => nodes(root).filter((node) => node.props['data-testid'] === 'after-saving').map((node) => content(node).replace(/\s+/g, ' ').trim())[0]
const submit = (root: Root) => {
  const sent = (element(root, (node) => node.tag === 'form').props.onSubmit as (event: object) => Promise<void>)({ preventDefault() {} })
  return sent
}

const onSaved = vi.fn()
const onClose = vi.fn()
async function mount(info: Partial<BucketOverflowResponse>, nodeId: string | null = 'n2') {
  const { root } = await mountApp(Dialog, { props: { open: true, bucket: 'raw', groupId: 'g1', nodeId, info: { bucket: 'raw', provider_buckets: [], ...info }, onSaved, 'onUpdate:open': onClose } })
  await flush()
  await flush()
  return root
}

beforeEach(() => {
  for (const mock of [...Object.values(api), onSaved, onClose]) mock.mockReset()
  api.getImportRenames.mockResolvedValue({ count: 0 })
})

describe('limits of the S3 buckets', () => {
  it('counts first, then says that a full S3 bucket gives way at once', async () => {
    let counted: (value: unknown) => void = () => {}
    api.getBucketOverflow.mockReturnValue(new Promise((resolve) => (counted = resolve)))
    const root = await mount({ provider_buckets: [store('one', true)] })
    expect(api.getBucketOverflow).toHaveBeenCalledWith('raw', { baseUrl: 'n2' }, true)
    expect(content(root)).toContain('Counting the files')
    expect(save(root).props.disabled).toBe(true)
    await typeValue(files(root), '100')
    // Without the count nothing is promised.
    expect(after(root)).toContain('one [new files] ; one-2 Opens at about 100 files;')
    counted({ provider_buckets: [store('one', true, 312_480, 2048)] })
    await flush()
    await flush()
    expect(after(root)).toContain('one Full with 312,480 files, 2 KiB; one-2 [new files] Opens when you save;')
    expect(after(root)).toContain('Each next S3 bucket gets the next number.')
    await typeValue(files(root), '400000')
    expect(after(root)).toContain('one [new files] 312,480 files, 2 KiB; one-2 Opens at about 400,000 files;')
  })

  it('stores both limits once and hands the answer on', async () => {
    const answer = { bucket: 'raw', limits: { max_objects: 9 }, provider_buckets: [] }
    let done: (value: unknown) => void = () => {}
    api.putBucketOverflow.mockReturnValue(new Promise((resolve) => (done = resolve)))
    const root = await mount({ limits: { max_objects: 5, max_bytes: 5e12 }, provider_buckets: [store('one', true, 1, 1)] })
    expect(api.getBucketOverflow).not.toHaveBeenCalled()
    await typeValue(files(root), '9')
    const first = submit(root)
    await flush()
    await submit(root)
    expect(save(root).props.disabled).toBe(true)
    done(answer)
    await first
    expect(api.putBucketOverflow).toHaveBeenCalledTimes(1)
    expect(api.putBucketOverflow).toHaveBeenCalledWith('raw', { max_objects: 9, max_bytes: 5e12 }, { baseUrl: 'n2' })
    expect(onSaved).toHaveBeenCalledWith(answer)
    expect(onClose).toHaveBeenCalledWith(false)
  })

  it('removes the limits when both fields are empty', async () => {
    const root = await mount({ limits: { max_objects: 5 }, provider_buckets: [store('one', true, 1, 1)] })
    await typeValue(files(root), '')
    expect(after(root)).toContain('Without a limit, all new files go into this one.')
    await submit(root)
    expect(api.deleteBucketOverflow).toHaveBeenCalledWith('raw', { baseUrl: 'n2' })
    expect(api.putBucketOverflow).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledWith(null)
  })

  it('keeps the form and the reason when the node refuses', async () => {
    api.putBucketOverflow.mockRejectedValue(new Error('The storage of the bucket is missing or disabled.'))
    const root = await mount({ limits: { max_objects: 5 }, provider_buckets: [store('one', true, 1, 1)] })
    await typeValue(size(root), '0')
    expect(save(root).props.disabled).toBe(true)
    await typeValue(size(root), '2')
    await submit(root)
    await flush()
    expect(content(root)).toContain('missing or disabled')
    expect(files(root).props.value).toBe('5')
    expect(save(root).props.disabled).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('warns about files with an earlier upload name before the first limit', async () => {
    api.getBucketOverflow.mockResolvedValue({ provider_buckets: [store('one', true, 1, 1)] })
    api.getImportRenames.mockResolvedValue({ count: 12 })
    const root = await mount({ provider_buckets: [store('one', true)] }, null)
    expect(content(root).replace(/\s+/g, ' ')).toContain('12 files still have an earlier upload name')
    const link = element(root, (node) => node.tag === 'a')
    expect(JSON.parse(String(link.props['data-to']))).toEqual({ name: 'group', params: { id: 'g1' }, query: { tab: 'storage', link: 'one' } })
  })
})
