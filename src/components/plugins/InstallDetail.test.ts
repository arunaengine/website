import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { InstallView } from '@/lib/api/plugins'
import * as FormatCount from '@/lib/formatCount'
import * as Words from '@/lib/plugins/words'
import * as Utils from '@/lib/utils'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())) })
let finishRun: ((tone: string, text: string) => void) | null = null
const RunDialogStub = defineComponent({
  props: { removing: Boolean },
  emits: ['done'],
  setup: (props, { emit }) => {
    finishRun = (tone, text) => emit('done', tone, text)
    return () => h('i', { 'data-removing': props.removing })
  },
})
const Menu = defineComponent({
  props: { groups: Array },
  setup: (props) => () => h('nav', (props.groups as Array<Array<{ key: string }>>).flat().map((action) => h('i', { 'data-action': action.key }))),
})
const IconButtonStub = defineComponent({ props: { label: String }, setup: (props) => () => h('button', { 'data-icon-button': props.label }) })

const VIEW = {
  id: 'i1', plugin: 'ena-export', version: '1.0.0', digest: 'sha256:1', group: 'g1', account: 'acct-1', receiver: 'node-1', status: 'active',
  blocked_reason: null, paused: false, settings: null, granted_by: 'u1', revision: 2, active_since_ms: null, failed: null, webhook: null,
  summary: { title: 'ENA export', triggers: ['manual'] },
} as unknown as InstallView
// The install is the first read of the dialog, then its work and its runs; delivery answers nothing here.
let reads = 0
let answers: unknown[] = [VIEW]
const useLoaded = () => ({ value: shallowRef(answers[reads++ % 4] ?? null), state: ref('ready'), error: ref(''), reload: vi.fn() })

const Detail = compileClientComponent(new URL('./InstallDetail.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  ...Object.fromEntries(['Button', 'DetailDialog', 'Tabs', 'TabsContent', 'TabsList', 'TabsTrigger', 'Notice', 'EmptyState'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain(name === 'Notice' ? 'aside' : 'div'))])),
  ...Object.fromEntries(['ConfirmDialog', 'CopyButton', 'DetailList', 'ErrorPanel', 'FilterChips', 'ListPager', 'NodeLabel', 'SectionSkeleton'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Empty)])),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/ui/IconButton.vue': moduleDefault(IconButtonStub),
  './ActionMenu.vue': moduleDefault(Menu),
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
  it('offers Retry for a failed run, but not while the plugin is being removed', async () => {
    const run = { id: 'run-1', state: 'failed', trigger: 'manual', event: null, created_ms: 1, attempts: 1, message: null }
    for (const status of ['active', 'removing']) {
      answers = [{ ...VIEW, status }, [{ id: 'job-1', kind: 'copy', state: 'succeeded', target: null, created_ms: 1, run: 'run-1', waits_for: 'run-1' }], [run]]
      const { root, app } = await mountApp(Detail, { props: { open: true, installId: 'i1', group: 'g1', groupName: 'Reef group', line: '', actions: [], primary: null, refresh: 0 } })
      await flush()
      const offered = status === 'active'
      expect(nodes(root).some((node) => node.props['data-action'] === 'retry')).toBe(offered)
      expect(nodes(root).some((node) => node.props['data-icon-button'] === 'Retry')).toBe(offered)
      expect(content(root).includes('Retry that run, or skip the follow-up.')).toBe(offered)
      expect(nodes(root).find((node) => 'data-removing' in node.props)?.props['data-removing']).toBe(!offered)
      app.unmount()
    }
    answers = [VIEW]
  })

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
