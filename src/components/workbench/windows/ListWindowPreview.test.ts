import * as VueRuntime from 'vue'
import { computed, defineComponent, h, inject, onMounted, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { click, compileClientComponent, element, flush, moduleDefault, mountApp } from '@/test/clientRender'
import { checkModel, evaluate, parseExpression, type Fields, type Row } from '../expression'
import { namingOf } from '../sources'

const S3_SOURCE = Symbol('s3')
const referenceForNode = vi.fn(async (nodeId: string | null, groupId: string) => ({ nodeId: nodeId ?? 'local', groupId, accessKeyId: 'k1' }))
const getObjectText = vi.fn(async (_bucket: string, _key: string, _nodeId?: string | null, _versionId?: string, reference?: unknown) => {
  if (!reference) throw new Error('No valid S3 session is available for this node and group.')
  return 'hello'
})
const baseStorage = { activeSession: ref(null), headObject: vi.fn(), getObjectText, getObjectBlob: vi.fn(), downloadUrl: vi.fn() }

const previewError = ref<string | null>(null)
const PreviewStub = defineComponent({
  props: { bucket: String, objectKey: String, nodeId: String },
  setup(props) {
    const storage = inject<typeof baseStorage>(S3_SOURCE, baseStorage)
    onMounted(async () => {
      previewError.value = null
      try {
        await storage.getObjectText(props.bucket!, props.objectKey!, props.nodeId)
      } catch (err) {
        previewError.value = err instanceof Error ? err.message : String(err)
      }
    })
    return () => h('div', { 'data-preview': '' })
  },
})
const ItemStub = defineComponent({
  props: { thing: Object },
  emits: ['preview'],
  setup: (props, { emit }) => () => h('li', [h('button', { 'data-open-file': '', onClick: () => emit('preview', props.thing) }, 'Open')]),
})
const Empty = defineComponent(() => () => null)

const FIELDS: Fields = { name: 'text', folder: 'text', type: 'text', size: 'bytes', changed: 'date' }
const fileRow: Row = { name: 'out.txt', folder: 'lab/results/', type: 'txt', size: 5, changed: null }
const fileThing = { kind: 'file' as const, bucket: 'lab', key: 'results/out.txt', nodeId: 'n2' }
const model = computed(() => checkModel(parseExpression("select * from 'lab/results/'"), FIELDS, 'lab/results/'))
const view = {
  naming: computed(() => namingOf('lab/results/', 'Lab')),
  checked: model,
  fields: computed(() => FIELDS),
  missing: ref<string[]>([]),
  note: ref<string | null>(null),
  stage: computed(() => ({ stage: 'shown', result: evaluate(model.value, [fileRow], FIELDS), partial: false })),
}
const win = { natural: ref<number | null>(null), fallback: ref(''), focused: ref(true), subtitle: ref<string | null>(null), spec: computed(() => ({ id: 'w1', settings: { expr: "select * from 'lab/results/'" } })), setSettings: vi.fn(), groupId: ref('g1') }
const elementWindow = { win, view, settings: computed(() => ({ expr: "select * from 'lab/results/'" })), panel: ref(false), change: vi.fn() }

const ListWindow = compileClientComponent(new URL('./ListWindow.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRouter: () => ({ push: vi.fn() }) },
  '@vueuse/core': { useMediaQuery: () => ref(true) },
  '@/components/ui/FilterChips.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Empty),
  '@/components/compute/TaskDetailPanel.vue': moduleDefault(Empty),
  '@/components/preview/PreviewPane.vue': moduleDefault(PreviewStub),
  '@/composables/aruna/state': { nodeClientReady: vi.fn(), sessionEpoch: ref(1) },
  '@/composables/useAruna': { useAruna: () => ({ metadataAtPath: vi.fn(), getRun: vi.fn() }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ targets: ref([]) }) },
  '@/composables/useS3': { S3_SOURCE, useS3: () => baseStorage },
  '@/composables/s3/session': { referenceForContext: vi.fn(() => null), referenceForNode, sessionForReference: vi.fn(() => null) },
  '@/lib/api/workflows': { getWorkflowRunSnapshot: vi.fn() },
  '@/lib/automations/listing': await import('@/lib/automations/listing'),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '../element': { replacing: (a: unknown, b: unknown) => b, useElementWindow: () => elementWindow },
  '../expression': await import('../expression'),
  '../elements/list': await import('../elements/list'),
  '../elements/fit': await import('../elements/fit'),
  '../measure': { naturalHeight: () => null, useBoxSize: () => ({ width: ref(300), height: ref(400) }) },
  '../sources': { thingOf: () => fileThing, useSourceRows: () => ({ rows: computed(() => [fileRow]) }) },
  '../elements/ElementTools.vue': moduleDefault(Empty),
  '../elements/StageNote.vue': moduleDefault(Empty),
  '../ListItem.vue': moduleDefault(ItemStub),
})

it('provides a scoped S3 session when previewing a file from a Desk List window', async () => {
  const { root, app } = await mountApp(ListWindow)
  await click(element(root, (node) => 'data-open-file' in node.props))
  await flush()
  expect(previewError.value).toBeNull()
  expect(referenceForNode).toHaveBeenCalledWith('n2', 'g1')
  app.unmount()
})
