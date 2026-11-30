import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'

// The deployment offers workflows, so the group's policy decides.
vi.mock('@/lib/config', async (actual) => ({ ...(await actual<object>()), featureEnabled: () => true }))

const route = { meta: {} as Record<string, unknown> }
const state = ref<{ state: string; reason: string } | null>({ state: 'off', reason: 'group' })
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Off = defineComponent(() => () => h('section', { 'data-feature-off': '' }, 'Off'))
const Notice = defineComponent({ props: { title: String }, setup: (props, { attrs, slots }) => () => h('aside', attrs, [props.title, slots.default?.()]) })

const Gate = compileClientComponent(new URL('./FeatureHidden.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => route, useRouter: () => ({ back: () => {} }) },
  '@lucide/vue': new Proxy({}, { get: () => Plain('i') }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Notice.vue': moduleDefault(Notice),
  '@/components/layout/FeatureOff.vue': moduleDefault(Off),
  '@/composables/aruna/state': { nodeInfo: ref(null) },
  '@/composables/usePortalFeatures': {
    usePortalFeatures: () => ({ hidden: () => false, olderHidden: () => false, stateOf: () => state.value, loadState: () => 'ready', reload: () => {}, setHidden: () => {} }),
  },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: () => 'Giessen main' }) },
  '@/lib/featurePolicy': { reasonWords: () => '' },
  '@/lib/features': await import('@/lib/features'),
})

async function render(meta: Record<string, unknown>) {
  route.meta = meta
  const Host = defineComponent(() => () => h(Gate, null, { default: () => h('main', { 'data-page': '' }, 'Run history') }))
  const mounted = await mountApp(Host)
  const text = content(mounted.root)
  const page = nodes(mounted.root).some((node) => node.props['data-page'] !== undefined)
  mounted.app.unmount()
  return { text, page }
}

describe('a page of a feature that is off for the group', () => {
  it('keeps a page of what already ran readable, and says nothing new can start', async () => {
    const shown = await render({ feature: 'workflows', readable: true })
    expect(shown.page).toBe(true)
    expect(shown.text).toContain('Nothing new can start.')
  })

  it('still closes a page that starts or edits something', async () => {
    const shown = await render({ feature: 'workflows' })
    expect(shown.page).toBe(false)
    expect(shown.text).toContain('Off')
  })
})
