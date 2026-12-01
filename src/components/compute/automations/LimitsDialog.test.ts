import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { BLANK_LIMITS, READY_SETS } from '@/lib/automations/limits'
import { GIB, HOUR_MS } from './fields'

const Empty = defineComponent(() => () => null)
const Field = (tag: string) => defineComponent({
  props: { modelValue: [String, Number] },
  setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue }),
})
const Toggle = defineComponent({
  props: { modelValue: String, options: Array },
  setup: (props, { attrs }) => () => h('div', { ...attrs, 'data-set': props.modelValue }),
})
const Frame = defineComponent({
  props: { open: Boolean, primary: String, problem: String },
  emits: ['primary', 'update:open'],
  setup: (props, { slots, emit }) => () => (props.open
    ? h('section', [slots.default?.(), props.problem ? h('p', { 'data-problem': '' }, props.problem) : null, props.primary ? h('button', { onClick: () => emit('primary') }, props.primary) : null])
    : null),
})

const LimitsDialog = compileClientComponent(new URL('./LimitsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/OptionToggle.vue': moduleDefault(Toggle),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/lib/automations/limits': await import('@/lib/automations/limits'),
  './fields': await import('./fields'),
  './PartDialog.vue': moduleDefault(Frame),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const field = (root: HostNode, key: string) => nodes(root).find((node) => node.tag === 'input' && node.props.id === `limit-${key}`)!
const unit = (root: HostNode, label: string) => nodes(root).find((node) => node.tag === 'select' && node.props['aria-label'] === `Unit of ${label}`)!
const type = async (node: HostNode, value: string) => {
  ;(node.props['onUpdate:modelValue'] as (value: string) => void)(value)
  await flush()
}
const done = (root: HostNode) => nodes(root).find((node) => node.tag === 'button' && content(node) === 'Done')!

async function open(limits: Record<string, unknown>, editable = true) {
  const applied: unknown[] = []
  const closed: unknown[] = []
  const mounted = await mountApp(LimitsDialog, {
    props: { open: true, limits, effective: { per_day: 50 }, editable, onApply: (value: unknown) => applied.push(value), 'onUpdate:open': (value: unknown) => closed.push(value) },
  })
  await flush()
  return { ...mounted, applied, closed }
}

describe('the limits of a workflow that starts by itself', () => {
  it('shows each limit in the unit it was set in and hands back exact values', async () => {
    const dialog = await open({ ...BLANK_LIMITS, bytes_per_day: 2 * GIB * 1024, walltime_ms: 90 * 60_000, per_hour: 3 })
    expect(field(dialog.root, 'bytes_per_day').props.value).toBe(2)
    expect(unit(dialog.root, 'Data per day').props.value).toBe(String(GIB * 1024))
    expect(field(dialog.root, 'walltime_ms').props.value).toBe(90)
    expect(unit(dialog.root, 'Time per tool step').props.value).toBe(String(HOUR_MS / 60))
    expect(content(dialog.root)).toContain('Node default: 50 starts.')

    await type(field(dialog.root, 'per_day'), '12')
    await type(unit(dialog.root, 'Memory per tool step'), String(GIB * 1024))
    await type(field(dialog.root, 'ram_bytes'), '0.5')
    await type(field(dialog.root, 'per_hour'), '')
    ;(done(dialog.root).props.onClick as () => void)()
    await flush()

    expect(dialog.applied).toEqual([{ ...BLANK_LIMITS, bytes_per_day: 2 * GIB * 1024, walltime_ms: 90 * 60_000, per_hour: null, per_day: 12, ram_bytes: 512 * GIB }])
    expect(dialog.closed).toEqual([false])
    dialog.app.unmount()
  })

  it('names the ready set the limits match and fills a chosen one', async () => {
    const dialog = await open({ ...READY_SETS[0]!.limits })
    const toggle = () => nodes(dialog.root).find((node) => node.props['aria-label'] === 'Ready sets')!
    expect(toggle().props['data-set']).toBe('small')
    await type(field(dialog.root, 'per_day'), '21')
    expect(toggle().props['data-set']).toBe('own')
    expect(content(dialog.root)).toContain("Fill in only what should differ from the node's defaults.")

    ;(toggle().props['onUpdate:modelValue'] as (key: string) => void)('large')
    await flush()
    expect(toggle().props['data-set']).toBe('large')
    ;(done(dialog.root).props.onClick as () => void)()
    expect(dialog.applied).toEqual([READY_SETS[2]!.limits])
    dialog.app.unmount()
  })

  it('keeps a value the node refuses and says why only once Done was tried', async () => {
    const dialog = await open({ ...BLANK_LIMITS })
    await type(field(dialog.root, 'max_chain_depth'), '6')
    expect(nodes(dialog.root).some((node) => 'data-problem' in node.props)).toBe(false)
    ;(done(dialog.root).props.onClick as () => void)()
    await flush()
    expect(content(nodes(dialog.root).find((node) => 'data-problem' in node.props)!)).toBe('In a row may be at most 5 workflows.')
    expect(dialog.applied).toEqual([])
    expect(dialog.closed).toEqual([])
    dialog.app.unmount()
  })

  it('shows the limits to a person who may not change them, with no ready sets and no Done', async () => {
    const dialog = await open({ ...BLANK_LIMITS, per_day: 4 }, false)
    expect(nodes(dialog.root).some((node) => node.props['aria-label'] === 'Ready sets')).toBe(false)
    expect(done(dialog.root)).toBeUndefined()
    expect(field(dialog.root, 'per_day').props.value).toBe(4)
    dialog.app.unmount()
  })
})
