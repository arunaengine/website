import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { AppletDraft, AppletSettings } from '@/lib/api/applets'
import * as Drafts from '@/lib/applets/drafts'
import * as Preview from '@/lib/applets/preview'
import * as Rights from '@/lib/applets/rights'
import * as States from '@/lib/applets/states'
import * as Utils from '@/lib/utils'
import { fakeWorkspace } from '../testing'

const listDrafts = vi.fn()
const captureDraft = vi.fn()
const keepDraft = vi.fn()
const deleteDraft = vi.fn()
const getJob = vi.fn()

vi.mock('@/composables/aruna/state', async (original) => ({ ...(await original<typeof import('@/composables/aruna/state')>()), nodeClientReady: async (nodeId: string | null) => ({ baseUrl: nodeId ?? 'here' }) }))
vi.mock('@/lib/api/applets', async (original) => ({
  ...(await original<typeof import('@/lib/api/applets')>()),
  listDrafts: (...args: unknown[]) => listDrafts(...args),
  captureDraft: (...args: unknown[]) => captureDraft(...args),
  keepDraft: (...args: unknown[]) => keepDraft(...args),
  deleteDraft: (...args: unknown[]) => deleteDraft(...args),
}))
vi.mock('@/lib/jobs', async (original) => ({ ...(await original<typeof import('@/lib/jobs')>()), getJob: (...args: unknown[]) => getJob(...args) }))

const Follow = await import('./follow')

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, error: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})

const BUILDING: NonNullable<AppletSettings['building']> = { backend: 'local', image: 'builder:1', mirror: false, max_drafts: 3, draft_ttl_hours: 24, catalogue: [] }
let workspace = fakeWorkspace({ settings: { building: BUILDING } })

const Tab = compileClientComponent(new URL('./AppletDrafts.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => reactive({ query: {} }) },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('div', props.title) })),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('header', slots.actions?.()))),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/compute/starts/names': { useStartNames: () => ({ names: {}, want: () => undefined }) },
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref(null) }) },
  '@/composables/s3/endpoints': { localNodeId: () => 'node-1', nodeApiBase: () => null },
  '@/composables/useJobs': { useJobs: () => ({ jobsEnabled: ref(false) }) },
  '@/lib/applets/drafts': Drafts,
  '@/lib/applets/preview': Preview,
  '@/lib/applets/rights': Rights,
  '@/lib/applets/states': States,
  '@/lib/utils': Utils,
  '../workspace': { useWorkspace: () => workspace },
  './BuildDialog.vue': moduleDefault(Empty),
  './BuilderCard.vue': moduleDefault(Empty),
  './follow': Follow,
})

const draft = (change: Partial<AppletDraft>): AppletDraft => ({ build_id: 'B1', job_id: 'J1', state: 'ready', commit: 'c1c1c1c1c1', started_by: 'u1', started_at: '2026-11-29T08:00:00Z', expires_at: '2026-11-30T08:00:00Z', reason: null, ...change })
const answer = (...drafts: AppletDraft[]) => ({ max: 3, remaining: 3 - drafts.length, ttl_hours: 24, drafts })
const rows = (root: HostNode) => nodes(root).filter((node) => node.props['data-applet-draft'] !== undefined).map((node) => node.props['data-applet-draft'])
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
const settle = async () => {
  await new Promise((done) => setTimeout(done, 0))
  await flush()
}

beforeEach(() => {
  for (const mock of [listDrafts, captureDraft, keepDraft, deleteDraft, getJob]) mock.mockReset()
  workspace = fakeWorkspace({ settings: { building: BUILDING } })
})

describe('the drafts of an applet', () => {
  it('keeps a ready draft and keeps the rows shown when the list cannot be read again after it', async () => {
    listDrafts.mockResolvedValueOnce(answer(draft({ build_id: 'B1', state: 'ready' }), draft({ build_id: 'B2', state: 'failed', started_at: '2026-11-29T07:00:00Z', reason: 'npm ci failed' })))
    const { root, app } = await mountApp(Tab)
    await settle()
    expect(rows(root)).toEqual(['ready', 'failed'])

    keepDraft.mockResolvedValue({ version: 4 })
    listDrafts.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await click(marked(root, 'data-applet-draft-keep'))
    await settle()
    expect(keepDraft).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'B1', expect.anything())
    expect(rows(root)).toEqual(['ready', 'failed'])
    expect(content(root)).toContain('The drafts could not be read again: The node that hosts this applet did not answer. What shows is the last answer.')
    expect(content(marked(root, 'data-applet-kept'))).toBe('Ask for approval of version 4 on the Versions tab')
    expect(has(root, 'data-applet-drafts-unread')).toBe(false)
    app.unmount()
  })

  it('offers Collect once the build job ended and reads the list again after it', async () => {
    listDrafts.mockResolvedValue(answer(draft({ state: 'building' })))
    getJob.mockResolvedValue({ state: 'succeeded' })
    captureDraft.mockResolvedValue(draft({ state: 'ready' }))
    const { root, app } = await mountApp(Tab)
    await settle()
    expect(getJob).toHaveBeenCalledWith('J1', expect.anything())

    await click(marked(root, 'data-applet-draft-collect'))
    await settle()
    expect(captureDraft).toHaveBeenCalledTimes(1)
    expect(captureDraft).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'B1', expect.anything())
    expect(listDrafts).toHaveBeenCalledTimes(2)
    app.unmount()
  })

  it('deletes a draft only after the question and shows a failure inside it', async () => {
    listDrafts.mockResolvedValue(answer(draft({ state: 'ready' })))
    const { root, app } = await mountApp(Tab)
    await settle()
    await click(marked(root, 'data-applet-draft-delete'))
    expect(marked(root, 'data-confirm').props['data-confirm']).toBe('Delete the draft?')
    expect(deleteDraft).not.toHaveBeenCalled()

    workspace.failNext.value = 'The node did not answer.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The node did not answer.')

    deleteDraft.mockResolvedValue(undefined)
    listDrafts.mockResolvedValue(answer())
    await click(marked(root, 'data-confirm-go'))
    await settle()
    expect(deleteDraft).toHaveBeenCalledWith(workspace.applet.value.applet_id, 'B1', expect.anything())
    expect(has(root, 'data-confirm')).toBe(false)
    expect(content(root)).toContain('No drafts')
    app.unmount()
  })
})
