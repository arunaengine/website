import { createSSRApp, defineComponent, h, ref, type Component } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const tab = (name: string) => ({ default: defineComponent(() => () => h('section', { 'data-tab': name })) })
const inProgress = ref<number | null>(null)
const writes = ref(true)
const setActiveGroup = vi.fn()
const useDeskBridge = vi.fn()
let WorkbenchView: Component

beforeAll(async () => {
  vi.doMock('@/components/dashboard/PageHeader.vue', () => ({
    default: defineComponent({ props: ['title', 'description'], setup: (props, { slots }) => () => h('header', [`${props.title}: ${props.description}`, slots.actions?.()]) }),
  }))
  vi.doMock('@/components/compute/ComputeGates.vue', () => ({ default: defineComponent((_, { slots }) => () => slots.default?.()) }))
  vi.doMock('@/components/workbench/DeskTab.vue', () => tab('desk'))
  vi.doMock('@/components/workbench/CatalogTab.vue', () => tab('catalog'))
  vi.doMock('@/components/workbench/MonitorTab.vue', () => tab('monitor'))
  vi.doMock('@/components/workbench/monitor', () => ({ useInProgress: () => inProgress }))
  vi.doMock('@/components/workbench/bridge', () => ({ useDeskBridge }))
  vi.doMock('@/composables/useAruna', () => ({ useAruna: () => ({ currentUser: ref({ id: 'jonas' }), myGroups: ref([{ id: 'plant', name: 'Plant genomics' }]) }) }))
  vi.doMock('@/composables/useGroupSelection', () => ({ activeGroupId: ref('plant'), setActiveGroup }))
  vi.doMock('@/composables/usePortalFeatures', () => ({ usePortalFeatures: () => ({ shown: () => true }) }))
  vi.doMock('@/composables/useWorkflowCatalog', () => ({ useWorkflowGroups: () => ({ canWrite: (group: string) => group === 'plant' && writes.value }) }))
  vi.doMock('@/lib/config', () => ({ featureEnabled: () => true }))
  WorkbenchView = (await import('./WorkbenchView.vue')).default
})

async function render(address: string): Promise<string> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/app/workbench', component: WorkbenchView }, { path: '/app/compute/new', name: 'compute-new', component: WorkbenchView }] })
  await router.push(address)
  await router.isReady()
  const app = createSSRApp({ render: () => h(WorkbenchView) })
  app.use(router)
  return renderToString(app)
}

const shown = (html: string) => ['desk', 'catalog', 'monitor'].filter((name) => html.includes(`data-tab="${name}"`))

describe('the Workbench page', () => {
  it('opens on the Desk when the address names no tab', async () => {
    expect(shown(await render('/app/workbench'))).toEqual(['desk'])
  })

  it('opens the tab the address names', async () => {
    expect(shown(await render('/app/workbench?tab=catalog'))).toEqual(['catalog'])
    expect(shown(await render('/app/workbench?tab=monitor'))).toEqual(['monitor'])
  })

  it('starts a run from every tab, for a person who may write in the group', async () => {
    for (const tab of ['desk', 'catalog', 'monitor']) expect(await render(`/app/workbench?tab=${tab}`)).toMatch(/href="\/app\/compute\/new"[^>]*data-new-run/)
    writes.value = false
    expect(await render('/app/workbench')).not.toContain('data-new-run')
    writes.value = true
  })

  it('reads an unknown tab as the Desk', async () => {
    expect(shown(await render('/app/workbench?tab=runs'))).toEqual(['desk'])
  })

  it('shows the count of what is in progress on the Monitor tab, and nothing while it is none or not known', async () => {
    inProgress.value = 3
    expect(await render('/app/workbench')).toContain('3 runs in progress')
    for (const value of [0, null]) {
      inProgress.value = value
      expect(await render('/app/workbench')).not.toContain('in progress')
    }
  })

  it('lends the assistant the Workbench on every tab, and an open run as its page', async () => {
    useDeskBridge.mockClear()
    await render('/app/workbench?tab=catalog')
    const options = useDeskBridge.mock.calls[0]![0] as { tab: () => string; page: () => unknown }
    expect(options.tab()).toBe('catalog')
    expect(options.page()).toBeNull()
    useDeskBridge.mockClear()
    await render('/app/workbench?tab=monitor&run=job-7')
    expect((useDeskBridge.mock.calls[0]![0] as { page: () => unknown }).page()).toEqual({ kind: 'run', title: '', details: { 'job id': 'job-7' } })
  })

  it('takes the group the address names, next to its tab', async () => {
    setActiveGroup.mockClear()
    expect(shown(await render('/app/workbench?tab=monitor&group=plant'))).toEqual(['monitor'])
    expect(setActiveGroup).toHaveBeenCalledWith('plant')
    setActiveGroup.mockClear()
    await render('/app/workbench?group=unknown')
    expect(setActiveGroup).not.toHaveBeenCalled()
  })
})
