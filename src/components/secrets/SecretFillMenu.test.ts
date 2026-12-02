import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { ApiError, apiErrorMessage } from '@/lib/api/client'
import type { SecretView } from '@/lib/api/secrets'

const listUserSecrets = vi.fn()
const readUserSecretValue = vi.fn()
const CLIENT = { baseUrl: 'https://node.test', token: 'T' }

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const MenuStub = defineComponent({
  emits: ['update:open'],
  setup: (_, { emit, slots }) => () => h('div', [h('button', { 'data-open': '', onClick: () => emit('update:open', true) }), slots.default?.()]),
})

const Menu = compileClientComponent(new URL('./SecretFillMenu.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(MenuStub),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuLabel.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/composables/aruna/state': { nodeClientReady: async () => CLIENT, sessionEpoch: ref(1) },
  '@/lib/api/client': { ApiError, apiErrorMessage },
  '@/lib/api/secrets': { listUserSecrets, readUserSecretValue },
})

function secret(name: string, extra: Partial<SecretView> = {}): SecretView {
  return {
    name, kind: 'fields', description: '', settings: {}, fields: ['value'], uses: [], readable: true, revision: 'R',
    created_by: 'u1', created_at_ms: 1, updated_by: 'u1', updated_at_ms: 1, ...extra,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('filling a value from My secrets', () => {
  it('reads nothing until opened, then offers each field of the readable secrets and fills the picked one', async () => {
    listUserSecrets.mockResolvedValue([secret('api'), secret('db', { fields: ['password', 'username'] }), secret('sealed', { readable: false }), secret('half', { incomplete: true })])
    readUserSecretValue.mockResolvedValue({ fields: { password: 'pw', username: 'u' }, revision: 'R' })
    const fill = vi.fn()
    const { root } = await mountApp(Menu, { props: { target: 'DB_PASSWORD', onFill: fill } })
    expect(listUserSecrets).not.toHaveBeenCalled()

    await click(element(root, (node) => node.props['data-open'] !== undefined))
    await flush()
    const items = nodes(root).filter((node) => node.tag === 'button' && String(node.props.class ?? '').includes('font-mono'))
    expect(items.map(content)).toEqual(['api', 'db, password', 'db, username'])
    expect(readUserSecretValue).not.toHaveBeenCalled()

    await click(items[1]!)
    await flush()
    expect(readUserSecretValue).toHaveBeenCalledWith('db', CLIENT)
    expect(fill).toHaveBeenCalledWith('pw')
  })

  it('says why a value could not be read and fills nothing', async () => {
    listUserSecrets.mockResolvedValue([secret('api')])
    readUserSecretValue.mockRejectedValue(new ApiError(403, 'This node cannot open values'))
    const fill = vi.fn()
    const { root } = await mountApp(Menu, { props: { onFill: fill } })
    await click(element(root, (node) => node.props['data-open'] !== undefined))
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node) === 'api'))
    await flush()

    expect(fill).not.toHaveBeenCalled()
    expect(content(element(root, (node) => node.props['data-fill-error'] !== undefined))).toBe('This node cannot open values')
  })
})
