import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as PortalEvents from '@/composables/usePortalEvents'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { appletState } from '@/lib/applets/states'
import { listPart } from '@/lib/automations/listing'
import { waitingFor } from '@/lib/automations/states'

const route = { query: {} as Record<string, string>, hash: '' }
const groupId = ref<string | null>('g1')
const dashboardRevision = ref(0)
const shown = {
  tes: ref(true), runs: ref(true), notebooks: ref(true), applets: ref(true), workflows: ref(true), jobs: ref(false),
}
const reportProgress = vi.fn()
const clearProgress = vi.fn()
// Each section stub keeps its emit, so a test hands up what the section would.
const emits: Record<string, (event: string, value: unknown) => void> = {}

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Section = (name: string, event: string) => defineComponent({
  emits: [event],
  setup: (_, { emit }) => {
    emits[name] = (_event, value) => emit(event as never, value as never)
    return () => h('div', { 'data-section': name })
  },
})
const Cell = defineComponent({
  inheritAttrs: false,
  props: { label: String, to: Object },
  setup: (props, { attrs, slots }) => () => h('article', { ...attrs, 'data-to': props.to ? JSON.stringify(props.to) : undefined }, [
    h('h3', props.label), h('strong', slots.value?.()), slots.default?.(),
  ]),
})
const Link = defineComponent({
  props: { to: Object },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const MonitorTab = compileClientComponent(new URL('./MonitorTab.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Button.vue': moduleDefault({ props: ['title'], render() { return [this.title, this.$slots.default?.(), this.$slots.actions?.()] } }),
  'vue-router': { RouterLink: Link, useRoute: () => route },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/OverviewCell.vue': moduleDefault(Cell),
  '@/components/ui/InfoHint.vue': moduleDefault(Empty),
  '@/components/ui/ShareBar.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/applets/AppletsPanel.vue': moduleDefault(Section('applets', 'listed')),
  '@/components/compute/TasksPanel.vue': moduleDefault(Section('runs', 'tally')),
  '@/components/compute/WorkflowsPanel.vue': moduleDefault(Section('workflows', 'listed')),
  '@/components/jobs/JobsPanel.vue': moduleDefault(Section('jobs', 'none')),
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([{ id: 'g1', name: 'Reef lab' }]) }) },
  '@/composables/useGroupSelection': { activeGroupId: groupId },
  '@/composables/usePortalEvents': PortalEvents,
  '@/composables/useNotifications': { useNotifications: () => ({ dashboardRevision }) },
  '@/lib/applets/states': { appletState },
  '@/lib/automations/listing': { listPart },
  '@/lib/automations/states': { waitingFor },
  '@/lib/formatCount': { formatCount: (value: number) => String(value) },
  './SessionsCard.vue': moduleDefault(Section('notebooks', 'tally')),
  './monitor': { clearProgress, reportProgress, useMonitorShown: () => shown },
  './switched': { useOffWords: () => ref(null) },
})

const cell = (root: HostNode, name: string) => element(root, (node) => node.props['data-monitor-cell'] === name)
const figure = (root: HostNode, name: string) => content(element(cell(root, name), (node) => node.tag === 'strong')).trim()
const runTally = (extra: Record<string, unknown> = {}) => ({ total: 7, active: 2, failed: 1, completed: 4, canceled: 0, waiting: 0, attention: 0, other: [], missing: [], partial: false, ...extra })

beforeEach(() => {
  groupId.value = 'g1'
  route.hash = ''
  for (const part of Object.values(shown)) part.value = true
  shown.jobs.value = false
  reportProgress.mockClear()
  clearProgress.mockClear()
})

describe('the Monitor of a group', () => {
  it('asks for a group before it shows anything', async () => {
    groupId.value = null
    const mounted = await mountApp(MonitorTab)
    expect(content(mounted.root)).toContain('Choose a group above')
    expect(nodes(mounted.root).some((node) => node.props['data-monitor'] !== undefined)).toBe(false)
    mounted.app.unmount()
  })

  it('shows Loading until a section counts, a number once every node answered, and Not known after one did not', async () => {
    const mounted = await mountApp(MonitorTab)
    expect(figure(mounted.root, 'runs')).toBe('Loading')
    expect(reportProgress).not.toHaveBeenCalled()

    emits.runs!('tally', runTally())
    await flush()
    expect(figure(mounted.root, 'runs')).toBe('7')
    expect(content(cell(mounted.root, 'runs'))).toContain('2 in progress')
    expect(content(cell(mounted.root, 'runs'))).toContain('1 failed')
    // Every part has a name, so the parts add up to the figure.
    expect(content(cell(mounted.root, 'runs'))).toContain('4 completed')
    expect(content(cell(mounted.root, 'runs'))).not.toContain('other')
    expect(reportProgress).toHaveBeenLastCalledWith('g1', 2)

    emits.runs!('tally', runTally({ missing: ['Giessen 3'] }))
    await flush()
    expect(figure(mounted.root, 'runs')).toBe('Not known')
    expect(content(cell(mounted.root, 'runs'))).not.toContain('in progress')
    // The tab's count is not known either, never the runs of the nodes that answered.
    expect(reportProgress).toHaveBeenLastCalledWith('g1', null)
    // A list that holds more than was read gives the tab no number either.
    emits.runs!('tally', runTally())
    await flush()
    expect(reportProgress).toHaveBeenLastCalledWith('g1', 2)
    emits.runs!('tally', runTally({ partial: true }))
    await flush()
    expect(reportProgress).toHaveBeenLastCalledWith('g1', null)
    mounted.app.unmount()
  })

  it('counts the notebooks and the applets in use from what their sections hand up', async () => {
    const mounted = await mountApp(MonitorTab)
    emits.notebooks!('tally', { total: 3, running: 1, starting: 1, stopped: 1, active: 2, missing: [] })
    emits.applets!('listed', {
      applets: [
        { applet_id: 'A1', lifecycle: 'live', serving: 'live', access: 'group_members' },
        { applet_id: 'A2', lifecycle: 'taken_down', serving: 'gone', access: 'group_members' },
      ],
      missing: [],
    })
    await flush()
    expect(figure(mounted.root, 'notebooks')).toBe('3')
    expect(content(cell(mounted.root, 'notebooks'))).toContain('1 starting')
    // A taken-down applet is no longer in use.
    expect(figure(mounted.root, 'applets')).toBe('1')
    mounted.app.unmount()
  })

  it('opens the review of every waiting workflow and counts each workflow once', async () => {
    const mounted = await mountApp(MonitorTab)
    emits.workflows!('listed', {
      rows: [
        { state: 'on', automation: { automation_id: 'F1', lifecycle: 'active', pending: { spec: {} }, approved_by: 'admin' } },
        { state: 'waiting_for_approval', automation: { automation_id: 'F2', lifecycle: 'waiting_for_approval', pending: null, approved_by: null } },
        { state: 'paused', automation: null },
      ],
      missing: [],
    })
    await flush()
    const waiting = element(mounted.root, (node) => node.props['data-monitor-waiting'] !== undefined)
    const links = nodes(waiting).filter((node) => node.tag === 'a').map((node) => [content(node).trim(), JSON.parse(String(node.props['data-to'])).query])
    expect(links).toEqual([['Review', { tab: 'approvals', open: 'workflow:F1' }], ['Review', { tab: 'approvals', open: 'workflow:F2' }]])
    // The parts add up to the three workflows, and the change that waits counts as one to approve.
    expect(content(cell(mounted.root, 'workflows')).replace(/\s+/g, ' ')).toContain('1 paused2 to approve')
    expect(cell(mounted.root, 'workflows').props['data-to']).toBe(JSON.stringify({ query: {}, hash: '#monitor-workflows' }))
    mounted.app.unmount()
  })

  it('leads from each group of runs that asks for a person to the filter that shows them', async () => {
    route.query = { tab: 'monitor' }
    const mounted = await mountApp(MonitorTab)
    emits.runs!('tally', runTally({ waiting: 1, attention: 0, failed: 2 }))
    await flush()
    const row = element(mounted.root, (node) => node.props['data-waiting-runs'] !== undefined)
    const links = nodes(row).filter((node) => node.tag === 'a').map((node) => [content(node).replace(/\s+/g, ' ').trim(), JSON.parse(String(node.props['data-to']))])
    expect(links).toEqual([
      ['Waiting for approval 1', { query: { tab: 'monitor', 'run-state': 'waiting' }, hash: '#monitor-runs' }],
      ['Failed 2', { query: { tab: 'monitor', 'run-state': 'failed' }, hash: '#monitor-runs' }],
    ])
    emits.runs!('tally', runTally({ waiting: 1, failed: 2, missing: ['Giessen 3'] }))
    await flush()
    expect(nodes(mounted.root).some((node) => node.props['data-waiting-runs'] !== undefined)).toBe(false)
    route.query = {}
    mounted.app.unmount()
  })

  it('reads runs, sessions and system jobs again on a signal and on the notification stream', async () => {
    shown.jobs.value = true
    vi.useFakeTimers()
    try {
      const { root } = await mountApp(MonitorTab, { props: { refreshRevision: 2 } })
      const revision = (name: string) => {
        const section = element(root, (node) => node.props['data-section'] === name)
        return section.props['refresh-revision'] ?? section.props.refreshRevision
      }
      expect(['runs', 'notebooks', 'jobs'].map(revision)).toEqual([2, 2, 2])

      PortalEvents.emitPortalEvent('runs')
      await vi.advanceTimersByTimeAsync(PortalEvents.PORTAL_EVENT_DELAY_MS)
      await flush()
      expect(['runs', 'notebooks', 'jobs'].map(revision)).toEqual([3, 3, 3])

      dashboardRevision.value++
      await flush()
      expect(revision('runs')).toBe(4)

      // The applet and workflow lists follow their own signals.
      PortalEvents.emitPortalEvent('applets')
      await vi.advanceTimersByTimeAsync(PortalEvents.PORTAL_EVENT_DELAY_MS)
      await flush()
      expect(revision('runs')).toBe(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves out the cell and the section of a feature that is off', async () => {
    shown.applets.value = false
    shown.notebooks.value = false
    const mounted = await mountApp(MonitorTab)
    expect(nodes(mounted.root).map((node) => node.props['data-monitor-cell']).filter(Boolean)).toEqual(['runs', 'workflows'])
    expect(nodes(mounted.root).map((node) => node.props['data-section']).filter(Boolean)).toEqual(['runs', 'workflows'])
    mounted.app.unmount()
    expect(clearProgress).toHaveBeenCalled()
  })
})
