import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as FormatCount from '@/lib/formatCount'
import * as ObjectVersions from '@/lib/objectVersions'
import * as StateBadge from '@/lib/stateBadge'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'
import type { ObjectVersionEntry } from '@/lib/objectVersions'

// Which version a permanent delete acts on, for a file whose history runs past one listing.
const listObjectVersions = vi.fn()
const Empty = defineComponent(() => () => null)
const Pass = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Pagination = compileClientComponent(new URL('../../ui/Pagination.vue', import.meta.url), { vue: VueRuntime, '@lucide/vue': new Proxy({}, { get: () => Empty }) })
const ListPager = compileClientComponent(new URL('../../ui/ListPager.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Pagination.vue': moduleDefault(Pagination),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/lib/formatCount': FormatCount,
})
const ErrorPanel = defineComponent({
  props: { message: String },
  emits: ['retry'],
  setup: (props, { emit }) => () => h('div', [props.message, h('button', { onClick: () => emit('retry') }, 'Try again')]),
})
const VersionPicker = compileClientComponent(new URL('./VersionPicker.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/ErrorPanel.vue': moduleDefault(ErrorPanel),
  '@/components/ui/ListPager.vue': moduleDefault(ListPager),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('i', props.label) })),
  '@/composables/usePagedList': PagedList,
  '@/composables/useS3': { s3ErrorMessage: (error: unknown) => String(error), useS3: () => ({ listObjectVersions }) },
  '@/lib/objectVersions': ObjectVersions,
  '@/lib/stateBadge': StateBadge,
  '@/lib/utils': Utils,
})

const version = (index: number): ObjectVersionEntry => ({
  key: 'reads.fq', versionId: `v${String(index).padStart(4, '0')}`, isLatest: index === 0, deleteMarker: false, size: 12,
})
const versions = (from: number, count: number) => Array.from({ length: count }, (_, offset) => version(from + offset))
const FIRST_NEXT = { keyMarker: 'reads.fq', versionMarker: 'v0999' }

let mounted: Mounted | null = null
let selected: Array<ObjectVersionEntry | null> = []
async function open(): Promise<HostNode> {
  selected = []
  mounted = await mountApp(VersionPicker, {
    props: { bucket: 'reef', objectKey: 'reads.fq', nodeId: 'n2', selected: null, onSelect: (entry: ObjectVersionEntry | null) => selected.push(entry) },
  })
  await settle()
  return mounted.root
}
async function settle() {
  for (let turn = 0; turn < 3; turn++) await flush()
}
const shownIds = (root: HostNode) => nodes(root).filter((node) => node.tag === 'input' && node.props.type === 'radio').map((node) => String(node.props.value))
const range = (root: HostNode) => content(element(root, (node) => node.tag === 'span' && /^\d[\d,]*-\d[\d,]* of /.test(content(node))))
const pageButton = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  listObjectVersions.mockReset()
})

describe('version picker', () => {
  it('reads the next part at the last page and selects a version past the first thousand', async () => {
    listObjectVersions
      .mockResolvedValueOnce({ versions: versions(0, 1000), truncated: true, next: FIRST_NEXT })
      .mockResolvedValueOnce({ versions: versions(1000, 5), truncated: false, next: null })
    const root = await open()

    expect(selected.map((entry) => entry?.versionId)).toEqual(['v0000'])
    expect(shownIds(root)).toEqual(versions(0, 10).map((entry) => entry.versionId))
    expect(range(root)).toBe('1-10 of an unknown number')
    expect(listObjectVersions).toHaveBeenCalledTimes(1)

    await click(pageButton(root, 'Page 100'))
    await settle()

    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(listObjectVersions.mock.calls[1]).toEqual(['reef', 'reads.fq', 'n2', FIRST_NEXT])
    expect(range(root)).toBe('991-1,000 of 1,005')

    await click(pageButton(root, 'Next page'))
    expect(shownIds(root)).toEqual(['v1000', 'v1001', 'v1002', 'v1003', 'v1004'])
    const older = element(root, (node) => node.tag === 'input' && node.props.value === 'v1003')
    ;(older.props.onChange as () => void)()

    expect(selected.at(-1)?.versionId).toBe('v1003')
    expect(content(root)).not.toContain('did not say where they continue')
  })

  it('stops at a cursor the node names a second time', async () => {
    listObjectVersions
      .mockResolvedValueOnce({ versions: versions(0, 1000), truncated: true, next: FIRST_NEXT })
      .mockResolvedValueOnce({ versions: versions(1000, 3), truncated: true, next: FIRST_NEXT })
    const root = await open()

    await click(pageButton(root, 'Page 100'))
    await settle()
    await click(pageButton(root, 'Next page'))
    await settle()

    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(shownIds(root)).toEqual(['v1000', 'v1001', 'v1002'])
    expect(range(root)).toBe('1,001-1,003 of 1,003')
    expect(content(root)).toContain('More versions exist, but the node did not say where they continue.')
  })

  it('keeps the versions read when the next part fails and reads it again on retry', async () => {
    listObjectVersions
      .mockResolvedValueOnce({ versions: versions(0, 1000), truncated: true, next: FIRST_NEXT })
      .mockRejectedValueOnce(new Error('The node did not answer'))
      .mockResolvedValueOnce({ versions: versions(1000, 2), truncated: false, next: null })
    const root = await open()

    await click(pageButton(root, 'Page 100'))
    await settle()

    expect(content(root)).toContain('The node did not answer')
    expect(shownIds(root)).toEqual(versions(990, 10).map((entry) => entry.versionId))
    expect(listObjectVersions).toHaveBeenCalledTimes(2)

    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Try again'))
    await settle()

    expect(listObjectVersions).toHaveBeenCalledTimes(3)
    expect(listObjectVersions.mock.calls[2][3]).toEqual(FIRST_NEXT)
    expect(range(root)).toBe('991-1,000 of 1,002')
    expect(content(root)).not.toContain('The node did not answer')
  })
})
