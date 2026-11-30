import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as Utils from '@/lib/utils'

const groupId = ref('group-1')
const roles = ref([{ role_id: 'user-role', name: 'user' }])
const sessionEpoch = ref(1)
const request = { request_id: 'request-1', group_id: 'group-1', user_id: 'member', user_name: 'Prospective Member', status: 'pending', created_at: '2026-09-08T00:00:00Z' }
const listGroupJoinRequests = vi.fn(async (_group: string) => [request])
const decideJoinRequest = vi.fn(async (_group: string, _request: string, _input: unknown) => undefined)
const Empty = defineComponent(() => () => null)
const Button = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const Inbox = compileClientComponent(new URL('./JoinRequestsInbox.vue', import.meta.url), {
  vue: VueRuntime,
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent(() => () => null)),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/lib/utils': Utils,
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch, realm: ref({ id: 'own' }) }) },
  '@/composables/useFederation': { homeRealmLabel: (id: string) => (id.endsWith('@other') ? 'Giessen Data' : null) },
  '@/composables/useJoinRequests': { useJoinRequests: () => ({ listGroupJoinRequests, decideJoinRequest, busy: ref(false) }) },
  '@/components/ui/Button.vue': moduleDefault(Button),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('i', p.label) })),
})
const Wrapper = defineComponent(() => () => h(Inbox, { groupId: groupId.value, roles: roles.value }))

beforeEach(() => {
  vi.clearAllMocks()
  groupId.value = 'group-1'
  listGroupJoinRequests.mockImplementation(async (group) => group === 'group-1' ? [request] : [])
})

describe('membership approval inbox', () => {
  it('approves the selected request with the default user role', async () => {
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    expect(content(mounted.root)).toContain('Prospective Member')
    await click(button(mounted.root, 'Approve'))
    listGroupJoinRequests.mockResolvedValueOnce([])
    await click(button(mounted.root, 'Approve & assign roles'))
    expect(decideJoinRequest).toHaveBeenCalledWith('group-1', 'request-1', { approve: true, role_ids: ['user-role'] })
    expect(content(mounted.root)).toContain('No pending join requests.')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('shows the wait on the confirmed decision, sends it once and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    decideJoinRequest.mockReturnValueOnce(new Promise<undefined>((_, reject) => (refuse = reject)))
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    await click(button(mounted.root, 'Deny'))
    void (button(mounted.root, 'Deny request').props.onClick as () => Promise<void>)()
    await flush()
    const waiting = button(mounted.root, 'Denying the request')
    expect(waiting.props['aria-busy']).toBe(true)
    expect(waiting.props.disabled).toBe(true)
    expect(button(mounted.root, 'Approve').props.disabled).toBe(true)
    await (waiting.props.onClick as () => Promise<void>)()
    expect(decideJoinRequest).toHaveBeenCalledTimes(1)
    refuse(new Error('already decided'))
    await flush()
    expect(button(mounted.root, 'Deny request').props['aria-busy']).toBe(false)
    expect(button(mounted.root, 'Deny request').props.disabled).toBe(false)
    expect(content(mounted.root)).toContain('already decided')
    mounted.app.unmount()
  })

  it('starts a new session without the wait of a decision from the one before', async () => {
    let refuse: (err: unknown) => void = () => {}
    decideJoinRequest.mockReturnValueOnce(new Promise<undefined>((_, reject) => (refuse = reject)))
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    await click(button(mounted.root, 'Deny'))
    void (button(mounted.root, 'Deny request').props.onClick as () => Promise<void>)()
    await flush()
    sessionEpoch.value++
    await flush()
    await flush()
    await click(button(mounted.root, 'Deny'))
    expect(button(mounted.root, 'Deny request').props['aria-busy']).toBe(false)
    expect(button(mounted.root, 'Deny request').props.disabled).toBe(false)
    refuse(new Error('the old session was refused'))
    await flush()
    expect(content(mounted.root)).not.toContain('the old session was refused')
    mounted.app.unmount()
  })

  it('keeps the wait of a decision in a new session when one from the old session settles', async () => {
    let refuse: (err: unknown) => void = () => {}
    decideJoinRequest.mockReturnValueOnce(new Promise<undefined>((_, reject) => (refuse = reject)))
    decideJoinRequest.mockReturnValueOnce(new Promise<undefined>(() => {}))
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    await click(button(mounted.root, 'Deny'))
    void (button(mounted.root, 'Deny request').props.onClick as () => Promise<void>)()
    await flush()
    sessionEpoch.value++
    await flush()
    await flush()
    await click(button(mounted.root, 'Deny'))
    void (button(mounted.root, 'Deny request').props.onClick as () => Promise<void>)()
    await flush()
    refuse(new Error('the old session was refused'))
    await flush()
    expect(button(mounted.root, 'Denying the request').props['aria-busy']).toBe(true)
    expect(decideJoinRequest).toHaveBeenCalledTimes(2)
    expect(content(mounted.root)).not.toContain('the old session was refused')
    mounted.app.unmount()
  })

  it('reloads pending requests when the group detail refreshes', async () => {
    listGroupJoinRequests.mockResolvedValueOnce([])
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    expect(content(mounted.root)).toContain('No pending join requests.')
    roles.value = [...roles.value]
    await flush()
    await listGroupJoinRequests.mock.results[1]!.value
    await flush()
    expect(content(mounted.root)).toContain('Prospective Member')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })

  it('does not submit a stale decision after changing groups', async () => {
    const mounted = await mountApp(Wrapper)
    await listGroupJoinRequests.mock.results[0]!.value
    await flush()
    await click(button(mounted.root, 'Approve'))
    const stale = button(mounted.root, 'Approve & assign roles')
    groupId.value = 'group-2'
    await flush()
    await click(stale)
    expect(decideJoinRequest).not.toHaveBeenCalled()
    expect(content(mounted.root)).not.toContain('Prospective Member')
    expect(mounted.errors).toEqual([])
    mounted.app.unmount()
  })
})
