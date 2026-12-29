import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import * as Listing from '@/lib/automations/listing'
import * as Refusals from '@/lib/automations/refusals'
import * as Rights from '@/lib/automations/rights'
import * as Starting from '@/lib/automations/starting'
import * as States from '@/lib/automations/states'
import * as Steps from '@/lib/automations/steps'
import * as Words from '@/lib/automations/words'
import * as Utils from '@/lib/utils'

// The run page of a start as a person opens it: the real run state and changes over mocked requests.
const api = vi.hoisted(() => ({
  getAutomationRun: vi.fn(),
  getAutomation: vi.fn(),
  cancelAutomationRun: vi.fn(),
  resumeAutomationRun: vi.fn(),
  decideRunStage: vi.fn(),
  resolveRunStage: vi.fn(),
}))
vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async () => ({}) }))
vi.mock('@/lib/poll', () => ({ follow: () => () => {}, onWake: () => () => {} }))
vi.mock('@/lib/api/automations', async (original) => ({ ...(await original<typeof import('@/lib/api/automations')>()), ...api }))

const Run = await import('@/components/compute/starts/run')

const route = reactive({ params: { startId: 'F1' } as Record<string, string>, query: { node: 'n2' } as Record<string, string> })
const rights = { write: true as boolean | null, admin: true as boolean | null }
const NOW = Date.parse('2026-12-01T12:00:00Z')

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Link = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('a', attrs, slots.default?.()) })
const Header = defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('header', [h('h1', props.title), slots.actions?.()]) })
const Confirm = defineComponent({
  props: { open: Boolean, confirmLabel: String },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': '' }, [h('button', { onClick: () => emit('confirm') }, `Confirm ${props.confirmLabel}`)]) : null),
})
const StepCard = defineComponent({
  props: { stage: Object },
  emits: ['decide', 'resolve'],
  setup: (props, { emit }) => () => h('article', { 'data-step': (props.stage as { name: string }).name }, [
    h('button', { onClick: () => emit('decide', true) }, 'Approve step'),
    h('button', { onClick: () => emit('decide', false) }, 'Reject step'),
    h('button', { onClick: () => emit('resolve') }, 'Resolve step'),
  ]),
})
const StepDialog = defineComponent({
  props: { open: Boolean, ask: String, stage: String, busy: Boolean, error: String },
  emits: ['submit', 'update:open'],
  setup: (props, { emit }) => () => h('div', { 'data-ask': props.ask }, [
    props.error ? h('p', { 'data-ask-error': '' }, props.error) : null,
    h('button', { onClick: () => emit('submit', { done: true, note: 'Checked the folder' }) }, 'Send answer'),
  ]),
})
const ErrorPanel = defineComponent({
  props: { message: String },
  emits: ['retry'],
  setup: (props, { emit }) => () => h('div', { 'data-error': '' }, [props.message, h('button', { onClick: () => emit('retry') }, 'Try again')]),
})

const view = compileClientComponent(new URL('./WorkflowStartView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link, useRoute: () => route },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/dashboard/PageHeader.vue': moduleDefault(Header),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(Confirm),
  '@/components/ui/CopyButton.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('section', [props.title, slots.default?.()]) })),
  '@/components/ui/ErrorPanel.vue': moduleDefault(ErrorPanel),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('h2', props.title) })),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(defineComponent(() => () => h('div', 'Reading the run'))),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('em', props.state) })),
  '@/components/compute/starts/StepCard.vue': moduleDefault(StepCard),
  '@/components/compute/starts/StepDialog.vue': moduleDefault(StepDialog),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => rights, features: () => ({ automations: true, applets: true }) }) },
  '@/components/compute/starts/kept': { useKeptEvents: () => shallowRef([]) },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: {}, want: vi.fn() }) },
  '@/components/compute/starts/run': Run,
  '@/components/compute/starts/values': { givenValues: () => [], useValueSchemas: () => ({ read: vi.fn(), schemas: ref(new Map()) }) },
  '@/composables/aruna/effectiveFeatures': { featureAnswer: () => null },
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([{ id: 'g1', name: 'Reef' }]) }) },
  '@/composables/useNow': { useNow: () => ref(NOW) },
  '@/lib/crate/dataIdentity': { folderRoute: () => ({ name: 'data' }) },
  '@/lib/automations/listing': Listing,
  '@/lib/automations/refusals': Refusals,
  '@/lib/automations/rights': Rights,
  '@/lib/automations/starting': Starting,
  '@/lib/automations/states': States,
  '@/lib/automations/steps': Steps,
  '@/lib/automations/words': Words,
  '@/lib/utils': Utils,
})

const receipt = (extra: Record<string, unknown> = {}) => ({
  workflow_run_id: null, outputs_count: 0, copied: [], dataset_id: null, notified: null, approved_by: null, rejected_by: null, expires_at: null, preview: null, ...extra,
})
const stage = (name: string, state: string, extra: Record<string, unknown> = {}) => ({
  name, state, attempt: 1, started_at: '2026-12-01T10:00:00Z', finished_at: null, error: null, receipt: receipt(), ...extra,
})
const firing = (id: string, state: string, stages: unknown[], extra: Record<string, unknown> = {}) => ({
  firing_id: id, automation_id: 'A1', group_id: 'g1', revision: 3, attempt: 1, state, trigger_kind: 'manual',
  trigger_event: { kind: 'manual', actor: 'u1', values: {} }, stages, resolutions: [], created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z', finished_at: null, error: null, reason: null, conditions_checked: [], ...extra,
})
const flow = {
  automation_id: 'A1', group_id: 'g1', name: 'Count reads', description: '', host_node: 'n2', lifecycle: 'active', pause_reason: null,
  spec: { triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, stages: [{ kind: 'approval', name: 'review' }], scope: { limits: {} } },
  pending: null, account: null, approved_by: 'admin', approved_at: null, created_by: 'u1', created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-11-01T10:00:00Z', revision: 3, workflow_id: null,
}

let mounted: Mounted | null = null
async function open(): Promise<HostNode> {
  mounted = await mountApp(view)
  await settle()
  return mounted.root
}
async function settle() {
  for (let turn = 0; turn < 3; turn++) {
    await flush()
    await new Promise((done) => setTimeout(done, 0))
  }
}
const said = (root: HostNode) => nodes(root).find((node) => node.tag === 'aside' && node.props['data-start-said'] !== undefined)
const asked = (root: HostNode) => nodes(root).find((node) => node.props['data-ask'] !== undefined)
const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  route.params = { startId: 'F1' }
  route.query = { node: 'n2' }
  rights.write = true
  rights.admin = true
  api.getAutomation.mockResolvedValue(flow)
})
afterEach(() => {
  mounted?.app.unmount()
  mounted = null
  vi.clearAllMocks()
})

describe('the run page of a start', () => {
  it('cancels a running run after the confirm and says it is stopping', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'running', [stage('review', 'running')]))
    api.cancelAutomationRun.mockResolvedValue(firing('F1', 'cancelling', [stage('review', 'running')]))
    const root = await open()

    await click(button(root, 'Cancel run'))
    await click(button(root, 'Confirm Cancel run'))
    await settle()

    expect(api.cancelAutomationRun).toHaveBeenCalledTimes(1)
    expect(api.cancelAutomationRun.mock.calls[0][0]).toBe('F1')
    expect(content(said(root)!)).toBe('The run is stopping. Running workflow runs were asked to stop.')
    expect(nodes(root).some((node) => node.props['data-confirm'] !== undefined)).toBe(false)
    expect(content(root)).toContain('Stop requested. Awaiting confirmation')
  })

  it('names the schedule only where the workflow has exactly one', async () => {
    const at = (time: string) => ({ kind: 'schedule', every: 'day', at: time, zone: 'UTC' })
    api.getAutomationRun.mockResolvedValue(firing('F1', 'running', [stage('review', 'running')], { trigger_kind: 'schedule', trigger_event: { kind: 'schedule', at: '2026-12-01T10:00:00Z' } }))
    api.getAutomation.mockResolvedValue({ ...flow, spec: { ...flow.spec, triggers: [at('06:00'), at('10:00')] } })
    const two = await open()
    expect(content(two)).toContain('Started by its schedule')
    expect(content(two)).not.toContain('06:00')
    mounted?.app.unmount()
    api.getAutomation.mockResolvedValue({ ...flow, spec: { ...flow.spec, triggers: [at('06:00')] } })
    expect(content(await open())).toContain('06:00')
  })

  it('resumes a failed run from its failed steps', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'failed', [stage('review', 'failed')]))
    api.resumeAutomationRun.mockResolvedValue(firing('F1', 'running', [stage('review', 'running')]))
    const root = await open()

    expect(content(root)).toContain('Resume reruns failed steps. Completed steps keep their receipts')
    await click(button(root, 'Resume'))
    await settle()

    expect(api.resumeAutomationRun).toHaveBeenCalledTimes(1)
    expect(content(said(root)!)).toBe('The run goes on from its failed steps. Completed steps keep their receipts.')
  })

  it('approves a waiting step with the note and closes the question', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'waiting_for_approval', [stage('review', 'waiting_for_approval')]))
    api.decideRunStage.mockResolvedValue(firing('F1', 'running', [stage('review', 'succeeded', { receipt: receipt({ approved_by: 'u1' }) })]))
    const root = await open()

    await click(button(root, 'Approve step'))
    expect(asked(root)?.props['data-ask']).toBe('approve')
    await click(button(root, 'Send answer'))
    await settle()

    expect(api.decideRunStage.mock.calls[0].slice(0, 4)).toEqual(['F1', 'review', true, 'Checked the folder'])
    expect(content(said(root)!)).toBe('Step review is approved.')
    expect(asked(root)).toBeUndefined()
  })

  it('keeps a rejection open with the refusal when the node refuses it', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'waiting_for_approval', [stage('review', 'waiting_for_approval')]))
    api.decideRunStage.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    const root = await open()

    await click(button(root, 'Reject step'))
    await click(button(root, 'Send answer'))
    await settle()

    expect(api.decideRunStage.mock.calls[0].slice(0, 4)).toEqual(['F1', 'review', false, 'Checked the folder'])
    expect(asked(root)?.props['data-ask']).toBe('reject')
    expect(content(asked(root)!)).toContain('An admin of this group decides this.')
    expect(said(root)).toBeUndefined()

    api.decideRunStage.mockResolvedValueOnce(firing('F1', 'failed', [stage('review', 'failed', { receipt: receipt({ rejected_by: 'u1' }) })]))
    await click(button(root, 'Send answer'))
    await settle()

    expect(content(said(root)!)).toBe('Step review is rejected.')
    expect(asked(root)).toBeUndefined()
  })

  it('resolves a step that needs attention', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'needs_attention', [stage('review', 'needs_attention')]))
    api.resolveRunStage.mockResolvedValue(firing('F1', 'running', [stage('review', 'succeeded')]))
    const root = await open()

    await click(button(root, 'Resolve step'))
    expect(asked(root)?.props['data-ask']).toBe('resolve')
    await click(button(root, 'Send answer'))
    await settle()

    expect(api.resolveRunStage.mock.calls[0].slice(0, 2)).toEqual(['F1', { stage: 'review', done: true, note: 'Checked the folder' }])
    expect(content(said(root)!)).toBe('Step review is resolved.')
  })

  it('says when no run has this ID', async () => {
    api.getAutomationRun.mockRejectedValue(new ApiError(404, 'not found'))
    const root = await open()

    expect(content(root)).toContain('Run unavailable')
    expect(nodes(root).some((node) => node.props['data-step'] !== undefined)).toBe(false)
  })

  it('says the node did not answer and reads the run again on retry', async () => {
    api.getAutomationRun.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const root = await open()

    expect(content(root)).toContain('The node that holds this run did not answer.')
    api.getAutomationRun.mockResolvedValueOnce(firing('F1', 'running', [stage('review', 'running')]))
    await click(button(root, 'Try again'))
    await settle()

    expect(content(root)).not.toContain('did not answer')
    expect(nodes(root).some((node) => node.props['data-step'] === 'review')).toBe(true)
  })

  it('shows a run of a deleted workflow by what it recorded', async () => {
    api.getAutomationRun.mockResolvedValue(firing('F1', 'succeeded', [stage('review', 'succeeded')], { finished_at: '2026-12-01T11:00:00Z' }))
    api.getAutomation.mockRejectedValue(new ApiError(404, 'not found'))
    const root = await open()

    expect(content(nodes(root).find((node) => node.tag === 'h1')!)).toBe('Deleted workflow')
    expect(content(root)).toContain('Workflow deleted. Showing recorded steps.')
    expect(content(root)).not.toContain('Run again')
    expect(content(root)).toContain('The workflow of this run was deleted, so it cannot start again.')
  })

  it('clears the answer and the open question when a notification opens another run', async () => {
    api.getAutomationRun.mockImplementation(async (id: string) => firing(id, 'waiting_for_approval', [stage('review', 'waiting_for_approval')]))
    api.decideRunStage.mockResolvedValueOnce(firing('F1', 'running', [stage('review', 'succeeded')]))
    const root = await open()
    await click(button(root, 'Approve step'))
    await click(button(root, 'Send answer'))
    await settle()
    api.decideRunStage.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
    await click(button(root, 'Reject step'))
    await click(button(root, 'Send answer'))
    await settle()
    expect(content(said(root)!)).toBe('Step review is approved.')
    expect(content(asked(root)!)).toContain('An admin of this group decides this.')

    route.params = { startId: 'F2' }
    await settle()

    expect(api.getAutomationRun.mock.calls.at(-1)?.[0]).toBe('F2')
    expect(said(root)).toBeUndefined()
    expect(asked(root)).toBeUndefined()
  })

  it('drops an answer about the run shown before the route moved on', async () => {
    api.getAutomationRun.mockImplementation(async (id: string) => firing(id, 'running', [stage('review', 'running')]))
    const answer = deferred<unknown>()
    api.cancelAutomationRun.mockReturnValueOnce(answer.promise)
    const root = await open()
    await click(button(root, 'Cancel run'))
    const confirm = button(root, 'Confirm Cancel run')
    void click(confirm)
    await flush()

    route.params = { startId: 'F2' }
    await settle()
    answer.resolve(firing('F1', 'cancelling', [stage('review', 'running')]))
    await settle()

    expect(api.cancelAutomationRun).toHaveBeenCalledTimes(1)
    expect(said(root)).toBeUndefined()
  })
})
