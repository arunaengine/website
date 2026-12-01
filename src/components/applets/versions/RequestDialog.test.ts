import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { SpecWishes } from '@/lib/applets/spec'
import { fakeWorkspace } from '../testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Field = (tag: string) => defineComponent({ inheritAttrs: false, props: { modelValue: [String, Number] }, setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue }) })

const requestApproval = vi.fn()
const exactBuckets = vi.fn()
const wishes = ref<SpecWishes | null>(null)
let workspace = fakeWorkspace()

const Dialog = compileClientComponent(new URL('./RequestDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Textarea.vue': moduleDefault(Field('textarea')),
  '@/components/compute/starts/names': { useStartNames: () => ({ names: {}, want: vi.fn() }) },
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref({ realm: { realm_id: 'r' }, groups: [{ group_id: '01KGROUP00000000000000001', display_name: 'Plant genomics' }] }), searchBuckets: vi.fn() }) },
  '@/composables/useBucketCount': { exactBuckets },
  '@/lib/api/applets': { requestApproval },
  '@/lib/applets/access': await import('@/lib/applets/access'),
  '@/lib/applets/grants': await import('@/lib/applets/grants'),
  '@/lib/applets/requesting': await import('@/lib/applets/requesting'),
  '@/lib/applets/spec': await import('@/lib/applets/spec'),
  '@/lib/utils': await import('@/lib/utils'),
  '../wishes': { useWishes: () => wishes },
  '../workspace': { useWorkspace: () => workspace },
})

const VERSIONS = [
  { version: 1, commit: null, state: 'approved' as const, created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: 'u2' },
  { version: 2, commit: null, state: 'private' as const, created_by: 'u1', created_at: '2026-11-21T08:00:00Z', approved_by: null },
]
const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const typeInto = async (root: HostNode, key: string, value: string) => {
  ;(marked(root, key).props['onUpdate:modelValue'] as (text: string) => void)(value)
  await flush()
}
const send = async (root: HostNode) => {
  await (marked(root, 'data-request-send').props.onClick as () => Promise<void>)()
  await flush()
}

async function shown(version: number | null = 2) {
  const closed: boolean[] = []
  const mounted = await mountApp(Dialog, { props: { open: true, version, 'onUpdate:open': (value: boolean) => closed.push(value) } })
  await flush()
  return { ...mounted, closed }
}

beforeEach(() => {
  workspace = fakeWorkspace({ applet: { versions: VERSIONS } })
  wishes.value = null
  requestApproval.mockReset().mockResolvedValue(null)
  exactBuckets.mockReset().mockResolvedValue([])
})

describe('the approval request of an applet version', () => {
  it('sends the chosen version with the revision it read and closes', async () => {
    const { root, app, closed } = await shown()
    expect(content(root)).toContain('Request approval')
    expect(content(root)).toContain('Version 1 keeps serving meanwhile.')
    expect(String(marked(root, 'data-request-version').props.value)).toBe('2')
    await typeInto(root, 'data-request-reads', 'plant-raw/samplesheet.csv')
    await send(root)
    expect(requestApproval).toHaveBeenCalledTimes(1)
    const [id, request, revision] = requestApproval.mock.calls[0]!
    expect(id).toBe('01KAPPLET0000000000000001')
    expect(revision).toBe(3)
    expect(request).toMatchObject({ version: 2, access: 'public' })
    expect(request.grants.read).toEqual(['/r/g/01KGROUP00000000000000001/data/node-1/plant-raw/samplesheet.csv'])
    expect(workspace.calls).toEqual(['request'])
    expect(closed).toEqual([false])
    app.unmount()
  })

  it('refuses a read path that climbs out of the group without asking the node', async () => {
    const { root, app, closed } = await shown()
    await typeInto(root, 'data-request-reads', 'plant-raw/../../secrets')
    await send(root)
    expect(content(marked(root, 'data-request-error'))).toBe('plant-raw/../../secrets is not a path in a bucket of the group.')
    expect(marked(root, 'data-request-reads').props.invalid).toBe('error')
    expect(requestApproval).not.toHaveBeenCalled()
    expect(closed).toEqual([])
    app.unmount()
  })

  it('asks for a bucket name alone where files come in', async () => {
    const { root, app } = await shown()
    await typeInto(root, 'data-request-bucket', 'plant-raw/in')
    await send(root)
    expect(content(marked(root, 'data-request-error'))).toBe('Name only the bucket here. The folder goes below.')
    expect(requestApproval).not.toHaveBeenCalled()
    app.unmount()
  })

  it('keeps the dialog open with the reason when the node refuses', async () => {
    workspace.failNext.value = 'Another request was sent meanwhile. Read the applet again.'
    const { root, app, closed } = await shown()
    await send(root)
    expect(content(marked(root, 'data-request-error'))).toBe('Another request was sent meanwhile. Read the applet again.')
    expect(closed).toEqual([])
    app.unmount()
  })

  it('replaces a waiting request and starts from what it asked', async () => {
    const pending = { version: 2, access: 'group_members' as const, grants: { ...workspace.applet.value.grants, read: ['/r/g/01KGROUP00000000000000001/data/node-1/old/**'] }, origins: [], requested_by: 'u1', requested_at: '2026-11-21T09:00:00Z' }
    workspace = fakeWorkspace({ applet: { versions: VERSIONS, pending } })
    const { root, app } = await shown()
    expect(content(root)).toContain('Change the request')
    expect(content(root)).toContain('The new request replaces the one that waits now.')
    expect(content(marked(root, 'data-request-send'))).toContain('Replace the request')
    expect(nodes(root).some((node) => node.tag === 'span' && content(node).includes('old/**'))).toBe(true)
    await send(root)
    expect(requestApproval.mock.calls[0]![1]).toMatchObject({ access: 'group_members' })
    app.unmount()
  })

  it('proposes who may open a first request as the builder wished', async () => {
    workspace = fakeWorkspace({ applet: { versions: [VERSIONS[1]!], live_version: null } })
    wishes.value = { access: 'group_members', automation: null }
    const { root, app } = await shown()
    expect(marked(root, 'data-request-access').props.value).toBe('group_members')
    expect(content(root)).toContain('Proposed as chosen when the applet was made.')
    expect(content(root)).toContain('The applet waits as a whole.')
    app.unmount()
  })

  it('proposes the upload folder of a first request when the host node holds its bucket', async () => {
    workspace = fakeWorkspace({ applet: { versions: [VERSIONS[1]!], live_version: null } })
    wishes.value = { access: null, automation: null, uploads: { bucket: 'reads', prefix: 'uploads/' } }
    exactBuckets.mockResolvedValue([{ bucket: 'reads', node_id: 'node-1', group_id: '01KGROUP00000000000000001' }])
    const { root, app } = await shown()
    expect(exactBuckets.mock.calls[0]!.slice(1)).toEqual(['reads', { groupId: '01KGROUP00000000000000001' }])
    expect(marked(root, 'data-request-bucket').props.value).toBe('reads')
    expect(marked(root, 'data-request-folder').props.value).toBe('uploads/')
    expect(content(root)).toContain('Proposed as chosen when the applet was made.')
    await send(root)
    expect(requestApproval.mock.calls[0]![1].grants.submissions).toEqual({ bucket: 'reads', prefix: 'uploads/' })
    app.unmount()
  })

  it('proposes no upload folder in a bucket of another node', async () => {
    workspace = fakeWorkspace({ applet: { versions: [VERSIONS[1]!], live_version: null } })
    wishes.value = { access: null, automation: null, uploads: { bucket: 'reads', prefix: 'uploads/' } }
    exactBuckets.mockResolvedValue([{ bucket: 'reads', node_id: 'node-2', group_id: '01KGROUP00000000000000001' }])
    const { root, app } = await shown()
    expect(marked(root, 'data-request-bucket').props.value).toBe('')
    expect(content(root)).not.toContain('Proposed as chosen when the applet was made.')
    await send(root)
    expect(requestApproval.mock.calls[0]![1].grants.submissions).toBeNull()
    app.unmount()
  })
})
