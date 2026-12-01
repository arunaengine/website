import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Distribution from '@/lib/distribution'
import { button, click, compileClientComponent, content, element, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Plain = defineComponent({ inheritAttrs: false, setup: (_, { attrs }) => () => h('div', attrs) })
const Toggle = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h('button', { 'data-switch': attrs['aria-label'], onClick: () => (attrs['onUpdate:checked'] as (value: boolean) => void)(!attrs.checked) }),
})
const settings = vi.fn(async () => false)

const component = compileClientComponent(new URL('./SettingsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Input.vue': moduleDefault(Plain),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/OptionToggle.vue': moduleDefault(Plain),
  '@/components/ui/Select.vue': moduleDefault(Plain),
  '@/components/ui/Switch.vue': moduleDefault(Toggle),
  '@/composables/useSetChanges': { useSetChanges: () => ({ busy: ref(false), failure: ref(null), settings }) },
  '@/lib/distribution': Distribution,
})

describe('settings dialog', () => {
  it('offers no Public switch, which no node acts on', async () => {
    const bucket: Distribution.DistributedBucket = { name: 'spire', preset: 'mirror', members: [], ranges: [] }
    const { root } = await mountApp(component, { props: { open: true, bucket } })

    expect(nodes(root).filter((node) => node.props['data-switch']).map((node) => node.props['data-switch'])).toEqual(['Search index'])
    expect(content(root)).not.toContain('Public')
  })

  it('keeps every reported setting the user did not touch when only the search index changes', async () => {
    const reported = { refresh_secs: 1_800, range_behaviour: 'fill_first' as const, search_index: false, public: true, split_objects: 250_000, split_bytes: 5_000_000 }
    const live = { setId: 's1', groupId: 'g1', pending: false, serving: true, conflicted: false, changesUnavailable: false, recommendedGrant: '', transfers: [], deletion: null, publicationsClosed: false, settings: reported }
    const bucket: Distribution.DistributedBucket = { name: 'spire', preset: 'mirror', members: [], ranges: [], live }
    const { root } = await mountApp(component, { props: { open: true, bucket } })

    expect(content(root)).not.toContain('does not report the current values')
    const refresh = element(root, (node) => node.props['aria-label'] === 'Refresh interval')
    expect(refresh.props['model-value'] ?? refresh.props.modelValue).toBe('1800')
    expect((refresh.props.options as Array<{ label: string }>).at(-1)?.label).toBe('Every 30\u00a0minutes')
    await click(element(root, (node) => node.props['data-switch'] === 'Search index'))
    await click(button(root, 'Save'))

    expect(settings).toHaveBeenCalledWith({ ...reported, search_index: true })
  })
})
