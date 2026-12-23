import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { ApiError, type BucketOverflowResponse, type OverflowBucket } from '@/lib/api'
import * as BucketLimits from '@/lib/bucketLimits'
import * as Utils from '@/lib/utils'

const getBucketOverflow = vi.fn()
const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const DialogStub = defineComponent({
  props: { info: Object },
  emits: ['saved', 'update:open'],
  setup: (_, { emit }) => () => h('aside', { onSaved: (answer: unknown) => emit('saved', answer) }),
})

const Section = compileClientComponent(new URL('./BucketStores.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/storage/BucketLimitsDialog.vue': moduleDefault(DialogStub),
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.default?.(), slots.action?.()]) })),
  '@/components/ui/Badge.vue': moduleDefault(Slot),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/ErrorPanel.vue': moduleDefault(defineComponent({ props: { message: String }, setup: (props) => () => h('p', props.message) })),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ props: { total: Number }, setup: (props) => () => h('nav', `pager ${props.total}`) })),
  '@/components/ui/Notice.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('p', [props.title, ' ', slots.default?.()]) })),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props) => () => h('h2', `${props.title} ${props.count ?? ''}`) })),
  '@/composables/useAruna': { useAruna: () => ({ nodeClientReady: async (id: string | null) => ({ baseUrl: id ?? 'home' }), sessionEpoch: ref(0) }) },
  '@/lib/api': { ApiError, getBucketOverflow },
  '@/lib/bucketLimits': BucketLimits,
  '@/lib/connectivity': { OFFLINE_WRITE_HINT: 'offline', useConnectivity: () => ({ writesDisabled: ref(false) }) },
  '@/lib/utils': Utils,
})

const store = (name: string, extra: Partial<OverflowBucket> = {}): OverflowBucket => ({ import_id: name, backend_id: 's', bucket: name, open: false, ...extra })
const answer = (extra: Partial<BucketOverflowResponse>): BucketOverflowResponse => ({ bucket: 'raw', provider_buckets: [], ...extra })
type Root = Parameters<typeof content>[0]
const rows = (root: Root) => nodes(root).filter((node) => node.props?.['data-testid'] === 'store-row').map((node) => content(node).replace(/\s+/g, ' ').trim())

async function mount(props = { bucket: 'raw', groupId: 'g1', nodeId: 'n2' as string | null }) {
  const { root } = await mountApp(defineComponent(() => () => h(Section, props)))
  await flush()
  return root
}

beforeEach(() => {
  getBucketOverflow.mockReset()
})

describe('S3 buckets of a bucket', () => {
  it('asks the node of the bucket and names the one for new files by its mark, not by its place', async () => {
    getBucketOverflow.mockResolvedValue(answer({
      limits: { max_objects: 100 },
      provider_buckets: [store('one', { objects: 40, bytes: 2048, open: true }), store('two', { objects: 100, bytes: 1024 }), store('three', { objects: 250, bytes: 0 })],
    }))
    const root = await mount()
    expect(getBucketOverflow).toHaveBeenCalledWith('raw', { baseUrl: 'n2' })
    expect(content(root)).toContain('S3 buckets 3')
    expect(content(root)).toContain('About 100\u00a0files')
    expect(rows(root)).toEqual([expect.stringMatching(/^one ?New files ?40 ?2.KiB ?40%/), expect.stringMatching(/^three ?250 ?0.B ?100%/), expect.stringMatching(/^two ?100 ?1.KiB ?100%/)])
  })

  it('leaves out numbers the node did not count', async () => {
    getBucketOverflow.mockResolvedValue(answer({ provider_buckets: [store('one', { open: true })] }))
    const root = await mount()
    expect(content(root)).toContain('No limit')
    expect(content(root)).toContain('Set limit')
    expect(rows(root)).toEqual([expect.stringMatching(/^one ?New files$/)])
    expect(content(root)).not.toContain('Size')
  })

  it('says why the next one did not open and where new files go meanwhile', async () => {
    getBucketOverflow.mockResolvedValue(answer({ limits: { max_objects: 1 }, failure: { reason: 'No access to bucket two.', at_ms: Date.now() }, provider_buckets: [store('one', { objects: 1, bytes: 1, open: true })] }))
    const text = content(await mount())
    expect(text).toContain('could not be opened')
    expect(text).toContain('No access to bucket two.')
    expect(text).toMatch(/Aruna tries again; new files go to ?one ?meanwhile/)
  })

  it('shows nothing without an own S3 bucket, on an older node or to others', async () => {
    getBucketOverflow.mockResolvedValue(answer({ blocked: 'Not linked.' }))
    expect(content(await mount())).toBe('')
    getBucketOverflow.mockResolvedValue(answer({ blocked: 'Fixed bucket.', provider_buckets: [store('one', { open: true })] }))
    expect(content(await mount())).toBe('')
    for (const status of [403, 404, 409]) {
      getBucketOverflow.mockRejectedValue(new ApiError(status, 'no'))
      expect(content(await mount())).toBe('')
    }
    getBucketOverflow.mockRejectedValue(new ApiError(500, 'The node failed.'))
    expect(content(await mount())).toContain('The node failed.')
  })

  it('offers no limit where the node refuses one, but lets a stored one go', async () => {
    const provider_buckets = [store('one'), store('two', { open: true })]
    getBucketOverflow.mockResolvedValue(answer({ blocked: 'The storage is disabled.', provider_buckets }))
    const root = await mount()
    expect(content(root)).toContain('The storage is disabled.')
    expect(content(root)).not.toContain('Set limit')
    getBucketOverflow.mockResolvedValue(answer({ blocked: 'The storage is disabled.', limits: { max_objects: 5 }, provider_buckets }))
    expect(content(await mount())).toContain('Change limit')
  })

  it('pages a long list and shows a saved answer at once', async () => {
    const provider_buckets = Array.from({ length: 12 }, (_, at) => store(`s${at}`, { objects: 1, bytes: 1, open: at === 11 }))
    getBucketOverflow.mockResolvedValue(answer({ limits: { max_objects: 9 }, provider_buckets }))
    const root = await mount()
    expect(rows(root)).toHaveLength(10)
    expect(content(root)).toContain('pager 12')
    await click(element(root, (node) => node.tag === 'button'))
    ;(element(root, (node) => node.tag === 'aside').props.onSaved as (value: unknown) => void)(answer({ limits: { max_objects: 7 }, provider_buckets: provider_buckets.slice(11) }))
    await flush()
    expect(content(root)).toContain('About 7\u00a0files')
    expect(rows(root)).toHaveLength(1)
  })

  it('drops the answer of a bucket that was left', async () => {
    let late: (value: unknown) => void = () => {}
    getBucketOverflow.mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
    const props = reactive({ bucket: 'raw', groupId: 'g1', nodeId: null as string | null })
    const root = await mount(props)
    getBucketOverflow.mockResolvedValue(answer({ blocked: 'Not linked.' }))
    props.bucket = 'other'
    await flush()
    late(answer({ provider_buckets: [store('one', { open: true })] }))
    await flush()
    expect(content(root)).toBe('')
  })
})
