import * as VueRuntime from 'vue'
import { defineComponent, effectScope, h, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, flush, mountApp, nodes } from '@/test/clientRender'
import * as ObjectLinks from '@/lib/assistant/objectLinks'
import type { BucketSearchResponse } from '@/lib/api/search'

const sessionEpoch = ref(1)
const searchBuckets = vi.fn<(q: string, options: { cursor?: string }) => Promise<BucketSearchResponse>>()
const hit = (node: string, group: string, bucket = 'reef') => ({ arn: `arn:aruna:r:${node}:s3/${bucket}`, bucket, node_id: node, group_id: group, created_at: '' })
const answer = (hits: ReturnType<typeof hit>[], extra: Partial<BucketSearchResponse> = {}): BucketSearchResponse => ({ hits, nodes_queried: 2, nodes_failed: 0, failed_nodes: [], ...extra })
const DialogStub = defineComponent({
  props: ['raised', 'open', 'tab', 'bucket', 'objectKey', 'name', 'size', 'nodeId', 'groupId', 'browseHref'],
  // Listeners stay undeclared, so the test reads them off the rendered element.
  setup: (props, { attrs }) => () => h('section', { ...props, ...attrs }),
})

const objects = await import('@/composables/useAssistantObject')
const routeName = ref('assistant')
const activeSession = ref<{ groupId: string; issuerNodeId: string } | null>(null)
const activateContext = vi.fn(async (nodeId: string | null, groupId: string) => {
  activeSession.value = { groupId, issuerNodeId: nodeId! }
})
const AssistantFileDialog = compileClientComponent(new URL('./AssistantFileDialog.vue', import.meta.url), {
  vue: { ...VueRuntime, defineAsyncComponent: () => DialogStub, inject: () => ({ get name() { return routeName.value } }) },
  'vue-router': { routeLocationKey: Symbol('route') },
  '@/composables/s3/session': { activateContext, activeSession },
  '@/composables/s3/endpoints': { localNodeId: () => 'home' },
  '@/composables/aruna/state': { sessionEpoch },
  '@/composables/aruna/search': { searchBuckets },
  '@/composables/useAssistantObject': objects,
  '@/lib/assistant/objectLinks': ObjectLinks,
})

function dialog(root: Parameters<typeof nodes>[0]) {
  return nodes(root).find((node) => node.tag === 'section')
}

beforeEach(() => {
  searchBuckets.mockReset()
  searchBuckets.mockResolvedValue(answer([]))
  sessionEpoch.value = 1
  routeName.value = 'assistant'
  activeSession.value = null
  activateContext.mockClear()
})
const settled = async () => {
  for (let index = 0; index < 6; index++) await flush()
}

describe('the file dialog of the assistant', () => {
  it('opens the file a link asks for and closes again', async () => {
    routeName.value = 'bucket'
    const { root, app } = await mountApp(AssistantFileDialog, { props: { raised: true } })
    expect(dialog(root)).toBeUndefined()

    objects.useAssistantObject().opener.value?.({ bucket: 'reef', key: 'raw/a.fastq', size: 12, nodeId: 'n2', groupId: 'g1' })
    await nextTick()
    const shown = dialog(root)!
    expect(shown.props).toMatchObject({ raised: true, open: true, tab: 'preview', bucket: 'reef', objectKey: 'raw/a.fastq', name: 'a.fastq', size: 12, nodeId: 'n2', groupId: 'g1' })
    expect(searchBuckets).not.toHaveBeenCalled()
    expect(shown.props.browseHref).toBe(ObjectLinks.objectHref({ bucket: 'reef', key: 'raw/a.fastq' }))

    ;(shown.props['onUpdate:open'] as (value: boolean) => void)(false)
    await nextTick()
    expect(dialog(root)).toBeUndefined()
    app.unmount()
  })

  it('starts each file on its preview and keeps the tab picked meanwhile', async () => {
    routeName.value = 'bucket'
    const { root, app } = await mountApp(AssistantFileDialog)
    const open = objects.useAssistantObject().opener.value!
    open({ bucket: 'reef', key: 'a', name: 'Named' })
    await nextTick()
    ;(dialog(root)!.props['onUpdate:tab'] as (value: string) => void)('metadata')
    await nextTick()
    expect(dialog(root)!.props).toMatchObject({ tab: 'metadata', name: 'Named', nodeId: null })
    open({ bucket: 'reef', key: 'b' })
    await nextTick()
    expect(dialog(root)!.props).toMatchObject({ tab: 'preview', objectKey: 'b' })
    app.unmount()
  })

  it('acts in the group that holds the file, not in the active group', async () => {
    routeName.value = 'bucket'
    // The same bucket name exists in another group on another node; only the file's node counts.
    searchBuckets.mockResolvedValueOnce(answer([hit('n3', 'g3')], { next_cursor: 'c1' })).mockResolvedValueOnce(answer([hit('n2', 'g2'), hit('n2', 'g9', 'reef-old')]))
    const { root, app } = await mountApp(AssistantFileDialog)
    objects.useAssistantObject().opener.value!({ bucket: 'reef', key: 'raw/a.fastq', nodeId: 'n2' })
    await nextTick()
    expect(dialog(root)!.props.groupId).toBeNull()
    for (let index = 0; index < 4; index++) await flush()
    expect(searchBuckets.mock.calls.map(([q, options]) => [q, options.cursor])).toEqual([['reef', undefined], ['reef', 'c1']])
    expect(dialog(root)!.props.groupId).toBe('g2')
    app.unmount()
  })

  it('leaves the group unknown when the bucket name is ambiguous or its node did not answer', async () => {
    const { root, app } = await mountApp(AssistantFileDialog)
    const open = objects.useAssistantObject().opener.value!
    searchBuckets.mockResolvedValueOnce(answer([hit('n2', 'g2'), hit('n3', 'g3')]))
    open({ bucket: 'reef', key: 'a' })
    for (let index = 0; index < 4; index++) await flush()
    expect(dialog(root)!.props.groupId).toBeNull()
    searchBuckets.mockResolvedValueOnce(answer([hit('n2', 'g2')], { nodes_failed: 1, failed_nodes: ['n3'] }))
    open({ bucket: 'reef', key: 'b' })
    for (let index = 0; index < 4; index++) await flush()
    expect(dialog(root)!.props.groupId).toBeNull()
    searchBuckets.mockResolvedValueOnce(answer([hit('n2', 'g2')], { nodes_failed: 1, failed_nodes: ['n3'] }))
    open({ bucket: 'reef', key: 'c', nodeId: 'n2' })
    for (let index = 0; index < 4; index++) await flush()
    expect(dialog(root)!.props.groupId).toBe('g2')
    searchBuckets.mockResolvedValueOnce(answer([], { nodes_failed: 1, failed_nodes: ['n2'] }))
    open({ bucket: 'reef', key: 'd', nodeId: 'n2' })
    for (let index = 0; index < 4; index++) await flush()
    expect(dialog(root)!.props.groupId).toBeNull()
    app.unmount()
  })

  it('opens the session of the file first and gives the page its own back', async () => {
    activeSession.value = { groupId: 'g1', issuerNodeId: 'home' }
    searchBuckets.mockResolvedValue(answer([hit('n2', 'g2')]))
    const { root, app } = await mountApp(AssistantFileDialog)
    const open = objects.useAssistantObject().opener.value!
    open({ bucket: 'reef', key: 'a' })
    await nextTick()
    expect(dialog(root)).toBeUndefined()
    await settled()
    // The link named no node, so the one that holds the bucket is asked.
    expect(activateContext.mock.calls).toEqual([['n2', 'g2']])
    expect(dialog(root)!.props).toMatchObject({ nodeId: 'n2', groupId: 'g2' })
    ;(dialog(root)!.props['onUpdate:open'] as (value: boolean) => void)(false)
    await settled()
    expect(activateContext.mock.calls.at(-1)).toEqual(['home', 'g1'])
    expect(dialog(root)).toBeUndefined()

    // A session that already fits is kept, and a refused one still shows the file with its reason.
    activateContext.mockClear()
    open({ bucket: 'reef', key: 'a', groupId: 'g1' })
    await settled()
    expect(activateContext).not.toHaveBeenCalled()
    activateContext.mockRejectedValueOnce(new Error('refused'))
    open({ bucket: 'reef', key: 'b', groupId: 'g3', nodeId: 'n3' })
    await settled()
    expect(dialog(root)!.props).toMatchObject({ objectKey: 'b', groupId: 'g3', nodeId: 'n3' })
    app.unmount()
  })

  it('leaves the session of an open Data page alone', async () => {
    routeName.value = 'buckets'
    const { app } = await mountApp(AssistantFileDialog)
    objects.useAssistantObject().opener.value!({ bucket: 'reef', key: 'a', groupId: 'g2', nodeId: 'n2' })
    await settled()
    expect(activateContext).not.toHaveBeenCalled()
    app.unmount()
  })

  it('never shows the group found for a file opened before', async () => {
    let finish: (value: BucketSearchResponse) => void = () => undefined
    searchBuckets.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const { root, app } = await mountApp(AssistantFileDialog)
    const open = objects.useAssistantObject().opener.value!
    open({ bucket: 'reef', key: 'a', nodeId: 'n2' })
    open({ bucket: 'kelp', key: 'b', groupId: 'g4' })
    finish(answer([hit('n2', 'g2')]))
    for (let index = 0; index < 4; index++) await flush()
    expect(dialog(root)!.props).toMatchObject({ objectKey: 'b', groupId: 'g4' })
    app.unmount()
  })

  it('hands the opener back to the surface before it when it goes', async () => {
    const outer = effectScope()
    const before = () => {}
    outer.run(() => objects.provideObjectOpener(before))
    const { app } = await mountApp(AssistantFileDialog)
    expect(objects.useAssistantObject().opener.value).not.toBe(before)
    app.unmount()
    expect(objects.useAssistantObject().opener.value).toBe(before)
    outer.stop()
  })
})
