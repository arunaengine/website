import * as VueRuntime from 'vue'
import { defineComponent, h, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'
import * as BucketNaming from '@/lib/bucketNaming'
import * as Utils from '@/lib/utils'

const mocks = vi.hoisted(() => ({
  listBackendImports: vi.fn(), listGroupBackends: vi.fn(), getBucketRouting: vi.fn(), getGroupRouting: vi.fn(),
  sessionEpoch: { value: 0, __v_isRef: true },
}))
const { listBackendImports, listGroupBackends, getBucketRouting, getGroupRouting } = mocks
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({ ...mocks, apiBaseUrl: { value: 'https://api.test' }, authToken: { value: 't' } }),
}))
vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ displayName: () => 'Giessen main', localNodeId: { value: 'n1' } }) }))
vi.mock('@/lib/api', () => ({ listBackendImports: mocks.listBackendImports }))
import * as LinkedStorage from '@/composables/useLinkedStorage'

const LinkStub = defineComponent({
  props: { to: Object },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const Note = compileClientComponent(new URL('./BucketLinkNote.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/SectionHeading.vue': moduleDefault({ props: ['title'], render() { return [this.title, this.$slots.default?.(), this.$slots.actions?.()] } }),
  'vue-router': { RouterLink: LinkStub, useRoute: () => ({ query: { group: 'g1' } }) },
  '@/composables/useLinkedStorage': LinkedStorage,
  '@/components/ui/Button.vue': moduleDefault(defineComponent((_, { slots }) => () => h('span', slots.default?.()))),
  '@/lib/bucketNaming': BucketNaming,
  '@/lib/utils': Utils,
})

const BACKEND = { backend_id: 's1', name: 'spire', kind: 's3', public_config: {} }
const LINK = { import_id: 'i1', backend_id: 's1', backend_prefix: 'aruna-spire-reef/', bucket: 'reef', key_prefix: '', created_at: '' }

beforeEach(() => {
  listGroupBackends.mockReset().mockResolvedValue({ backends: [BACKEND] })
  listBackendImports.mockReset().mockResolvedValue([LINK, { ...LINK, import_id: 'i2', bucket: 'other' }])
})

describe('bucket link note', () => {
  it('says where the files are and opens the bucket edit in the group', async () => {
    const { root } = await mountApp(Note, { props: { bucket: 'reef', groupId: 'g1' } })
    await flush()
    const text = content(root).replace(/\s+/g, ' ')
    expect(text).toContain('Storage location')
    expect(text).toMatch(/Storage ?spire ?aruna-spire-reef/)
    expect(text).toContain('Upload namesAs uploaded')
    // The whole bucket is linked, so no upload goes elsewhere.
    expect(text).not.toContain('Linked folder')
    expect(text).not.toContain('Other uploads')
    expect(text).toContain('Change')
    const to = JSON.parse(String(element(root, (node) => node.tag === 'a').props['data-to']))
    expect(to).toEqual({ name: 'group', params: { id: 'g1' }, query: { tab: 'storage', link: 'i1' } })
  })

  it('shows several S3 buckets as one place and leads to their list', async () => {
    listBackendImports.mockResolvedValue(['', '-2'].map((end) => ({ ...LINK, import_id: `i${end}`, backend_prefix: `aruna-spire-reef${end}/` })))
    const { root } = await mountApp(Note, { props: { bucket: 'reef', groupId: 'g1' } })
    await flush()
    const text = content(root)
    expect(text.match(/Storage location/g)).toHaveLength(1)
    expect(text).toContain('2 S3 buckets')
    expect(text).not.toContain('aruna-spire-reef')
    const list = element(root, (node) => node.tag === 'a' && content(node).includes('S3 buckets'))
    expect(JSON.parse(String(list.props['data-to']))).toEqual({ query: { group: 'g1', tab: 'storage' } })
  })

  it('names the linked folder and where every other upload goes', async () => {
    listBackendImports.mockResolvedValue([{ ...LINK, key_prefix: 'raw/' }])
    getBucketRouting.mockResolvedValue({ rules: [] })
    getGroupRouting.mockResolvedValue({ default_target: null })
    const known = (await mountApp(Note, { props: { bucket: 'reef', groupId: 'g1' } })).root
    await flush()
    expect(content(known).replace(/\s+/g, ' ')).toMatch(/Linked folder ?raw\/.*Other uploads ?Giessen main ?Node default/)

    getBucketRouting.mockRejectedValue(new Error('refused'))
    const unread = (await mountApp(Note, { props: { bucket: 'reef', groupId: 'g1' } })).root
    await flush()
    expect(content(unread).replace(/\s+/g, ' ')).toMatch(/Other uploads ?Unknown/)
  })

  it('says nothing for an unlinked bucket, a refused list or a group-less bucket', async () => {
    const other = await mountApp(Note, { props: { bucket: 'none', groupId: 'g1' } })
    await flush()
    expect(content(other.root)).toBe('')
    listBackendImports.mockRejectedValue({ status: 403 })
    const refused = await mountApp(Note, { props: { bucket: 'reef', groupId: 'g1' } })
    await flush()
    expect(content(refused.root)).toBe('')
    const none = await mountApp(Note, { props: { bucket: 'reef', groupId: null } })
    expect(content(none.root)).toBe('')
  })

  it('ignores an answer for the bucket that was left', async () => {
    let late: (value: unknown) => void = () => {}
    listBackendImports.mockReset().mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
    const props = reactive({ bucket: 'reef', groupId: 'g1' })
    const mounted = await mountApp(defineComponent(() => () => h(Note, props)))
    listBackendImports.mockResolvedValue([])
    props.bucket = 'archive'
    await flush()
    late([LINK])
    await flush()
    expect(content(mounted.root)).toBe('')
  })
})
