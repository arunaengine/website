import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Automations from '@/lib/api/automations'
import { ApiError } from '@/lib/api/client'
import type { Automation } from '@/lib/api/automations'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', slots.default?.()) : null),
})
const changeAutomation = vi.fn()
const spec = { triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, stages: [], scope: { limits: {} } }
const waiting = {
  automation_id: 'a1', group_id: 'g1', name: 'Nightly', description: '', host_node: 'n3', lifecycle: 'waiting_for_approval', pause_reason: null,
  spec, pending: { spec, requested_by: 'u1', requested_at: '2026-11-28T10:00:00Z' }, approved_by: null, revision: 2, workflow_id: null,
} as unknown as Automation

const Review = compileClientComponent(new URL('./ReviewDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries(['Button', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Plain('div'))])),
  '@/components/ui/Dialog.vue': moduleDefault(Dialog),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://n3.test/api/v1' }) },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/lib/api/automations': { ...Automations, changeAutomation, getAutomationDiff: async () => ({ changes: [] }) },
  '@/lib/automations/refusals': await import('@/lib/automations/refusals'),
  '@/lib/automations/rights': await import('@/lib/automations/rights'),
  '@/lib/automations/states': await import('@/lib/automations/states'),
  '@/lib/utils': await import('@/lib/utils'),
  './ChangeList.vue': moduleDefault(Empty),
  '@/components/compute/starts/names': { useStartNames: () => ({ names: { workflow: () => null }, want: vi.fn(async () => {}) }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const settle = async () => {
  for (let index = 0; index < 10; index++) await flush()
}
const button = (root: Parameters<typeof nodes>[0], label: string) => nodes(root).find((node) => node.tag === 'div' && typeof node.props.onClick === 'function' && content(node).trim() === label)

describe('the review of a workflow', () => {
  it.each(['approve', 'reject'] as const)('stays open when the request was decided meanwhile, says so, offers Close alone and sends %s once', async (action) => {
    changeAutomation.mockReset().mockRejectedValue(new ApiError(409, 'automation changed meanwhile; read again', undefined, { message: 'automation changed meanwhile; read again' }))
    const decided = vi.fn()
    const closed = vi.fn()
    const mounted = await mountApp(Review, { props: {
      open: true, automation: waiting, access: { write: true, admin: true }, features: { automations: true, applets: true }, groupName: 'Plant genomics',
      onDecided: decided, 'onUpdate:open': closed,
    } })
    await settle()
    ;(button(mounted.root, action === 'approve' ? 'Approve' : 'Reject')!.props.onClick as () => void)()
    await settle()

    expect(changeAutomation).toHaveBeenCalledTimes(1)
    expect(nodes(mounted.root).some((node) => node.props.title === 'This request was decided in the meantime')).toBe(true)
    expect(content(mounted.root)).toContain('Nothing changed. Close this to see where it stands now.')
    expect(button(mounted.root, 'Approve')).toBeUndefined()
    expect(button(mounted.root, 'Reject')).toBeUndefined()
    expect(closed).not.toHaveBeenCalled()
    expect(decided).not.toHaveBeenCalled()

    ;(button(mounted.root, 'Close')!.props.onClick as () => void)()
    await settle()
    expect(decided).toHaveBeenCalledWith('stale', null)
    expect(closed).toHaveBeenCalledWith(false)
    expect(changeAutomation).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
  })
})
