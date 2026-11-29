import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Tables from '@/lib/api/tables'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const Dialog = compileClientComponent(new URL('./CatalogDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent({ props: { value: String }, setup: (props) => () => h('button', { 'data-copy': props.value }) })),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/DetailList.vue': moduleDefault(defineComponent({ props: { items: Array }, setup: (props) => () => h('dl', (props.items as { label: string; value: string }[]).map((item) => `${item.label}: ${item.value}`).join('; ')) })),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/data/CreateCredentialDialog.vue': moduleDefault(Slotted('aside')),
  '@/composables/aruna/state': { nodeClient: () => ({ baseUrl: '//node2.example/prefix/api/v1', token: 't' }) },
  '@/composables/s3/endpoints': { endpointForNode: () => 'https://s3.node2.example' },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => `name-${id}`, localNodeId: ref('node-1'), isLocalNode: () => false }) },
  '@/lib/api/tables': Tables,
})

afterEach(() => vi.unstubAllGlobals())

describe('catalog connection', () => {
  it('names the catalog of the node that holds the bucket and tells DuckDB what the catalog cannot do', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://portal.test' } })
    const { root } = await mountApp(defineComponent(() => () => h(Dialog, { open: true, bucket: 'lake', nodeId: 'node-2' })))
    await flush()

    expect(content(root)).toContain('Catalog URI: https://node2.example/prefix/iceberg')
    const duckdb = nodes(root).map((node) => String(node.props['data-copy'] ?? '')).find((code) => code.startsWith('INSTALL httpfs')) ?? ''
    for (const flag of ["ACCESS_DELEGATION_MODE 'none'", 'STAGE_CREATE_TABLES false', 'SUPPORT_NESTED_NAMESPACES false', 'PURGE_REQUESTED false', 'DISABLE_MULTI_TABLE_COMMIT true', 'REMOVE_FILES_ON_DELETE false']) {
      expect(duckdb).toContain(flag)
    }
    expect(duckdb).toContain("ENDPOINT 'https://node2.example/prefix/iceberg'")
  })
})
