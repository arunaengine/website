import * as VueRuntime from 'vue'
import { defineComponent, h, reactive } from 'vue'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as EntityTypes from '@/lib/profiles/entityTypes'
import * as Labels from '@/lib/profiles/labels'
import * as Uri from '@/lib/profiles/uri'
import * as Builder from './useProfileBuilder'
import { draftEntity, draftProperty } from './useProfileBuilder'

const EmptyStub = defineComponent(() => () => null)
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  setup: (props, { attrs }) => () => h('select', { ...attrs, value: props.modelValue }),
})
// Renders the tooltip text so a test can read what the control explains.
const TooltipStub = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('div', [h('span', props.label), slots.default?.()]),
})

const PropertyRuleRow = compileClientComponent(new URL('./PropertyRuleRow.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Tooltip.vue': moduleDefault(TooltipStub),
  './PropertyRuleCard.vue': moduleDefault(EmptyStub),
  '@/lib/profiles/labels': Labels,
  '@/lib/profiles/entityTypes': EntityTypes,
  '@/lib/profiles/uri': Uri,
  './useProfileBuilder': Builder,
})

describe('PropertyRuleRow', () => {
  it('explains what the obligation control decides', async () => {
    const entity = draftEntity({ type: 'http://schema.org/Dataset', label: 'Root dataset' })
    const property = draftProperty({ label: 'Creator', propertyUri: 'http://schema.org/creator', valueName: 'creator' })
    entity.properties = [property]
    const builder = reactive({ entities: [entity], highlightPropertyUid: null })
    const mounted = await mountApp(PropertyRuleRow, {
      props: { builder, entity, property, index: 0, total: 1 },
    })

    expect(content(mounted.root)).toContain(Labels.OBLIGATION_HELP)
    expect(element(mounted.root, (node) => node.props['data-tour'] === 'profile-obligation')).toBeDefined()
    mounted.app.unmount()
  })

  async function mountRow(index: number, lock?: 'full') {
    const entity = draftEntity({ type: 'http://schema.org/Dataset', label: 'Root dataset' })
    const properties = ['Name', 'Creator', 'License'].map((label) => draftProperty({ label, propertyUri: `http://schema.org/${label.toLowerCase()}`, valueName: label.toLowerCase(), lock }))
    entity.properties = properties
    const moves: number[] = []
    const mounted = await mountApp(defineComponent(() => () => h(PropertyRuleRow, {
      builder: reactive({ entities: [entity], highlightPropertyUid: null }), entity, property: properties[index], index, total: 3, onMove: (to: number) => moves.push(to),
    })))
    return { ...mounted, moves }
  }
  const buttons = (root: Parameters<typeof content>[0]) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())

  it('moves with the arrow keys on the grip, within the list only', async () => {
    const first = await mountRow(0)
    const grip = element(first.root, (node) => node.props['aria-label'] === 'Move Name')
    const press = (key: string) => (grip.props.onKeydown as (event: unknown) => void | Promise<void>)({ key, preventDefault: () => {} })
    await press('ArrowUp')
    await press('ArrowDown')
    expect(first.moves).toEqual([1])
    first.app.unmount()
  })

  it('keeps move and remove in the open row and shows a fixed level as text', async () => {
    const row = await mountRow(1)
    expect(buttons(row.root)).not.toContain('Move up')
    await click(element(row.root, (node) => node.props['aria-label'] === 'Edit details'))
    expect(buttons(row.root)).toEqual(expect.arrayContaining(['Move up', 'Move down', 'Remove']))
    await click(element(row.root, (node) => node.tag === 'button' && content(node).trim() === 'Move down'))
    expect(row.moves).toEqual([2])
    row.app.unmount()

    const fixed = await mountRow(0, 'full')
    expect(nodes(fixed.root).some((node) => node.tag === 'select')).toBe(false)
    expect(content(element(fixed.root, (node) => node.props['data-tour'] === 'profile-obligation'))).toContain(Labels.PROFILE_OBLIGATION_LABELS[draftProperty({}).obligation].label)
    await click(element(fixed.root, (node) => node.props['aria-label'] === 'Edit details'))
    expect(buttons(fixed.root)).not.toContain('Remove')
    fixed.app.unmount()
  })
})
