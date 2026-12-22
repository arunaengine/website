import * as VueRuntime from 'vue'
import { computed, defineComponent, h, reactive, ref, shallowRef } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { newSpec, type FileSource } from '@/lib/applets/spec'
import * as Steps from '@/lib/applets/steps'
import { readTable, type FileTable } from '@/lib/applets/table'
import * as Utils from '@/lib/utils'
import * as Page from './page'
import type { BuilderChoices } from './choices'
import type { Builder } from './state'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const Fields = compileClientComponent(new URL('./DataFields.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/compute/workflows/BucketField.vue': moduleDefault(Plain('div')),
  '@/components/onboarding/KindSelectStep.vue': moduleDefault(Plain('div')),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/lib/utils': Utils,
  '@/lib/applets/steps': Steps,
  './page': Page,
})

const tableOf = (key: string) => readTable(`site,depth\n${key},1.5\n`, key) as FileTable

// A builder whose file reads the test answers by hand, in any order.
function setup() {
  const draft = reactive({ spec: { ...newSpec(), kind: 'table' as const, source: { type: 'file' as const, bucket: 'reef', key: 'old.csv', node: null } }, name: '', slug: '', dataset: Steps.NEW_DATASET, node: null, slugTyped: false })
  const table = shallowRef<FileTable | null>(tableOf('old.csv'))
  const reads = new Map<string, (table: FileTable) => void>()
  const builder = {
    draft,
    table,
    readState: ref('ready'),
    readError: ref(null),
    readFile: (source: FileSource) => new Promise<FileTable>((done) => reads.set(source.key, done)),
    keepTable: (read: FileTable) => (table.value = read),
    apply: (next: { spec?: typeof draft.spec }) => {
      if (next.spec) draft.spec = next.spec
    },
  } as unknown as Builder
  const choices = {
    nodeOf: () => null,
    find: async () => null,
    listFiles: async () => ({ files: [{ key: 'a.csv', size: 20 }, { key: 'b.csv', size: 20 }], truncated: false }),
    remember: () => undefined,
    hosts: ref([]),
    bucketState: ref('loading'),
    buckets: ref([]),
    startersState: ref('loading'),
    starters: ref([]),
    datasetState: ref('loading'),
    writable: ref([]),
    mayCreateDataset: ref(false),
    workflowName: () => null,
    datasetName: () => null,
  } as unknown as BuilderChoices
  const host = defineComponent(() => {
    Page.provideBuilderPage(builder, choices, ref('g1'), computed(() => 'Reef group'))
    return () => h(Fields)
  })
  return { draft, table, reads, host }
}

const pick = async (root: HostNode, key: string) => {
  ;(element(root, (node) => node.props['data-builder-file'] !== undefined).props['onUpdate:modelValue'] as (value: string) => void)(key)
  await flush()
}

describe('the data part of the applet builder', () => {
  it('keeps the later file when the read of an earlier pick answers last', async () => {
    const { draft, table, reads, host } = setup()
    const { root, app } = await mountApp(host)

    await pick(root, 'a.csv')
    await pick(root, 'b.csv')
    reads.get('b.csv')!(tableOf('b.csv'))
    await flush()
    expect(draft.spec.source).toMatchObject({ bucket: 'reef', key: 'b.csv' })

    reads.get('a.csv')!(tableOf('a.csv'))
    await flush()
    expect(draft.spec.source).toMatchObject({ bucket: 'reef', key: 'b.csv' })
    expect(table.value?.columns.length).toBe(2)
    expect(table.value?.rows[0]?.[0]).toBe('b.csv')
    expect(nodes(root).some((node) => node.props.role === 'alert')).toBe(false)
    app.unmount()
  })
})
