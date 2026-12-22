import * as VueRuntime from 'vue'
import { defineComponent, h, ref, shallowRef, watch } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { PluginView } from '@/lib/api/plugins'
import * as Rules from '@/lib/plugins/rules'

const api = { listPlugins: vi.fn() }
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

// The shared loader, reduced to what the registry relies on: a read per key, its state and its answer.
function useLoaded<T, K>(key: () => K | null, read: (key: K, client: unknown) => Promise<T>) {
  const state = ref('loading')
  const value = shallowRef<T | null>(null)
  const error = ref('')
  async function reload() {
    const asked = key()
    if (asked === null) return
    value.value = await read(asked, CLIENT)
    state.value = 'ready'
  }
  watch(() => JSON.stringify(key()), () => void reload(), { immediate: true })
  return { state, value, error, reload }
}

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const MenuStub = defineComponent({
  props: { name: String, groups: Array },
  emits: ['pick'],
  setup: (props, { emit }) => () => h('menu', (props.groups as Array<Array<{ key: string; label: string }>>).flat().map((action) =>
    h('button', { 'data-action': `${props.name}:${action.key}`, onClick: () => emit('pick', action.key) }, action.label))),
})
const shownVersions: PluginView[][] = []
const VersionsStub = defineComponent({
  props: { open: Boolean, versions: Array },
  setup: (props) => () => {
    if (props.open) shownVersions.push(props.versions as PluginView[])
    return null
  },
})

const Registry = compileClientComponent(new URL('./PluginRegistry.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('p')),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  './ActionMenu.vue': moduleDefault(MenuStub),
  './PublishDialog.vue': moduleDefault(Empty),
  './VersionsDialog.vue': moduleDefault(VersionsStub),
  './usePlugins': { useLoaded, usePersonName: () => (id: string) => id },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => null, loadFeatures: vi.fn() },
  '@/lib/api/plugins': api,
  '@/lib/plugins/rules': Rules,
  '@/lib/utils': await import('@/lib/utils'),
})

const plugin = (version: string, digest: string, at: number): PluginView => ({ name: 'fastq-check', version, title: 'FASTQ check', digest, size: 1, published_by: 'u1', published_at_ms: at })

function rowOf(root: HostNode): HostNode {
  return element(root, (node) => node.tag === 'tr' && node.props['data-plugin'] === 'fastq-check')
}

async function shown(plugins: PluginView[]) {
  api.listPlugins.mockResolvedValue(plugins)
  const mounted = await mountApp(Registry, { props: { mode: 'group', groupId: 'g1', groupName: 'Reef', group: '/r/g/g1', isAdmin: true, installed: [] } })
  for (let index = 0; index < 4; index++) await flush()
  return mounted
}

beforeEach(() => {
  vi.clearAllMocks()
  shownVersions.length = 0
})

describe('the latest version in the registry', () => {
  it('is the latest publication, as the node installs it, not the highest version number', async () => {
    const { root, app } = await shown([plugin('1.3.0', 'sha256:a3', 100), plugin('1.2.1', 'sha256:a2', 200), plugin('1.0.0', 'sha256:a1', 50)])
    const cells = nodes(rowOf(root)).filter((node) => node.tag === 'td').map(content)
    expect(cells[2]).toBe('1.2.1')
    await click(element(root, (node) => node.props['data-action'] === 'FASTQ check:details'))
    expect(shownVersions.at(-1)!.map((entry) => entry.version)).toEqual(['1.2.1', '1.3.0', '1.0.0'])
    app.unmount()
  })

  it('takes the larger digest when two versions were published at the same time', async () => {
    const { root, app } = await shown([plugin('2.0.0', 'sha256:0b', 100), plugin('1.9.0', 'sha256:9f', 100)])
    expect(nodes(rowOf(root)).filter((node) => node.tag === 'td').map(content)[2]).toBe('1.9.0')
    app.unmount()
  })
})
