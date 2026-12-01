import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { PluginView } from '@/lib/api/plugins'
import * as Words from '@/lib/plugins/words'
import * as PagedList from '@/composables/usePagedList'
import * as Utils from '@/lib/utils'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())) })
const Pager = defineComponent({
  props: { page: Number, pageSize: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { 'data-pager-next': '', onClick: () => emit('update:page', (props.page ?? 1) + 1) })]),
})

const Dialog = compileClientComponent(new URL('./VersionsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/DetailDialog.vue': moduleDefault(Plain('section')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  './SummaryView.vue': moduleDefault(Empty),
  './usePlugins': { useLoaded: () => ({ value: ref(null), state: ref('ready'), error: ref('') }), usePersonName: () => (id: string) => id },
  '@/composables/usePagedList': PagedList,
  '@/lib/api/plugins': { previewInstall: async () => null },
  '@/lib/api/client': { ApiError: class extends Error {} },
  '@/lib/plugins/words': Words,
  '@/lib/utils': Utils,
})

const version = (index: number) => ({ name: 'ena-export', title: 'ENA export', version: `1.${index}.0`, digest: `sha256:${String(index).padStart(64, '0')}`, size: 1024, published_by: 'u1', published_at_ms: 1_700_000_000_000 + index }) as unknown as PluginView
const rows = (root: HostNode) => nodes(root).filter((node) => node.props['data-plugin-version'] !== undefined)

async function shown(count: number) {
  const state = reactive({ versions: Array.from({ length: count }, (_, index) => version(count - index)) })
  const host = defineComponent(() => () => h(Dialog, { open: true, versions: state.versions, mayCheck: false, canInstall: false }))
  return { ...(await mountApp(host)), state }
}

describe('the versions of a plugin', () => {
  it('pages more than ten versions with the Data-style pager', async () => {
    const { root, app } = await shown(23)
    expect(rows(root)).toHaveLength(10)
    const pager = nodes(root).find((node) => node.props['data-pager'] === 23)!
    const next = nodes(pager).find((node) => node.props['data-pager-next'] !== undefined)!
    await (next.props.onClick as () => void)()
    await flush()
    expect(rows(root)).toHaveLength(10)
    expect(content(rows(root)[0]!)).toContain('1.13.0')
    await (next.props.onClick as () => void)()
    await flush()
    expect(rows(root).map((row) => content(row))).toEqual([expect.stringContaining('1.3.0'), expect.stringContaining('1.2.0'), expect.stringContaining('1.1.0')])
    app.unmount()
  })

  it('shows ten versions or fewer without a pager', async () => {
    const { root, app } = await shown(10)
    expect(rows(root)).toHaveLength(10)
    expect(nodes(root).some((node) => node.props['data-pager'] !== undefined)).toBe(false)
    app.unmount()
  })
})
