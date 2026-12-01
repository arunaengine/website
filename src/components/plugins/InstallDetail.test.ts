import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { InstallView } from '@/lib/api/plugins'
import * as FormatCount from '@/lib/formatCount'
import * as Words from '@/lib/plugins/words'
import * as Utils from '@/lib/utils'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())) })
let finishRun: ((tone: string, text: string) => void) | null = null
const RunDialogStub = defineComponent({
  emits: ['done'],
  setup: (_, { emit }) => {
    finishRun = (tone, text) => emit('done', tone, text)
    return () => null
  },
})

const VIEW = {
  id: 'i1', plugin: 'ena-export', version: '1.0.0', digest: 'sha256:1', group: 'g1', account: 'acct-1', receiver: 'node-1', status: 'active',
  blocked_reason: null, paused: false, settings: null, granted_by: 'u1', revision: 2, active_since_ms: null, failed: null, webhook: null,
  summary: { title: 'ENA export', triggers: ['manual'] },
} as unknown as InstallView
// The install is the first read of the dialog; runs, work and delivery answer nothing here.
let reads = 0
const useLoaded = () => ({ value: shallowRef(reads++ % 4 === 0 ? VIEW : null), state: ref('ready'), error: ref(''), reload: vi.fn() })

const Detail = compileClientComponent(new URL('./InstallDetail.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  ...Object.fromEntries(['Button', 'DetailDialog', 'Tabs', 'TabsContent', 'TabsList', 'TabsTrigger', 'Notice', 'EmptyState'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain(name === 'Notice' ? 'aside' : 'div'))])),
  ...Object.fromEntries(['ConfirmDialog', 'CopyButton', 'DetailList', 'ErrorPanel', 'FilterChips', 'IconButton', 'ListPager', 'NodeLabel', 'SectionSkeleton'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Empty)])),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  './ActionMenu.vue': moduleDefault(Empty),
  './RunDialog.vue': moduleDefault(RunDialogStub),
  './StatePill.vue': moduleDefault(Empty),
  './SummaryView.vue': moduleDefault(Empty),
  './usePlugins': { pluginClient: async () => ({}), useLoaded, usePersonName: () => (id: string) => id },
  '@/composables/aruna/state': { sessionEpoch: ref(1) },
  '@/composables/useRouteTab': { useRouteTab: () => ref('runs') },
  '@/lib/api/plugins': { dropJob: vi.fn(), getDelivery: vi.fn(), getInstall: vi.fn(), listRuns: vi.fn(), listWork: vi.fn(), retryRun: vi.fn() },
  '@/lib/formatCount': FormatCount,
  '@/lib/plugins/rules': { belowGroup: (path: string) => path },
  '@/lib/plugins/words': Words,
  '@/lib/utils': Utils,
})

describe('the detail of an installed plugin', () => {
  it('drops the note of one install when another install opens', async () => {
    const props = reactive({ open: true, installId: 'i1', group: 'g1', groupName: 'Reef group', line: '', actions: [], primary: null, refresh: 0 })
    const host = defineComponent(() => () => h(Detail, props))
    const { root, app } = await mountApp(host)
    finishRun!('success', 'The run was resolved.')
    await flush()
    expect(content(root)).toContain('The run was resolved.')

    props.installId = 'i2'
    await flush()
    expect(content(root)).not.toContain('The run was resolved.')
    app.unmount()
  })
})
