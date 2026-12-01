import * as VueRuntime from 'vue'
import { defineComponent, h, reactive } from 'vue'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import * as Grants from '@/lib/applets/grants'
import * as Utils from '@/lib/utils'
import type { GuestPolicy } from '@/lib/api/applets'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const SelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, options: { type: Array, default: () => [] } },
  setup: (props, { attrs }) => () => h('select', { ...attrs, value: props.modelValue, 'data-options': (props.options as Array<{ label: string }>).map((option) => option.label).join('|') }),
})

const Dialog = compileClientComponent(new URL('./GuestsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/lib/applets/grants': Grants,
  '@/lib/utils': Utils,
})

const GIB = 1024 ** 3
const select = (root: HostNode, label: string) => element(root, (node) => node.tag === 'select' && node.props['aria-label'] === label)

async function render(guests: GuestPolicy | null) {
  const saved: Array<{ policy: GuestPolicy; done: (error: string | null) => void }> = []
  const state = reactive({ open: false })
  const host = defineComponent(() => () => h(Dialog, { open: state.open, guests, busy: false, onSave: (policy: GuestPolicy, done: (error: string | null) => void) => saved.push({ policy, done }) }))
  const { root } = await mountApp(host)
  state.open = true
  await flush()
  return { root, saved }
}

describe('guest caps of an applet', () => {
  it('starts a new policy from the default caps and saves them as numbers', async () => {
    const { root, saved } = await render(null)

    expect(content(root)).toContain('Let guests send forms')
    expect(select(root, 'Largest file').props.value).toBe(String(GIB))
    await click(element(root, (node) => node.props['data-applet-guests-save'] !== undefined))
    expect(saved[0]!.policy).toEqual({ in_frames: false, cpu_cores: 2, ram_bytes: 4 * GIB, walltime_ms: 3_600_000, file_bytes: GIB, hourly: 5, daily: 20, expiry_days: 30 })
  })

  it('keeps a cap set elsewhere as a choice of its own', async () => {
    const guests = { in_frames: true, cpu_cores: 8, ram_bytes: 32 * GIB, walltime_ms: 3_600_000, file_bytes: 3 * GIB, hourly: 1, daily: 3, expiry_days: 14 }
    const { root, saved } = await render(guests)

    expect(content(root)).toContain('Caps for guests')
    expect(String(select(root, 'What one run may use').props['data-options']).split('|')).toHaveLength(4)
    expect(select(root, 'What one run may use').props.value).toBe('3')
    expect(select(root, 'How often each guest may send').props.value).toBe('3')
    expect(String(select(root, 'Files kept for').props['data-options'])).toContain('14 days')
    await click(element(root, (node) => node.props['data-applet-guests-save'] !== undefined))
    expect(saved[0]!.policy).toEqual(guests)
  })

  it('takes a picked size and shows why the node refused a save', async () => {
    const { root, saved } = await render(null)
    ;(select(root, 'What one run may use').props['onUpdate:modelValue'] as (value: string) => void)('0')
    await flush()
    await click(element(root, (node) => node.props['data-applet-guests-save'] !== undefined))

    expect(saved[0]!.policy).toMatchObject({ cpu_cores: 1, ram_bytes: 2 * GIB, walltime_ms: 900_000 })
    saved[0]!.done('Only a group admin may let guests in.')
    await flush()
    expect(content(root)).toContain('Only a group admin may let guests in.')
  })
})
