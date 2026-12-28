import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Utils from '@/lib/utils'
import * as StateBadge from '@/lib/stateBadge'
import * as DeletionOptions from '@/lib/deletion/options'
import * as TablesLib from '@/lib/api/tables'
import * as ObjectVersions from '@/lib/objectVersions'
import {
  click,
  compileClientComponent,
  content,
  element,
  flush,
  mountApp,
  moduleDefault,
  nodes,
  type HostNode,
} from '@/test/clientRender'

const listObjectVersions = vi.fn()
const deleteObjectVersion = vi.fn(async () => undefined)
const canWrite = vi.fn(() => true)
const activeContext = ref<{ nodeId: string } | null>({ nodeId: 'node-a' })
const activations = ref(0)
class S3ContextMismatchError extends Error {}
class S3SessionUnavailableError extends Error {}

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const slotted = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
  })
const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { variant: String, size: String, disabled: Boolean, title: String },
  setup: (props, { attrs, slots }) => () =>
    h('button', { ...attrs, disabled: props.disabled, title: props.title }, slots.default?.()),
})
const IconButtonStub = defineComponent({
  inheritAttrs: false,
  props: { label: String, disabledReason: String, class: String },
  setup: (props, { attrs, slots }) => () =>
    h(
      'button',
      { ...attrs, 'aria-label': props.label, disabled: Boolean(props.disabledReason) },
      slots.default?.(),
    ),
})

const panel = compileClientComponent(new URL('./ObjectVersionsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/lib/utils': Utils,
  '@/lib/stateBadge': StateBadge,
  '@/lib/deletion/options': DeletionOptions,
  '@/lib/objectVersions': ObjectVersions,
  '@/lib/api/tables': TablesLib,
  '@/composables/useS3': {
    S3ContextMismatchError,
    S3SessionUnavailableError,
    s3ErrorMessage: (error: unknown) => String(error),
    useS3: () => ({ listObjectVersions, deleteObjectVersion, canWrite, activeContext, activations, downloadUrl: async () => 'url' }),
  },
  '@/components/ui/Badge.vue': moduleDefault(slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/CopyButton.vue': moduleDefault(
    defineComponent({ props: { value: String, label: String }, setup: () => () => h('button', 'copy') }),
  ),
  '@/components/ui/EmptyState.vue': moduleDefault(
    defineComponent({ props: { title: String, compact: Boolean }, setup: (props) => () => h('p', props.title) }),
  ),
  '@/components/ui/ErrorPanel.vue': moduleDefault(
    defineComponent({ props: { message: String }, setup: (props) => () => h('p', props.message) }),
  ),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(
    defineComponent({ props: { message: String, tone: String }, setup: (props) => () => h('p', props.message) }),
  ),
  '@/components/ui/Spinner.vue': moduleDefault(
    defineComponent({ props: { label: String, showLabel: Boolean, class: String }, setup: () => () => h('span') }),
  ),
})

const marker = {
  key: 'a.txt',
  versionId: '01MARKER0000',
  isLatest: true,
  deleteMarker: true,
  lastModified: new Date('2026-03-01T00:00:00Z'),
}
const current = {
  key: 'a.txt',
  versionId: '01CURRENT000',
  isLatest: true,
  deleteMarker: false,
  size: 2048,
  lastModified: new Date('2026-02-01T00:00:00Z'),
}
const older = {
  key: 'a.txt',
  versionId: '01OLDER00000',
  isLatest: false,
  deleteMarker: false,
  size: 1024,
  lastModified: new Date('2026-01-01T00:00:00Z'),
}

async function render(versions: unknown[], nodeId: string | null = null, extra: Record<string, unknown> = {}) {
  listObjectVersions.mockResolvedValue({ versions, truncated: false })
  const requests: unknown[] = []
  const previews: unknown[][] = []
  const host = defineComponent({
    setup: () => () =>
      h(panel, {
        active: true,
        bucket: 'reef',
        objectKey: 'a.txt',
        nodeId,
        ...extra,
        onDelete: (request: unknown) => requests.push(request),
        onPreview: (...args: unknown[]) => previews.push(args),
      }),
  })
  const { root } = await mountApp(host)
  return { root, requests, previews }
}

function actions(root: HostNode): string[] {
  return nodes(root)
    .filter((node) => node.tag === 'button')
    .map((node) => String(node.props['aria-label'] ?? content(node).trim()))
}

describe('object versions panel', () => {
  it('names each row by its place in the history', async () => {
    const { root } = await render([current, older])
    const text = content(root)

    expect(text).toContain('Current')
    expect(text).toContain('Older')
    expect(text).toContain('2\u00a0KiB')
  })

  it('emits the version size alongside its id when previewing a version', async () => {
    const { root, previews } = await render([older])
    await click(element(root, (node) => node.props['aria-label'] === 'Preview this version'))
    expect(previews).toEqual([['01OLDER00000', 1024]])
  })

  it('offers no bytes actions on a delete marker', async () => {
    const { root } = await render([marker, older])

    expect(content(root)).toContain('Delete marker')
    // One preview and one download, both from the older stored version.
    expect(actions(root).filter((label) => label === 'Preview this version')).toHaveLength(1)
    expect(actions(root).filter((label) => label === 'Download this version')).toHaveLength(1)
    expect(actions(root)).toContain('Restore')
  })

  it('offers no restore in a bucket stored on several nodes', async () => {
    const { root } = await render([marker, older], null, { distributed: true })

    expect(actions(root)).not.toContain('Restore')
    expect(content(root)).not.toContain('makes the file current again')
    expect(actions(root)).toContain('Download this version')
    expect(content((await render([marker, older])).root)).toContain('makes the file current again')
  })

  it('restores by deleting the head marker', async () => {
    deleteObjectVersion.mockClear()
    const { root } = await render([marker, older])

    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Restore'))

    expect(deleteObjectVersion).toHaveBeenCalledWith('reef', 'a.txt', '01MARKER0000', null)
  })

  it('asks the dialog for the outcome each button means', async () => {
    const { root, requests } = await render([current, older])

    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Make current'))
    await click(
      element(root, (node) => node.props['aria-label'] === 'Delete this version…'),
    )

    expect(requests).toEqual([
      expect.objectContaining({ option: 'make-current', versionId: '01OLDER00000', isCurrent: false }),
      expect.objectContaining({ option: 'delete-version', versionId: '01CURRENT000', isCurrent: true }),
    ])
  })

  it('offers a table bucket only the delete of a release crate version, as its node allows', async () => {
    const crate = { ...older, key: '_releases/lab/samples/v1.rocrate.json' }
    const release = await render([crate], null, { objectKey: crate.key, bucketKind: 'table' })
    expect(actions(release.root)).toContain('Delete this version…')
    expect(actions(release.root)).not.toContain('Make current')

    const file = await render([current, older], null, { objectKey: '_tables/lab/samples/u/data/a.parquet', bucketKind: 'table' })
    expect(actions(file.root)).not.toContain('Delete this version…')
    expect(actions(file.root)).not.toContain('Make current')

    // A bucket whose kind its node has not named offers no change at all.
    const unknown = await render([current, older], null, { bucketKind: null })
    expect(actions(unknown.root)).not.toContain('Delete this version…')
    expect(actions(unknown.root)).not.toContain('Make current')
  })

  it('reloads when the parent bumps the revision', async () => {
    listObjectVersions.mockClear()
    listObjectVersions.mockResolvedValue({ versions: [current, older], truncated: false })
    const revision = ref(0)
    const host = defineComponent({
      setup: () => () =>
        h(panel, { active: true, bucket: 'reef', objectKey: 'a.txt', nodeId: null, revision: revision.value }),
    })
    const { root } = await mountApp(host)
    expect(listObjectVersions).toHaveBeenCalledTimes(1)

    listObjectVersions.mockResolvedValue({ versions: [marker, older], truncated: false })
    revision.value += 1
    await flush()

    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(content(root)).toContain('Delete marker')
  })

  it('reads a long history in parts, older and newer by the markers the node handed back', async () => {
    listObjectVersions.mockReset()
    listObjectVersions
      .mockResolvedValueOnce({ versions: [current], truncated: true, next: { keyMarker: 'a.txt', versionMarker: '01CURRENT000' } })
      .mockResolvedValueOnce({ versions: [older], truncated: false, next: null })
      .mockResolvedValueOnce({ versions: [current], truncated: true, next: { keyMarker: 'a.txt', versionMarker: '01CURRENT000' } })
    const reload = defineComponent({ setup: () => () => h(panel, { active: true, bucket: 'reef', objectKey: 'a.txt', nodeId: null }) })
    const { root: parts } = await mountApp(reload)
    await flush()
    expect(content(parts)).toContain('Versions, part 1')

    await click(nodes(parts).find((node) => node.tag === 'button' && content(node).includes('Older versions'))!)
    expect(listObjectVersions).toHaveBeenLastCalledWith('reef', 'a.txt', null, { keyMarker: 'a.txt', versionMarker: '01CURRENT000' })
    expect(content(parts)).toContain('Versions, part 2')
    expect(actions(parts)).not.toContain('Older versions')

    await click(nodes(parts).find((node) => node.tag === 'button' && content(node).includes('Newer versions'))!)
    expect(listObjectVersions).toHaveBeenLastCalledWith('reef', 'a.txt', null, {})
    expect(content(parts)).toContain('Versions, part 1')
  })

  it('lists the versions of a bucket on another node through that node', async () => {
    listObjectVersions.mockClear()
    const { root } = await render([current], 'node-b')

    expect(listObjectVersions).toHaveBeenCalledWith('reef', 'a.txt', 'node-b', {})
    expect(content(root)).not.toContain('served by another node')
    expect(content(root)).toContain('Current')
  })

  it('waits for the session of the bucket node while it opens instead of showing the mismatch', async () => {
    listObjectVersions.mockClear()
    listObjectVersions.mockRejectedValueOnce(new S3ContextMismatchError('Session issuer node-a cannot access node node-b'))
    activations.value = 1
    const { root } = await render([current], 'node-b')
    expect(content(root)).not.toContain('cannot access')
    expect(content(root)).not.toContain('Current')

    activeContext.value = { nodeId: 'node-b' }
    activations.value = 0
    await flush()
    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(content(root)).toContain('Current')
  })

  it('shows a missing session when no activation runs, and loads once a context opens', async () => {
    const missing = () => new S3SessionUnavailableError('No valid S3 session is available for this node and group.')
    listObjectVersions.mockClear()
    listObjectVersions.mockRejectedValueOnce(missing())
    const { root } = await render([current], 'node-c')
    expect(content(root)).toContain('No valid S3 session')

    activeContext.value = { nodeId: 'node-c' }
    await flush()
    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(content(root)).toContain('Current')
  })

  it('shows the miss once an activation ends without opening the context', async () => {
    const missing = () => new S3SessionUnavailableError('No valid S3 session is available for this node and group.')
    listObjectVersions.mockClear()
    listObjectVersions.mockRejectedValueOnce(missing()).mockRejectedValueOnce(missing())
    activations.value = 1
    const { root } = await render([current], 'node-d')
    expect(content(root)).not.toContain('No valid S3 session')

    activations.value = 0
    await flush()
    expect(listObjectVersions).toHaveBeenCalledTimes(2)
    expect(content(root)).toContain('No valid S3 session')
  })
})
