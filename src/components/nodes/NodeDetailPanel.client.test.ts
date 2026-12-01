import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import * as NodeDisplay from './node-display'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { InfoResponse, RealmNodeInfo } from '@/lib/api'

const Empty = defineComponent(() => () => null)
// An editor with its own draft, as the real one keeps what was typed.
const EditStub = defineComponent({
  props: { name: String },
  setup: (props) => {
    const draft = ref('')
    return () => h('span', [h('button', { onClick: () => (draft.value = `draft of ${props.name}`) }, 'Type'), `draft: ${draft.value}`])
  },
})

// Names the portal source the details would use for a node that names no portal version.
const DetailsStub = defineComponent({
  props: { remote: Boolean },
  setup: (props) => () => h('span', props.remote ? 'version from the node only' : 'version of this portal'),
})

const NodeDetailPanel = compileClientComponent(new URL('./NodeDetailPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Empty),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  './LocalNodeDetails.vue': moduleDefault(DetailsStub),
  './NodeNameEdit.vue': moduleDefault(EditStub),
  './node-display': NodeDisplay,
  './node-probe': { nodeApiBase: () => null },
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const node = (node_id: string, display_name: string): RealmNodeInfo =>
  ({ node_id, kind: 'server', configured: true, present: true, connection_status: 'connected', display_name, placement: null, info: null }) as RealmNodeInfo

describe('node details rename', () => {
  it('starts a fresh editor when the details switch to another node', async () => {
    const shown = ref(node('a', 'Node A'))
    const Host = defineComponent(() => () => h(NodeDetailPanel, { node: shown.value, rename: async () => {} }))
    const mounted = await mountApp(Host)

    await click(button(mounted.root, 'Type'))
    expect(content(mounted.root)).toContain('draft: draft of Node A')

    shown.value = node('b', 'Node B')
    await flush()
    expect(content(mounted.root)).not.toContain('draft of Node A')
    mounted.app.unmount()
  })
})

describe('node details portal version', () => {
  it.each([
    [true, 'version of this portal'],
    [false, 'version from the node only'],
  ])('takes this portal version only for the local node (local %s)', async (isLocal, shown) => {
    const probe = { state: 'ok' as const, info: { node: { status: 'ok' } } as InfoResponse, usage: null }
    const mounted = await mountApp(defineComponent(() => () => h(NodeDetailPanel, { node: node('a', 'Node A'), isLocal, probe })))
    expect(content(mounted.root)).toContain(shown)
    mounted.app.unmount()
  })
})
