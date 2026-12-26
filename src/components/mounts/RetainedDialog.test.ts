import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import * as PagedList from '@/composables/usePagedList'
import * as Rules from '@/lib/mounts/rules'
import * as Utils from '@/lib/utils'
import type { RetainedWrite } from '@/lib/api'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Shown = defineComponent({ inheritAttrs: false, props: { open: Boolean }, setup: (props, { attrs, slots }) => () => (props.open ? h('div', attrs, slots.default?.()) : null) })
const Field = (tag: string) => defineComponent({ inheritAttrs: false, props: { modelValue: String, options: { type: Array, default: () => [] } }, setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue, 'data-options': (props.options as Array<{ label: string; count?: number }>).map((option) => `${option.label}:${option.count ?? ''}`).join('|') }) })
const IconButtonStub = defineComponent({ inheritAttrs: false, props: { label: String }, setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })) : null),
})
const PagerStub = defineComponent({
  props: { page: Number, total: Number },
  emits: ['update:page', 'update:pageSize'],
  setup: (props, { emit }) => () => h('nav', [h('button', { 'aria-label': 'Next page', onClick: () => emit('update:page', (props.page ?? 1) + 1) }, 'Next')]),
})

const listDeviceCredentials = vi.fn()
const listRetained = vi.fn()
const listBucketObjects = vi.fn()
const publishRetained = vi.fn()
const activateContext = vi.fn()
const listObjectVersions = vi.fn()
const discardRetained = vi.fn()
const NODE = { nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }

const Dialog = compileClientComponent(new URL('./RetainedDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(Shown),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/FilterChips.vue': moduleDefault(Field('nav')),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/ListPager.vue': moduleDefault(PagerStub),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/desktop/CreateKeyDialog.vue': moduleDefault(Empty),
  '@/components/settings/nodeLists': { useListNodes: () => ref([NODE]) },
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([{ id: 'g1', name: 'Lab' }]) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/usePagedList': PagedList,
  '@/composables/useS3': { useS3: () => ({ activateContext, listObjectVersions }) },
  '@/composables/useUserDirectory': { useUserDirectory: () => ({ resolveUsers: async () => undefined, cachedUser: () => ({ name: 'Ada' }) }) },
  '@/lib/api': {
    ApiError,
    discardRetained,
    listBucketObjects,
    listRetained,
    publishRetained,
    readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items,
  },
  '@/lib/deviceApi': { createDeviceCredential: vi.fn(), listDeviceCredentials },
  '@/lib/mounts/rules': Rules,
  '@/lib/utils': Utils,
})

const write = (key: string, reason: RetainedWrite['reason'], stage = key): RetainedWrite => ({ stage_id: stage, key, generation: 4, logical_size: 1024, owner: 'u-1', reason, foreign_life: null, updated_at_ms: Date.parse('2026-11-30T08:00:00Z') })
const key = (id: string, group = 'g1') => ({ access_key_id: id, group_id: group, status: 'active', path_restrictions: [], expires_at: null, issued_by: 'n2' })
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const labelled = (root: HostNode, label: string) => element(root, (node) => node.props['aria-label'] === label)
const button = (root: HostNode, text: string) => element(root, (node) => node.tag === 'button' && content(node).trim() === text)

async function render() {
  const state = reactive({ open: false })
  const wrapper = defineComponent(() => () => h(Dialog, { open: state.open, target: { bucket: 'reef', nodeId: 'n2', groupId: 'g1', prefix: '', distributed: false, locked: false } }))
  const { root } = await mountApp(wrapper)
  state.open = true
  await flush()
  await flush()
  return root
}

beforeEach(() => {
  listDeviceCredentials.mockReset().mockResolvedValue([key('AK-other', 'g2'), key('AK1')])
  listRetained.mockReset().mockResolvedValue({ items: [write('raw/a.fastq', 'unlinked'), write('raw/b.fastq', 'displaced'), write('notes.txt', 'unlinked')], next_cursor: null })
  listBucketObjects.mockReset().mockResolvedValue({ objects: [] })
  activateContext.mockReset().mockResolvedValue(undefined)
  listObjectVersions.mockReset().mockResolvedValue({ versions: [], truncated: false, next: null })
  publishRetained.mockReset().mockImplementation(async (_bucket: string, _stage: string, request: { destination_key?: string }) => ({ key: request.destination_key ?? 'raw/a.fastq' }))
  discardRetained.mockReset().mockResolvedValue(undefined)
})

describe('retained writes of a bucket', () => {
  it('reads them with a key of the bucket group and counts the reasons', async () => {
    const root = await render()

    expect(listRetained).toHaveBeenCalledWith('reef', 'AK1', NODE.client, undefined)
    expect(String(labelled(root, 'Why kept').props['data-options'])).toBe('All:3|Deleted while open:2|Replaced by a rename:1')
    ;(labelled(root, 'Find a file').props['onUpdate:modelValue'] as (value: string) => void)('raw/')
    await flush()
    expect(nodes(root).filter((node) => node.tag === 'tr').map(content).join()).not.toContain('notes.txt')
    expect(content(root)).toContain('Discard 2 shown')
  })

  it('asks for a long-lived key of the group when there is none', async () => {
    listDeviceCredentials.mockResolvedValueOnce([key('AK-other', 'g2')])
    const root = await render()

    expect(content(root)).toContain('Only a long-lived S3 key of Lab on Node B reads retained writes, and you have none.')
    expect(listRetained).not.toHaveBeenCalled()
  })

  it('says only bucket admins see them when the node refuses the key', async () => {
    listRetained.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    const root = await render()

    expect(content(root)).toContain('Only bucket admins see retained writes.')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).includes('Try again'))).toBe(false)
  })

  it('reads the file at the name first and names its version as the fence', async () => {
    listBucketObjects.mockResolvedValue({ objects: [{ key: 'recovered/raw/a.fastq', version_id: 'v7' }] })
    const root = await render()
    await click(labelled(root, 'Publish raw/a.fastq'))
    await flush()

    expect(listBucketObjects).toHaveBeenCalledWith('reef', { prefix: 'recovered/raw/a.fastq', limit: 1 }, NODE.client)
    expect(content(root)).toContain('A file is at this name. Publishing writes a new version over it.')
    await click(button(root, 'Publish'))
    expect(publishRetained).toHaveBeenCalledWith('reef', 'raw/a.fastq', { access_key: 'AK1', generation: 4, expected_head: 'v7', destination_key: 'recovered/raw/a.fastq' }, NODE.client)
    expect(content(root)).toContain('Published recovered/raw/a.fastq as a new version.')
    expect(listRetained).toHaveBeenCalledTimes(2)
  })

  it('publishes a write under a deleted name by naming its delete marker', async () => {
    const version = (versionId: string, isLatest: boolean, deleteMarker: boolean) => ({ key: 'recovered/raw/a.fastq', versionId, isLatest, deleteMarker })
    listObjectVersions.mockResolvedValue({ versions: [version('gone-9', true, true), version('v7', false, false)], truncated: false, next: null })
    const root = await render()
    await click(labelled(root, 'Publish raw/a.fastq'))
    await flush()

    expect(activateContext).toHaveBeenCalledWith('n2', 'g1')
    expect(listObjectVersions).toHaveBeenCalledWith('reef', 'recovered/raw/a.fastq', 'n2')
    expect(content(root)).toContain('The file at this name was deleted. Publishing writes a new version.')
    await click(button(root, 'Publish'))
    expect(publishRetained.mock.calls[0]![2]).toMatchObject({ expected_head: 'gone-9' })
  })

  it('says when the versions of a free name could not be read and leaves the check to the node', async () => {
    listObjectVersions.mockRejectedValue(new Error('no session'))
    const root = await render()
    await click(labelled(root, 'Publish raw/a.fastq'))
    await flush()
    expect(content(root)).toContain('Whether one was deleted there could not be read.')
    await click(button(root, 'Publish'))
    expect(publishRetained.mock.calls[0]![2]).not.toHaveProperty('expected_head')
  })

  it('publishes nothing while whether a file is at the name is unknown, and says a changed write', async () => {
    listBucketObjects.mockRejectedValue(new Error('offline'))
    const root = await render()
    await click(labelled(root, 'Publish raw/a.fastq'))
    await flush()
    expect(content(root)).toContain('Whether a file is at this name is unknown.')
    expect(button(root, 'Publish').props.disabled).toBe(true)
    expect(publishRetained).not.toHaveBeenCalled()

    listBucketObjects.mockResolvedValue({ objects: [] })
    ;(labelled(root, 'Separate name').props['onUpdate:modelValue'] as (value: string) => void)('recovered/a2.fastq')
    await flush()
    await flush()
    expect(content(root)).toContain('Nothing is at this name now.')
    publishRetained.mockRejectedValueOnce(new ApiError(409, 'changed'))
    await click(button(root, 'Publish'))
    expect(content(root)).toContain('The retained write or the file at this name changed since you looked.')
  })

  it('discards one write and says how it went', async () => {
    const root = await render()
    await click(labelled(root, 'Discard notes.txt'))
    expect(marked(root, 'data-confirm').props['data-confirm']).toBe('Discard this write')
    await click(marked(root, 'data-confirm-go'))

    expect(discardRetained).toHaveBeenCalledWith('reef', expect.objectContaining({ stage_id: 'notes.txt' }), 'AK1', NODE.client)
    expect(content(root)).toContain('Discarded 1 of 1 retained write.')
  })

  it('shows the remaining ten writes after discarding the only entry on page two', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => write(`file-${String(i).padStart(2, '0')}.txt`, 'unlinked'))
    listRetained
      .mockResolvedValueOnce({ items: eleven, next_cursor: null })
      .mockResolvedValueOnce({ items: eleven.slice(0, 10), next_cursor: null })
    const root = await render()

    await click(labelled(root, 'Next page'))
    expect(content(root)).toContain('file-10.txt')
    await click(labelled(root, 'Discard file-10.txt'))
    await click(marked(root, 'data-confirm-go'))
    await flush()

    expect(nodes(root).filter((node) => node.tag === 'tr' && content(node).includes('file-'))).toHaveLength(10)
    expect(content(root)).not.toContain('No file matches.')
  })
})
