import { computed, nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Applet } from '@/lib/api/applets'
import type { Automation } from '@/lib/api/automations'
import type { ToolSummary } from '@/lib/api/workflows'
import type { SavedRun } from '@/lib/savedRuns'

// The readers the Catalog joins, as plain refs the tests fill; each records the group it was given.
const sessionEpoch = ref(1)
const write = ref<boolean | null>(true)
const features = { applets: ref(true), notebooks: ref(true), workflows: ref(true) }
const asked = { workflows: [] as string[], applets: [] as string[] }
const hostedApplets = { items: shallowRef<Applet[]>([]), failed: ref<Array<{ nodeId: string | null; name: string }>>([]), loaded: ref(false), reload: vi.fn() }
const tools = new Map<string, { resolve: (items: ToolSummary[]) => void }>()

vi.mock('@/composables/aruna/state', () => ({ sessionEpoch, nodeClientReady: async () => ({}) }))
vi.mock('@/lib/api/workflows', async (original) => ({
  ...(await original<typeof import('@/lib/api/workflows')>()),
  listTools: (query: { group_id: string }) => new Promise((resolve) => tools.set(query.group_id, { resolve: (items: ToolSummary[]) => resolve({ items, next_cursor: null, total: items.length }) })),
}))
vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ myGroups: ref([{ id: 'plant', name: 'Plant genomics' }, { id: 'soil', name: 'Soil microbiome' }]) }) }))
vi.mock('@/components/compute/starts/access', () => ({ useStartAccess: () => ({ access: () => ({ write: write.value, admin: false }), features: () => ({ automations: true, applets: true }) }) }))
vi.mock('@/components/applets/access', () => ({ useAppletAccess: () => ({ access: () => ({ read: true, write: write.value, admin: false }), features: () => ({}) }) }))
vi.mock('@/components/compute/starts/catalog', () => ({
  useGroupCatalog: (group: { value: string }) => {
    asked.workflows.push(group.value)
    return { items: shallowRef([]), loaded: ref(true), error: ref(null), reload: vi.fn() }
  },
}))
vi.mock('@/components/compute/starts/hosted', () => ({ useHostedWorkflows: () => ({ items: shallowRef([]), failed: ref([]), loaded: ref(true), reload: vi.fn() }) }))
vi.mock('@/components/applets/hosted', () => ({
  useHostedApplets: (group: { value: string }) => {
    asked.applets.push(group.value)
    return hostedApplets
  },
}))
const unlisted = ref<string[]>([])
vi.mock('@/composables/useNotebookFinder', () => ({ useNotebookFinder: () => ({ state: ref('ready'), notebooks: ref([]), failed: ref([]), unlisted, partial: ref([]), nodes: ref(new Map()), error: ref(null), load: vi.fn() }) }))
vi.mock('@/composables/useSavedRuns', () => ({ useSavedRuns: () => ({ runs: ref([]) }) }))
vi.mock('@/composables/useRealmNodes', () => ({ useRealmNodes: () => ({ displayName: (id: string | null) => (id ? `Node ${id}` : 'Giessen main'), localNodeId: ref('n1') }) }))
const optIn = ref(false)
const portalFlags = ref<Record<string, boolean>>({})
vi.mock('@/composables/usePortalFeatures', () => ({
  usePortalFeatures: () => ({ shown: (key: 'applets' | 'notebooks' | 'workflows') => features[key].value, optedIn: (key: string) => key === 'workflows' && optIn.value }),
}))
vi.mock('@/composables/useTes', () => ({ useTes: () => ({ tesEnabled: computed(() => true) }) }))
vi.mock('@/lib/config', () => ({ featureEnabled: (flag: string) => portalFlags.value[flag] ?? true }))

const catalog = await import('./catalog')

const tool = (id: string, curation: ToolSummary['curation'] = 'curated') => ({ tool_id: id, version: '1', title: id, curation, inputs: [], outputs: [] }) as ToolSummary
const applet = (name: string, lifecycle: Applet['lifecycle'], serving: Applet['serving']) =>
  ({ applet_id: name, group_id: 'plant', name, host: `${name}.apps.example`, domains: [], host_node: 'n2', lifecycle, serving, pending: null, access: 'public' }) as unknown as Applet
const automation = (name: string, manual: boolean, lifecycle: Automation['lifecycle'] = 'active') =>
  ({ automation_id: name, name, group_id: 'plant', host_node: 'n3', lifecycle, description: '', workflow_id: null, spec: { triggers: manual ? [{ kind: 'manual' }] : [{ kind: 'schedule', cron: '0 2 * * *' }], stages: [{ kind: 'notify' }] } }) as unknown as Automation

beforeEach(() => {
  write.value = true
  features.applets.value = true
  asked.workflows = []
  asked.applets = []
  hostedApplets.items.value = []
  hostedApplets.failed.value = []
  hostedApplets.loaded.value = false
  tools.clear()
})

describe('items of the Catalog', () => {
  it('lists a workflow that starts by itself only when it has a Manual trigger, and says a state that is not on', () => {
    const items = catalog.workflowItems([], [automation('Nightly', false), automation('On demand', true), automation('Later', true, 'paused')], true, 'Plant genomics', () => null)
    expect(items.map((item) => [item.name, item.state, item.about])).toEqual([['Later', 'Paused', 'A workflow of this group'], ['On demand', undefined, 'A workflow of this group']])
  })

  it('offers Run of a workflow only to a person who may write in its group', () => {
    const workflow = { workflow_id: 'w1', group_id: 'plant', name: 'Counts', language: 'uwe' } as never
    expect(catalog.workflowLaunch(workflow, null, { write: true, admin: false }, { automations: true, applets: true }, 'Plant genomics')).toEqual({ to: { name: 'workflow-launch', params: { workflowId: 'w1' } } })
    expect(catalog.workflowLaunch(workflow, null, { write: false, admin: false }, { automations: true, applets: true }, 'Plant genomics')).toBeNull()
    expect(catalog.workflowLaunch(workflow, null, { write: null, admin: null }, { automations: true, applets: true }, 'Plant genomics')).toBeNull()
  })

  it('opens a live applet at its own address and offers nothing for a paused one', () => {
    expect(catalog.appletItem(applet('sheet', 'live', 'live'), 'Plant genomics').launch).toEqual({ href: 'https://sheet.apps.example/' })
    const paused = catalog.appletItem(applet('old', 'paused', 'paused'), 'Plant genomics')
    expect(paused.launch).toBeNull()
    expect(paused.state).toBe('Paused')
  })

  it('gives a tool its curation level and no start, since the node has no launch page for one tool', () => {
    const item = catalog.toolItem(tool('fastqc', 'imported'), 'Plant genomics')
    expect([item.key, item.curation, item.launch]).toEqual(['tool:fastqc@1', 'imported', null])
  })

  it('says a saved run template comes from this computer and opens the run form with it', () => {
    const run = { id: 'r1', name: 'My trim', savedAt: '2026-11-01T10:00:00Z', task: { executors: [{ image: 'quay.io/x/fastp:1' }] }, ask: { inputs: [], results: false } } as unknown as SavedRun
    const [own] = catalog.templateItems([run], true)
    expect([own.from, own.launch]).toEqual(['Saved on this computer', { to: { name: 'compute-new', query: { saved: 'r1' } } }])
    expect(catalog.templateItems([run], false).every((item) => item.launch === null)).toBe(true)
  })

  it('puts pinned items first in the order pinned', () => {
    const items = [catalog.toolItem(tool('b'), 'G'), catalog.toolItem(tool('a'), 'G'), catalog.toolItem(tool('c'), 'G')]
    expect(catalog.orderItems(items, ['tool:c@1', 'tool:b@1']).map((item) => item.name)).toEqual(['c', 'b', 'a'])
  })
})

describe('the kinds a group may use', () => {
  it('shows workflows to a group that opted in, though the portal switch leaves them off', () => {
    portalFlags.value = { workflows: false }
    const kinds = catalog.useCatalogKinds()
    expect(kinds.value.workflow).toBe(false)
    optIn.value = true
    expect(kinds.value).toMatchObject({ workflow: true, tool: true })
    portalFlags.value = {}
    optIn.value = false
  })
})

describe('useCatalog', () => {
  it('keeps applets not known with the node named while a node does not answer', async () => {
    const group = ref<string | null>('plant')
    const { parts, items } = catalog.useCatalog(group)
    hostedApplets.items.value = [applet('sheet', 'live', 'live')]
    hostedApplets.failed.value = [{ nodeId: 'n3', name: 'Frankfurt compute' }]
    hostedApplets.loaded.value = true
    await nextTick()
    expect(parts.value.find((part) => part.kind === 'applet')).toMatchObject({ state: 'partial', missing: ['Frankfurt compute'] })
    expect(items.value.filter((item) => item.kind === 'applet').map((item) => item.name)).toEqual(['sheet'])
  })

  it('keeps notebooks not known, never none, while a node does not list its buckets', async () => {
    unlisted.value = ['n3']
    const { parts } = catalog.useCatalog(ref('plant'))
    await nextTick()
    expect(parts.value.find((part) => part.kind === 'notebook')).toMatchObject({ state: 'partial', missing: ['Node n3'] })
    unlisted.value = []
  })

  it('drops the tools of a group that is no longer chosen', async () => {
    const group = ref<string | null>('plant')
    const { items, parts } = catalog.useCatalog(group)
    await vi.waitFor(() => expect(tools.has('plant')).toBe(true))
    group.value = 'soil'
    await vi.waitFor(() => expect(tools.has('soil')).toBe(true))
    tools.get('plant')!.resolve([tool('plant-only')])
    await Promise.resolve()
    await nextTick()
    expect(parts.value.find((part) => part.kind === 'tool')?.state).toBe('loading')
    tools.get('soil')!.resolve([tool('soil-tool')])
    await vi.waitFor(() => expect(items.value.filter((item) => item.kind === 'tool').map((item) => item.name)).toEqual(['soil-tool']))
  })

  it('leaves out a kind whose feature is off and asks its reader for no group', async () => {
    features.applets.value = false
    const { parts } = catalog.useCatalog(ref('plant'))
    await nextTick()
    expect(parts.value.map((part) => part.kind)).not.toContain('applet')
    expect(asked.applets).toEqual([''])
    expect(asked.workflows).toEqual(['plant'])
  })
})
