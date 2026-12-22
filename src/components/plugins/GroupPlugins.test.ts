import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref, shallowRef, watch } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import type { InstallView, PluginView } from '@/lib/api/plugins'
import * as Rules from '@/lib/plugins/rules'
import * as Words from '@/lib/plugins/words'

const route = reactive<{ query: Record<string, string> }>({ query: {} })
const replace = vi.fn(async (to: { query: Record<string, string> }) => {
  route.query = to.query
})
const api = {
  listInstalls: vi.fn(),
  listPlugins: vi.fn(),
  listRuns: vi.fn(),
  pauseInstall: vi.fn(async () => ({})),
  removeInstall: vi.fn(async () => ({})),
  resumeInstall: vi.fn(async () => ({})),
}
const sessionEpoch = ref(1)
let feature: { state: string; reason?: string } | null = null
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

// The shared loader, reduced to what the tab relies on: a read per key, its state and its answer.
function useLoaded<T, K>(key: () => K | null, read: (key: K, client: unknown) => Promise<T>) {
  const state = ref('loading')
  const value = shallowRef<T | null>(null)
  const error = ref('')
  async function reload() {
    const asked = key()
    if (asked === null) return
    state.value = 'loading'
    try {
      value.value = await read(asked, CLIENT)
      state.value = 'ready'
    } catch (cause) {
      value.value = null
      error.value = (cause as Error).message
      state.value = 'error'
    }
  }
  watch(() => JSON.stringify(key()), () => void reload(), { immediate: true })
  return { state, value, error, reload }
}

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const titled = (tag: string) => defineComponent({ props: { title: String, description: String, message: String }, setup: (props, { slots }) => () => h(tag, [props.title, props.description, props.message, slots.default?.(), slots.actions?.()].filter(Boolean)) })
const MenuStub = defineComponent({
  props: { name: String, groups: Array },
  emits: ['pick'],
  setup: (props, { emit }) => () => h('menu', (props.groups as Array<Array<{ key: string; label: string }>>).flat().map((action) =>
    h('button', { 'data-action': `${props.name}:${action.key}`, onClick: () => emit('pick', action.key) }, action.label))),
})
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', [props.title, h('button', { onClick: () => emit('confirm') }, 'Confirm remove')]) : null),
})
const installDialogs: Array<Record<string, unknown>> = []
const InstallDialogStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => {
  installDialogs.push(attrs)
  return attrs.open ? h('aside', `install dialog for ${attrs.pick ?? 'any'}`) : null
} })

const GroupPlugins = compileClientComponent(new URL('./GroupPlugins.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => route, useRouter: () => ({ replace }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/EmptyState.vue': moduleDefault(titled('div')),
  '@/components/ui/ErrorPanel.vue': moduleDefault(titled('p')),
  '@/components/ui/FilterChips.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(titled('div')),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  './ActionMenu.vue': moduleDefault(MenuStub),
  './ChangeDialog.vue': moduleDefault(Empty),
  './InstallDetail.vue': moduleDefault(Empty),
  './InstallDialog.vue': moduleDefault(InstallDialogStub),
  './PluginRegistry.vue': moduleDefault(defineComponent(() => () => h('p', 'published plugins'))),
  './PluginReview.vue': moduleDefault(Empty),
  './RunNowDialog.vue': moduleDefault(Empty),
  './StatePill.vue': moduleDefault(defineComponent({ props: { word: Object }, setup: (props) => () => h('span', (props.word as { label: string }).label) })),
  './usePlugins': { pluginClient: async () => CLIENT, useLoaded },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => (feature ? { features: { plugins: feature } } : null), loadFeatures: vi.fn() },
  '@/composables/aruna/state': { sessionEpoch },
  '@/composables/useRouteTab': { useRouteTab: () => ref('installed') },
  '@/lib/api/plugins': api,
  '@/lib/plugins/rules': Rules,
  '@/lib/plugins/words': Words,
})

const plugin = (name: string, version: string): PluginView => ({ name, version, title: null, digest: `sha256:${name}${version}`, size: 1, published_by: 'u1', published_at_ms: 1 })
function install(id: string, name: string, status: string, extra: Partial<InstallView> = {}): InstallView {
  return {
    id, plugin: name, version: '1.0.0', digest: 'sha256:x', group: 'r/g/g1', account: 'acc', receiver: 'n1', status, blocked_reason: null, paused: status === 'paused', settings: null, granted_by: 'u1',
    summary: { id, plugin: name, title: `${name} title`, version: '1.0.0', digest: 'sha256:x', group: 'r/g/g1', permissions: [], connections: [], triggers: ['manual'], secrets: [], warnings: [], tasks: [] },
    ...extra,
  } as InstallView
}

function rowOf(root: HostNode, name: string): string {
  return content(element(root, (node) => node.tag === 'tr' && node.props['data-install'] === name))
}

async function shown(isAdmin = true) {
  const mounted = await mountApp(GroupPlugins, { props: { groupId: 'g1', groupName: 'Reef', realmId: 'r', isAdmin } })
  await flush()
  return mounted
}

beforeEach(() => {
  vi.clearAllMocks()
  route.query = {}
  feature = null
  installDialogs.length = 0
  sessionEpoch.value = 1
  api.listPlugins.mockResolvedValue([plugin('fastq-check', '1.0.0'), plugin('fastq-check', '1.3.0'), plugin('plate-reader', '0.1.0')])
  api.listInstalls.mockResolvedValue([install('i1', 'fastq-check', 'active'), install('i2', 'plate-reader', 'paused')])
  api.listRuns.mockImplementation(async (id: string) => (id === 'i1' ? [{ state: 'needs-attention' }, { state: 'done' }] : Promise.reject(new Error('down'))))
})

describe('the plugins of a group', () => {
  it('lists the installs with their state, a newer version and the runs to check', async () => {
    const { root, app } = await shown()
    expect(api.listInstalls).toHaveBeenCalledWith('g1', CLIENT)
    expect(rowOf(root, 'fastq-check')).toContain('Version 1.3.0 is published.')
    expect(rowOf(root, 'fastq-check')).toContain('Active')
    expect(rowOf(root, 'fastq-check')).toContain('1')
    expect(rowOf(root, 'plate-reader')).toContain('Paused by admin. Runs and incoming hooks blocked')
    expect(rowOf(root, 'plate-reader')).toContain('Unknown')
    expect(nodes(root).filter((node) => String(node.props['data-action'] ?? '').startsWith('fastq-check title:')).map((node) => content(node))).toEqual(['Run now', 'Pause', 'Change rights', 'Update to 1.3.0', 'Remove'])
    expect(nodes(root).filter((node) => String(node.props['data-action'] ?? '').startsWith('plate-reader title:')).map((node) => content(node))).toEqual(['Resume', 'Change rights', 'Remove'])
    app.unmount()
  })

  it('pauses an install, says so and reads the list again', async () => {
    const { root, app } = await shown()
    await click(element(root, (node) => node.props['data-action'] === 'fastq-check title:pause'))
    await flush()
    expect(api.pauseInstall).toHaveBeenCalledWith('i1', CLIENT)
    expect(content(root)).toContain('Paused fastq-check title. It keeps its account and rights.')
    expect(api.listInstalls).toHaveBeenCalledTimes(2)
    app.unmount()
  })

  it('says a change was not confirmed when the node gives no answer', async () => {
    api.resumeInstall.mockRejectedValue(new ApiError(502, 'relay failed', 'relay_failed'))
    const { root, app } = await shown()
    await click(element(root, (node) => node.props['data-action'] === 'plate-reader title:resume'))
    await flush()
    expect(content(root)).toContain('The node did not confirm the change of plate-reader title.')
    app.unmount()
  })

  it('removes an install only after the confirm', async () => {
    const { root, app } = await shown()
    await click(element(root, (node) => node.props['data-action'] === 'plate-reader title:remove'))
    expect(api.removeInstall).not.toHaveBeenCalled()
    expect(content(root)).toContain('Remove plate-reader title')
    await click(button(root, 'Confirm remove'))
    await flush()
    expect(api.removeInstall).toHaveBeenCalledWith('i2', CLIENT)
    expect(content(root)).toContain('Removed plate-reader title.')
    app.unmount()
  })

  it('opens the install of the plugin the address names, once, for an admin', async () => {
    api.listInstalls.mockResolvedValue([install('i1', 'fastq-check', 'active')])
    route.query = { tab: 'plugins', add: 'plate-reader' }
    const { root, app } = await shown()
    expect(content(root)).toContain('install dialog for plate-reader')
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'plugins' } })
    app.unmount()
  })

  it('reads no installs for a member and says who may see them', async () => {
    const { root, app } = await shown(false)
    expect(api.listInstalls).not.toHaveBeenCalled()
    expect(content(root)).toContain('Group admins only')
    app.unmount()
  })

  it('offers nothing while plugins are off for the group', async () => {
    feature = { state: 'off', reason: 'group' }
    const { root, app } = await shown()
    expect(content(root)).toContain('Plugins are turned off for Reef.')
    expect(() => button(root, 'Install plugin')).toThrow()
    app.unmount()
  })

  it('says the installs are not known when they cannot be read', async () => {
    api.listInstalls.mockRejectedValue(new Error('The node did not answer.'))
    const { root, app } = await shown()
    expect(content(root)).toContain('Plugins unavailable for Reef. The node did not answer.')
    expect(content(root)).not.toContain('No plugins in Reef yet')
    app.unmount()
  })
})
