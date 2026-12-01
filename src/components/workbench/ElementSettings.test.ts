import { computed, defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const Element = await import('./element')
const Expression = await import('./expression')
const Edits = await import('./edits')
const Sources = await import('./sources')
const Kinds = await import('./kinds')

type Hit = { bucket: string; node_id: string; group_id: string }
const hits = ref<Hit[]>([])
const more = ref(false)
const loadMore = vi.fn()
const asked: string[] = []
const listBucketObjects = vi.fn()
const findBucket = vi.fn(async () => 'n2')

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)

const Settings = compileClientComponent(new URL('./ElementSettings.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/ui/Textarea.vue': moduleDefault(Plain('textarea')),
  '@/composables/useAllBuckets': {
    useAllBuckets: (query: { value: string }) => ({
      hits: computed(() => {
        asked.push(query.value)
        return hits.value.filter((hit) => hit.bucket.includes(query.value))
      }),
      loading: ref(false),
      error: ref(null),
      more,
      loadMore,
    }),
  },
  '@/composables/aruna/storage': { listBucketObjects },
  '@/lib/utils': await import('@/lib/utils'),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `Node ${id}` }) },
  './element': {
    ...Element,
    useElementView: (_kind: string, settings: { value: { expr?: unknown } }) => {
      const model = computed(() => {
        const read = Element.readText(String(settings.value.expr ?? ''))
        return read.error === null ? read.model : null
      })
      return { model, checked: ref(null), fields: ref(null), naming: ref({}), sentence: ref(''), groupName: ref('Plant lab'), state: ref('ready'), missing: ref([]), note: ref(null) }
    },
  },
  './expression': Expression,
  './edits': Edits,
  './sources': { ...Sources, findBucket },
  './elements/ConditionRows.vue': moduleDefault(Empty),
  './kinds': Kinds,
})

const labelled = (root: HostNode, label: string) => nodes(root).find((node) => node.props['aria-label'] === label)
const options = (root: HostNode, label: string) => (labelled(root, label)?.props.options ?? []) as Array<{ value: string; label: string }>

async function open(expr: string, node?: string) {
  const changes: Array<{ expr: string; node?: string }> = []
  const settings = ref<Record<string, unknown>>({ expr, ...(node ? { node } : {}) })
  const Host = defineComponent(() => () => h(Settings, {
    kind: 'table',
    settings: settings.value,
    title: null,
    groupId: 'g1',
    'onUpdate:settings': (next: { expr: string; node?: string }) => {
      changes.push(next)
      settings.value = next
    },
  }))
  const mounted = await mountApp(Host)
  for (let tick = 0; tick < 5; tick++) await flush()
  return { ...mounted, changes }
}

beforeEach(() => {
  hits.value = [
    { bucket: 'raw', node_id: 'n2', group_id: 'g1' },
    { bucket: 'raw', node_id: 'n3', group_id: 'g1' },
    { bucket: 'tables', node_id: 'n2', group_id: 'g1' },
  ]
  more.value = false
  loadMore.mockReset()
  listBucketObjects.mockReset().mockResolvedValue({ prefixes: [], objects: [], next_cursor: null })
})

describe('the source of an element', () => {
  it('offers files as one source and the bucket in its own selector, by node where a name repeats', async () => {
    const { root, changes, app } = await open('select name, state from runs')

    const sources = options(root, 'Source')
    expect(sources.filter((option) => option.label.startsWith('Files in'))).toEqual([{ value: '\u0000files', label: 'Files in bucket' }])
    expect(labelled(root, 'Bucket')).toBeUndefined()

    ;(labelled(root, 'Source')!.props['onUpdate:modelValue'] as (value: string) => void)('\u0000files')
    await flush()
    expect(options(root, 'Bucket').map((option) => option.label)).toEqual(['raw on Node n2', 'raw on Node n3', 'tables'])
    ;(labelled(root, 'Bucket')!.props['onUpdate:modelValue'] as (value: string) => void)('n3|raw')
    await flush()
    expect(changes.at(-1)).toMatchObject({ node: 'n3' })
    expect(String(changes.at(-1)!.expr)).toContain('raw/')
    app.unmount()
  })

  it('preserves the typed folder when the user chooses between matching bucket names', async () => {
    findBucket.mockRejectedValueOnce(new Error('Choose a node'))
    const { root, changes, app } = await open("select * from 'raw/data/'")
    expect(labelled(root, 'Bucket')!.props['model-value']).toBe('')
    expect(listBucketObjects).not.toHaveBeenCalled()
    ;(labelled(root, 'Bucket')!.props['onUpdate:modelValue'] as (value: string) => void)('n3|raw')
    await flush()
    expect(changes.at(-1)?.node).toBe('n3')
    expect(String(changes.at(-1)?.expr)).toContain('raw/data/')
    expect(listBucketObjects.mock.calls.at(-1)?.[2]).toBe('n3')
    app.unmount()
  })

  it('shows the bucket of an expression that already reads one, and pages buckets and folder entries', async () => {
    more.value = true
    listBucketObjects
      .mockResolvedValueOnce({ prefixes: ['a/'], objects: [{ key: 'one.tsv' }], next_cursor: 'p2' })
      .mockResolvedValueOnce({ prefixes: ['b/'], objects: [{ key: 'two.csv' }], next_cursor: null })
    const { root, app } = await open("select * from 'tables/'", 'n2')

    expect(labelled(root, 'Source')!.props['model-value']).toBe('\u0000files')
    expect(labelled(root, 'Bucket')!.props['model-value']).toBe('n2|tables')
    const button = (text: string) => nodes(root).find((node) => node.tag === 'button' && content(node).includes(text))
    ;(button('More buckets')!.props.onClick as () => void)()
    expect(loadMore).toHaveBeenCalledOnce()

    expect(options(root, 'Folder or file').map((option) => option.label)).toEqual(['All files in the bucket', 'a/', 'Rows of one.tsv'])
    ;(button('More entries')!.props.onClick as () => void)()
    for (let tick = 0; tick < 5; tick++) await flush()
    expect(listBucketObjects.mock.calls.at(-1)?.[1]).toMatchObject({ cursor: 'p2' })
    expect(options(root, 'Folder or file').map((option) => option.label)).toEqual(['All files in the bucket', 'a/', 'b/', 'Rows of one.tsv', 'Rows of two.csv'])
    expect(button('More entries')).toBeUndefined()
    app.unmount()
  })
})
