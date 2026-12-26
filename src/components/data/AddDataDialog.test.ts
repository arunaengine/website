import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const listGroupConnectors = vi.fn(async () => ({ connectors: [] }))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ myGroups: ref([{ id: 'g1', name: 'Reef' }]), listGroupConnectors }) }))

const Pass = defineComponent((_, { slots }) => () => h('div', [slots.default?.(), slots.dialogs?.()]))
const OnNode = (name: string) => moduleDefault(defineComponent({ props: { nodeId: String }, setup: (props) => () => h('p', `${name} on ${props.nodeId}`) }))
const Dialog = compileClientComponent(new URL('./AddDataDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries(['Tabs', 'TabsList', 'TabsTrigger', 'TabsContent'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Pass)])),
  ...Object.fromEntries(['UploadTab', 'DatabasesTab', 'OtherBucketsTab'].map((name) => [`@/components/data/add/${name}.vue`, moduleDefault(Pass)])),
  '@/components/data/add/AddDataShell.vue': moduleDefault(Pass),
  '@/components/distributed/StorageFeatureLink.vue': moduleDefault(Pass),
  '@/components/groups/ConnectorDialog.vue': OnNode('register'),
  '@/components/data/add/ConnectorTab.vue': OnNode('browse'),
  '@/components/data/add/ListImportTab.vue': moduleDefault(defineComponent({ props: { nodeId: String, groupId: String }, setup: (props) => () => h('p', `list on ${props.nodeId} for ${props.groupId}`) })),
  '@/components/data/add/useConnectorSource': await import('@/components/data/add/useConnectorSource'),
  '@/components/data/add/useOtherBuckets': { useOtherBuckets: () => ({}) },
  '@/composables/useBuilderBasket': { useBuilderBasket: () => ({ rows: ref([]) }) },
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
})

it('finds, browses and registers connectors on the node that holds the bucket', async () => {
  const { root, app } = await mountApp(Dialog, { props: { open: true, bucket: 'reads', nodeId: 'node-2', prefix: '', groupId: 'g1' } })
  await flush()
  expect(new Set(listGroupConnectors.mock.calls.map((call) => (call as unknown[]).join()))).toEqual(new Set(['g1,node-2']))
  for (const part of ['register', 'browse', 'list']) expect(content(root)).toContain(`${part} on node-2`)
  expect(content(root)).toContain('list on node-2 for g1')
  app.unmount()
})
