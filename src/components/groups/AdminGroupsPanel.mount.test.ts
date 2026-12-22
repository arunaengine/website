import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Utils from '@/lib/utils'
import type { GroupStatistics } from '@/lib/api'

const stats = (group_id: string, display_name: string, logical_bytes: number, members: number): GroupStatistics => ({
  group_id, display_name, members, admins: 1, buckets: 2, objects: 10, logical_bytes, referenced_bytes: 0, running_jobs: 0,
})
const GROUPS = [stats('g1', 'Beta lab', 500, 2), stats('g2', 'Alpha lab', 100, 9)]
const listGroupStatistics = vi.fn(async (..._args: unknown[]) => ({ groups: GROUPS }))
const QuotaStub = defineComponent({
  props: { used: Number, quota: Number },
  setup: (props) => () => h('meter', { 'data-used': props.used, 'data-quota': props.quota }),
})
const getGroupStatistics = vi.fn(async (id: unknown) => ({ ...GROUPS.find((group) => group.group_id === id)!, active_tokens: 4 }))
const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => props.open ? h('div', { 'data-detail': '' }, [slots.header?.(), slots.actions?.(), slots.default?.()]) : null,
})
const StatsStub = defineComponent({
  props: { stats: { type: Object, required: true } },
  setup: (props) => () => h('p', `tokens ${(props.stats as GroupStatistics).active_tokens ?? 'none'}`),
})
const DeleteStub = defineComponent({
  props: { open: Boolean, groupId: String, confirmName: String },
  setup: (props) => () => h('div', { 'data-delete': props.open ? `${props.groupId}:${props.confirmName}` : 'closed' }),
})

const Panel = compileClientComponent(new URL('./AdminGroupsPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/lib/utils': Utils,
  '@/lib/quota': await import('@/lib/quota'),
  '@/lib/api': { listGroupStatistics, getGroupStatistics },
  '@/composables/aruna/state': { refreshContext: () => ({ epoch: 1, client: {} }), sessionEpoch: ref(1) },
  '@/components/ui/Button.vue': moduleDefault(defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))),
  '@/components/ui/DetailDialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogDescription.vue': moduleDefault(defineComponent((_, { slots }) => () => h('p', slots.default?.()))),
  '@/components/ui/DialogTitle.vue': moduleDefault(defineComponent((_, { slots }) => () => h('h2', slots.default?.()))),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/groups/GroupMark.vue': moduleDefault(defineComponent(() => () => null)),
  '@/components/ui/SectionHeading.vue': moduleDefault(Passthrough),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/QuotaBar.vue': moduleDefault(QuotaStub),
  '@/components/groups/DeleteGroupDialog.vue': moduleDefault(DeleteStub),
  '@/components/groups/GroupStatsGrid.vue': moduleDefault(StatsStub),
})

afterEach(() => vi.clearAllMocks())

function groupOrder(root: Parameters<typeof nodes>[0]): string[] {
  return nodes(root)
    .filter((node) => node.tag === 'tr' && (content(node).includes('Alpha lab') || content(node).includes('Beta lab')))
    .map((node) => (content(node).includes('Alpha lab') ? 'Alpha lab' : 'Beta lab'))
}

describe('admin groups overview', () => {
  it('sorts by name first and by a clicked column after', async () => {
    const mounted = await mountApp(Panel)
    await flush()
    expect(groupOrder(mounted.root)).toEqual(['Alpha lab', 'Beta lab'])
    const header = (label: string) => element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === label)
    await click(header('Stored'))
    expect(groupOrder(mounted.root)).toEqual(['Beta lab', 'Alpha lab'])
    await click(header('Stored'))
    expect(groupOrder(mounted.root)).toEqual(['Alpha lab', 'Beta lab'])
    await click(header('Members'))
    expect(groupOrder(mounted.root)).toEqual(['Alpha lab', 'Beta lab'])
    mounted.app.unmount()
  })

  it('names an unknown, unlimited and 0 B quota apart and sorts by what the quota counts', async () => {
    const quota = (quota_bytes: number | null, used_bytes?: number) => ({ quota_bytes, ceiling_bytes: quota_bytes, warn_threshold_percent: 80, warning: false, used_bytes })
    listGroupStatistics.mockResolvedValueOnce({ groups: [
      { ...stats('g1', 'Beta lab', 100, 1), quota: quota(1000, 900) },
      { ...stats('g2', 'Alpha lab', 500, 1), quota: quota(1000) },
      { ...stats('g3', 'Gamma lab', 0, 1), quota: quota(null) },
      { ...stats('g4', 'Delta lab', 0, 1), quota: quota(0) },
      stats('g5', 'Epsilon lab', 0, 1),
    ] })
    const mounted = await mountApp(Panel)
    await flush()
    const row = (name: string) => element(mounted.root, (node) => node.tag === 'tr' && content(node).includes(name))
    expect(content(row('Gamma lab'))).toContain('Unlimited')
    expect(content(row('Delta lab'))).toContain('0\u00a0B limit')
    expect(content(row('Epsilon lab'))).toContain('Quota unavailable')
    expect(element(row('Beta lab'), (node) => node.tag === 'meter').props['data-used']).toBe(900)
    expect(element(row('Alpha lab'), (node) => node.tag === 'meter').props['data-used']).toBe(500)
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Quota use'))
    const order = nodes(mounted.root).filter((node) => node.tag === 'tr' && content(node).includes(' lab'))
      .map((node) => content(node).match(/(\w+) lab/)?.[1])
    expect(order).toEqual(['Delta', 'Beta', 'Alpha', 'Gamma', 'Epsilon'])
    mounted.app.unmount()
  })

  it('opens the details with the token count and deletes behind the typed group name', async () => {
    const mounted = await mountApp(Panel)
    await flush()
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node) === 'Beta lab'))
    await flush()
    const detail = element(mounted.root, (node) => node.props['data-detail'] !== undefined)
    expect(getGroupStatistics).toHaveBeenCalledWith('g1', {})
    expect(content(detail)).toContain('tokens 4')
    await click(element(detail, (node) => node.tag === 'button' && content(node).includes('Delete group')))
    expect(nodes(mounted.root).some((node) => node.props['data-delete'] === 'g1:Beta lab')).toBe(true)
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})
