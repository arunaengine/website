import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as Rules from '@/lib/mounts/rules'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent((_, { slots }) => () => h(tag, slots.default?.()))
const listDeviceCredentials = vi.fn()
const listRetained = vi.fn()
const NODE = { nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }

const Notice = compileClientComponent(new URL('./RetainedNotice.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/mounts/RetainedDialog.vue': moduleDefault(Empty),
  '@/components/settings/nodeLists': { useListNodes: () => ref([NODE]) },
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref({ realm: { realm_id: 'r1' }, groups: [{ group_id: 'g1', roles: [] }] }) }) },
  '@/lib/api': { listRetained, readAll: async <T,>(read: (cursor?: string) => Promise<{ items: T[] }>) => (await read()).items },
  '@/lib/deviceApi': { listDeviceCredentials },
  '@/lib/groupAdmin': { ownRolesWrite: () => true },
  '@/lib/mounts/rules': Rules,
})

// The bucket page: it writes the target inline, so each render hands over a new object, and it
// renders again with what the notice tells it.
const unknown = ref('')
const Page = defineComponent(() => () => h('div', [
  h('p', unknown.value && `Unknown on ${unknown.value}`),
  h(Notice, { target: { bucket: 'raw', nodeId: 'n2', groupId: 'g1', prefix: '', distributed: false, locked: false }, onUnknown: (node: string) => (unknown.value = node) }),
]))

describe('retained writes notice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    unknown.value = ''
  })

  it('tells the page once that the count cannot be read without a key, and does not ask again as the page renders', async () => {
    // A page that asks in a loop gets no fifth answer, so the test fails instead of hanging.
    listDeviceCredentials.mockImplementation(() => (listDeviceCredentials.mock.calls.length < 5 ? Promise.resolve([]) : new Promise(() => {})))
    const { root, app } = await mountApp(Page)
    for (let turn = 0; turn < 10; turn++) await flush()

    expect(content(root)).toContain('Unknown on Node B')
    expect(listDeviceCredentials).toHaveBeenCalledTimes(1)
    app.unmount()
  })
})
