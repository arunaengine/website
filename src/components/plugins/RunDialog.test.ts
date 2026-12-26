import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Words from '@/lib/plugins/words'
import * as Utils from '@/lib/utils'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())) })
const RUN = { id: 'run-1', state: 'failed', trigger: 'manual', started_by: 'u1', event: null, created_ms: 1, finished_ms: 2, attempts: 1, revision: 1, message: null, input: null, output: null, log: [] }

const Dialog = compileClientComponent(new URL('./RunDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Plain('i') }),
  ...Object.fromEntries(['CopyButton', 'DetailDialog', 'DetailList', 'ErrorPanel', 'Notice', 'SectionSkeleton', 'Spinner'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain('div'))])),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  './StatePill.vue': moduleDefault(Plain('span')),
  './usePlugins': { pluginClient: async () => ({}), useLoaded: () => ({ value: ref(RUN), state: ref('ready'), error: ref(''), reload: vi.fn() }), usePersonName: () => (id: string) => id },
  '@/composables/aruna/state': { sessionEpoch: ref(1) },
  '@/composables/useAruna': { useAruna: () => ({ getMetadataItem: vi.fn(), toMetadataDoc: vi.fn() }) },
  '@/lib/api/client': await import('@/lib/api/client'),
  '@/lib/api/plugins': { readRun: vi.fn(), resolveRun: vi.fn(), retryRun: vi.fn() },
  '@/lib/plugins/words': Words,
  '@/lib/utils': Utils,
})

it('offers Retry for a failed run, but not while the plugin is being removed', async () => {
  for (const removing of [false, true]) {
    const { root, app } = await mountApp(Dialog, { props: { open: true, installId: 'i1', runId: 'run-1', removing } })
    await flush()
    const labels = nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())
    expect(labels).toEqual(removing ? ['Close'] : ['Close', 'Retry'])
    app.unmount()
  }
})
