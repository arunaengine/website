import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import type { InstallView, PluginView } from '@/lib/api/plugins'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const Facts = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup: (props) => () => h('dl', (props.items as Array<{ label: string; value: string }>).map((item) => h('div', `${item.label}: ${item.value}`))),
})
const api = { getInstall: vi.fn(), listPlugins: vi.fn(), previewInstall: vi.fn(), putGrants: vi.fn(), putVersion: vi.fn() }

const Review = compileClientComponent(new URL('./PluginReview.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/DetailList.vue': moduleDefault(Facts),
  '@/components/ui/Notice.vue': moduleDefault(Plain('p')),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  './SummaryView.vue': moduleDefault(Empty),
  './usePlugins': { pluginClient: async () => ({ baseUrl: 'https://node.test/api/v1' }), usePersonName: () => (id: string | null) => (id === 'U1@realm' ? 'Jonas Weber' : 'Not stated') },
  '@/composables/aruna/state': { sessionEpoch: ref(1) },
  '@/lib/api/client': { ApiError },
  '@/lib/api/plugins': api,
  '@/lib/plugins/rules': await import('@/lib/plugins/rules'),
  '@/lib/plugins/words': await import('@/lib/plugins/words'),
  '@/lib/utils': await import('@/lib/utils'),
})

const GROUP = '/R/g/G1'
const line = (permission: string, granted: string[]) => ({ permission, required: true, granted })
const summary = (version: string, permissions: ReturnType<typeof line>[]) => ({
  id: 'I1', plugin: 'dataset-announcer', title: 'Announce new datasets', version, digest: `sha256:${version}`, group: 'G1',
  permissions, connections: [], triggers: ['manual'], secrets: [], warnings: [], tasks: [],
})
const waiting = (patch: Partial<InstallView> = {}): InstallView => ({
  id: 'I1', plugin: 'dataset-announcer', version: '0.2.0', digest: 'sha256:0.2.0', group: 'G1', account: 'I1@realm', receiver: 'N1', status: 'blocked', blocked_reason: null,
  paused: false, settings: {}, granted_by: 'U1@realm', revision: 4, active_since_ms: 1, failed: null, webhook: null,
  summary: summary('0.2.0', [line('read', [`${GROUP}/meta/**`]), line('write', [])]), ...patch,
})
const published = (version: string): PluginView => ({ name: 'dataset-announcer', version, title: 'Announce new datasets', digest: `sha256:${version}`, size: 1, published_by: 'U1@realm', published_at_ms: 1 })

async function open(mayDecide: boolean, events: Array<[string, InstallView | null]> = []) {
  const mounted = await mountApp(Review, { props: { open: true, installId: 'I1', groupName: 'Plant genomics', group: GROUP, mayDecide, onDecided: (outcome: string, install: InstallView | null) => events.push([outcome, install]) } })
  for (let index = 0; index < 12; index++) await flush()
  return mounted
}

function reset() {
  for (const mock of Object.values(api)) mock.mockReset()
  api.listPlugins.mockResolvedValue([published('0.1.0'), published('0.2.0')])
  api.previewInstall.mockImplementation(async (_name: string, body: { version: string }) => summary(body.version.slice(7), [line('read', [`${GROUP}/**`])]))
}

describe('the review of a plugin update', () => {
  it('lets a person who may only look read it, without decisions and without asking the node to check', async () => {
    reset()
    api.getInstall.mockResolvedValue(waiting())
    const mounted = await open(false)
    expect(content(mounted.root)).toContain('Changes to Announce new datasets')
    expect(content(mounted.root)).toContain('A group admin of Plant genomics decides.')
    expect(content(mounted.root)).toContain('Asked by: Not stated')
    expect(nodes(mounted.root).filter((node) => node.tag === 'button').map(content)).toEqual(['Close'])
    expect(api.previewInstall).not.toHaveBeenCalled()
    mounted.app.unmount()
  })

  it('says what the dialog is for to a screen reader while the update loads', async () => {
    reset()
    api.getInstall.mockReturnValue(new Promise(() => undefined))
    const mounted = await open(true)
    const line = nodes(mounted.root).find((node) => node.tag === 'p' && node.props.class === 'sr-only')
    expect(line && content(line)).toBe('A plugin update that asks for new rights and waits for a decision.')
    mounted.app.unmount()
  })

  it('moves back to the newest earlier version on Reject, once, and keeps narrowed rights on Approve', async () => {
    reset()
    api.getInstall.mockResolvedValue(waiting({ requested_by: 'U1@realm' }))
    api.putVersion.mockResolvedValue({ install: waiting({ status: 'active', version: '0.1.0' }), missing: [] })
    api.putGrants.mockResolvedValue(waiting({ status: 'active' }))
    const events: Array<[string, InstallView | null]> = []
    const mounted = await open(true, events)
    expect(content(mounted.root)).toContain('Review Announce new datasets')
    expect(content(mounted.root)).toContain('Reject moves it back to version 0.1.0. The node keeps no note with a rejection.')
    expect(content(mounted.root)).toContain('Asked by: Jonas Weber')
    expect(content(mounted.root)).toContain('New: write in Plant genomics')
    await click(button(mounted.root, 'Reject'))
    for (let index = 0; index < 6; index++) await flush()
    expect(api.putVersion).toHaveBeenCalledTimes(1)
    expect(api.putVersion.mock.calls[0]!).toEqual(['I1', 'sha256:0.1.0', null, { baseUrl: 'https://node.test/api/v1' }, 4])
    expect(events.map(([outcome]) => outcome)).toEqual(['reject'])
    mounted.app.unmount()

    const approving = await open(true, events)
    await click(button(approving.root, 'Approve'))
    for (let index = 0; index < 6; index++) await flush()
    expect(api.putGrants.mock.calls[0]!).toEqual(['I1', { read: [`${GROUP}/meta/**`] }, { baseUrl: 'https://node.test/api/v1' }, 4])
    approving.app.unmount()
  })

  it.each(['Approve', 'Reject'])('reads the install again and changes nothing more when %s meets a newer revision', async (label) => {
    reset()
    // The read on open and the read right before the decision still see revision 4; the node then refuses it.
    api.getInstall.mockResolvedValueOnce(waiting()).mockResolvedValueOnce(waiting()).mockResolvedValue(waiting({ version: '0.3.0', revision: 5 }))
    const changed = new ApiError(409, 'the install changed meanwhile')
    api.putGrants.mockRejectedValue(changed)
    api.putVersion.mockRejectedValue(changed)
    const events: Array<[string, InstallView | null]> = []
    const mounted = await open(true, events)
    await click(button(mounted.root, label))
    for (let index = 0; index < 8; index++) await flush()
    const sent = label === 'Approve' ? api.putGrants : api.putVersion
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0]!.at(-1)).toBe(4)
    expect(api.getInstall).toHaveBeenCalledTimes(3)
    expect(api.putGrants.mock.calls.length + api.putVersion.mock.calls.length).toBe(1)
    expect(events).toEqual([])
    expect(content(mounted.root)).toContain('Nothing changed. Close this to see where it stands now.')
    expect(content(mounted.root)).not.toContain('the install changed meanwhile')
    expect(nodes(mounted.root).filter((node) => node.tag === 'button').map(content)).toEqual(['Close'])
    mounted.app.unmount()
  })

  it('sends nothing when the update was decided in the meantime', async () => {
    reset()
    api.getInstall.mockResolvedValueOnce(waiting()).mockResolvedValue(waiting({ status: 'active', revision: 5 }))
    const mounted = await open(true)
    await click(button(mounted.root, 'Approve'))
    for (let index = 0; index < 6; index++) await flush()
    expect(api.putGrants).not.toHaveBeenCalled()
    expect(content(mounted.root)).toContain('Nothing changed. Close this to see where it stands now.')
    expect(content(mounted.root)).not.toContain('Reject moves it back')
    expect(nodes(mounted.root).filter((node) => node.tag === 'button').map(content)).toEqual(['Close'])
    mounted.app.unmount()
  })
})
