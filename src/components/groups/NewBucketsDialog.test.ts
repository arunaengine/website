import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as BucketLimits from '@/lib/bucketLimits'
import * as BucketNaming from '@/lib/bucketNaming'
import * as StorageRules from '@/lib/storageRules'
import * as Utils from '@/lib/utils'

const putGroupRouting = vi.fn()
const Slot = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const InputStub = defineComponent({
  props: { modelValue: { type: [String, Number], default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('input', { ...attrs, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' }, ariaLabel: String, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h(
      'select',
      { 'aria-label': props.ariaLabel, value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) },
      (props.options as { value: string; label: string }[]).map((option) => h('option', { value: option.value }, option.label)),
    ),
})

// Takes the number of files only; the fields have a test of their own.
const LimitsStub = defineComponent({
  props: { modelValue: { type: Object, required: true } },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () =>
    h('input', { 'aria-label': 'Files', value: props.modelValue.files, onInput: (event: { target: { value: string } }) => emit('update:modelValue', { ...props.modelValue, files: event.target.value }) }),
})

const FlowStub = defineComponent({ props: { steps: { type: Array, required: true } }, setup: (props) => () => h('p', (props.steps as { name: string }[]).map((step) => step.name).join(' then ')) })
const NameField = compileClientComponent(new URL('../storage/BucketNameField.vue', import.meta.url), { vue: VueRuntime })

const Dialog = compileClientComponent(new URL('./NewBucketsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/storage/BucketFlow.vue': moduleDefault(FlowStub),
  '@/components/storage/BucketLimitFields.vue': moduleDefault(LimitsStub),
  '@/components/storage/BucketNameField.vue': moduleDefault(NameField),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(Slot),
  '@/components/ui/DialogClose.vue': moduleDefault(Slot),
  '@/components/ui/DialogContent.vue': moduleDefault(Slot),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slot),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slot),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slot),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slot),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/composables/useAruna': { useAruna: () => ({ putGroupRouting, sessionEpoch: ref(0) }) },
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/bucketLimits': BucketLimits,
  '@/lib/bucketNaming': BucketNaming,
  '@/lib/storageRules': StorageRules,
  '@/lib/utils': Utils,
})

const SPIRE = { backend_id: 's1', group_id: 'g1', kind: 's3', name: 'spire', public_config: { endpoint: 'https://s3' } }
type Root = Parameters<typeof content>[0]
const field = (root: Root, label: string) => element(root, (node) => node.props['aria-label'] === label)
const save = (root: Root) => element(root, (node) => node.tag === 'button' && node.props.type === 'submit')

async function mount(routing: Record<string, unknown>, backends: unknown[] = [SPIRE]) {
  const open = ref(false)
  const mounted = await mountApp(
    defineComponent(() => () =>
      h(Dialog, { open: open.value, groupId: 'g1', groupName: 'spire', backends, routing: { group_id: 'g1', warnings: [], ...routing }, links: [] }),
    ),
  )
  open.value = true
  await flush()
  return mounted
}

async function submit(root: Root) {
  const form = element(root, (node) => node.tag === 'form')
  await (form.props.onSubmit as (event: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} })
  await flush()
}

beforeEach(() => {
  putGroupRouting.mockReset().mockResolvedValue({})
})

describe('NewBucketsDialog', () => {
  it('saves a changed template without keys and checks it first', async () => {
    const { root } = await mount({ default_target: { backend_id: 's1' }, bucket_template: 'aruna-spire-{bucket}' })
    // The bucket's own name is a fixed part between two fields, so no placeholder has to be typed.
    expect(content(root)).toContain('bucket name')
    expect(content(root)).not.toContain('{bucket}')
    expect(field(root, 'Before the bucket name').props.value).toBe('aruna-spire-')
    expect(save(root).props.disabled).toBe(true)

    await typeValue(field(root, 'Before the bucket name'), 'Lab_')
    expect(content(root)).toContain('S3 bucket names use a-z')
    expect(save(root).props.disabled).toBe(true)

    await typeValue(field(root, 'Before the bucket name'), 'lab-{group}-')
    await typeValue(field(root, 'After the bucket name'), '-x')
    expect(content(root)).toContain('lab-spire-samples-x')
    expect(content(root)).toContain('{group} stands for spire.')
    await submit(root)
    expect(putGroupRouting).toHaveBeenCalledWith('g1', { backend_id: 's1' }, undefined, 'lab-{group}-{bucket}-x', undefined, undefined)
  })

  it('clears the template when one shared bucket is saved', async () => {
    const { root } = await mount({ default_target: { backend_id: 's1' }, bucket: 'aruna-spire-default' })
    await typeValue(field(root, 'Shared S3 bucket'), 'aruna-spire-shared')
    await submit(root)
    expect(putGroupRouting).toHaveBeenCalledWith('g1', { backend_id: 's1' }, 'aruna-spire-shared', '', undefined, undefined)
  })

  it('sends changed limits, clears removed ones and says when the node does not know them', async () => {
    const routing = { default_target: { backend_id: 's1' }, bucket_template: 'aruna-{bucket}', bucket_limits: { max_objects: 100, max_bytes: 5e12 } }
    const { root } = await mount(routing)
    expect(field(root, 'Files').props.value).toBe('100')
    expect(content(root)).toContain('aruna-samples then aruna-samples-2 then aruna-samples-3')
    await typeValue(field(root, 'Files'), '0')
    expect(save(root).props.disabled).toBe(true)
    await typeValue(field(root, 'Files'), '200')
    putGroupRouting.mockResolvedValue({})
    await submit(root)
    // The size was not touched, so its exact bytes stay.
    expect(putGroupRouting).toHaveBeenLastCalledWith('g1', { backend_id: 's1' }, undefined, 'aruna-{bucket}', undefined, { max_objects: 200, max_bytes: 5e12 })
    expect(content(root)).toContain('this node cannot limit S3 buckets yet')

    const removed = await mount({ ...routing, bucket_limits: { max_objects: 100 } })
    await typeValue(field(removed.root, 'Files'), '')
    await submit(removed.root)
    expect(putGroupRouting).toHaveBeenLastCalledWith('g1', { backend_id: 's1' }, undefined, 'aruna-{bucket}', undefined, {})

    const shared = await mount(routing)
    await typeValue(field(shared.root, 'Shared S3 bucket'), 'aruna-spire-shared')
    await (field(shared.root, 'Shared S3 bucket').props.onFocus as () => void)()
    await flush()
    await submit(shared.root)
    expect(putGroupRouting).toHaveBeenLastCalledWith('g1', { backend_id: 's1' }, 'aruna-spire-shared', '', undefined, {})
  })

  it('sends the limits along to another storage', async () => {
    const other = { ...SPIRE, backend_id: 's2', name: 'archive' }
    const { root } = await mount({ default_target: { backend_id: 's1' }, bucket_template: 'aruna-{bucket}', bucket_limits: { max_objects: 100 } }, [SPIRE, other])
    await typeValue(field(root, 'Storage'), 's2')
    putGroupRouting.mockResolvedValue({ bucket_limits: { max_objects: 100 } })
    await submit(root)
    expect(putGroupRouting).toHaveBeenLastCalledWith('g1', { backend_id: 's2' }, undefined, 'aruna-{bucket}', undefined, { max_objects: 100 })
  })

  it('shows the limits a storage keeps and leaves them when it is chosen again', async () => {
    const limited = { ...SPIRE, public_config: { ...SPIRE.public_config, bucket_max_objects: '100' } }
    const { root } = await mount({ bucket_template: 'aruna-{bucket}' }, [limited])
    await typeValue(field(root, 'Storage'), 's1')
    expect(field(root, 'Files').props.value).toBe('100')
    await submit(root)
    expect(putGroupRouting).toHaveBeenLastCalledWith('g1', { backend_id: 's1' }, undefined, 'aruna-{bucket}', undefined, undefined)
  })

  it('shows the limits of the storage that is chosen, not of one chosen in between', async () => {
    const limited = (id: string, files: string) => ({ ...SPIRE, backend_id: id, name: id, public_config: { ...SPIRE.public_config, bucket_max_objects: files } })
    const { root } = await mount({ bucket_template: 'aruna-{bucket}' }, [limited('s1', '100'), { ...SPIRE, backend_id: 's2', name: 's2' }, limited('s3', '50')])
    const files: unknown[] = []
    for (const id of ['s1', 's2', 's3']) {
      await typeValue(field(root, 'Storage'), id)
      files.push(field(root, 'Files').props.value)
    }
    expect(files).toEqual(['100', '', '50'])

    await typeValue(field(root, 'Files'), '70')
    await typeValue(field(root, 'Storage'), 's1')
    expect(field(root, 'Files').props.value).toBe('70')
  })

  it('sends new buckets back to Aruna storage', async () => {
    const { root } = await mount({ default_target: { backend_id: 's1' } })
    await typeValue(field(root, 'Storage'), 'aruna')
    expect(content(root)).toContain('After saving: new bucket samples → Aruna storage')
    await submit(root)
    expect(putGroupRouting).toHaveBeenCalledWith('g1', null)
  })

  it('does not offer a local folder as the storage for new buckets', async () => {
    const folder = { backend_id: 'f1', group_id: 'g1', kind: 'fs', name: 'raw-folder', public_config: { root: 'projects' } }
    const { root } = await mount({}, [SPIRE, folder])
    const options = content(field(root, 'Storage'))
    expect(options).toContain('spire')
    expect(options).not.toContain('raw-folder')
  })
})
