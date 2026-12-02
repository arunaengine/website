import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
} from '@/test/clientRender'
import type { AssistantProvider } from '@/lib/api/assistant'
import type { BrowserProvider } from '@/lib/assistant/browserProviders'
import * as StateBadge from '@/lib/stateBadge'
import { errorMessage } from '@/lib/utils'
import * as ProviderKinds from './providerKinds'

const load = vi.fn(async () => {})
const remove = vi.fn(async (_id: string) => {})
const move = vi.fn(async (_id: string, _storage: string) => {})
const vaultState = ref<'absent' | 'locked' | 'unlocked' | 'unsupported'>('absent')
const check = vi.fn(async (_provider: BrowserProvider) => ({ ok: true, message: 'The provider answered.' }))
const selectProvider = vi.fn()
const testAssistantProvider = vi.fn(async () => ({ ok: true, message: 'node ok' }))

const local: BrowserProvider = { kind: 'anthropic', id: 'p-1', label: 'Work', model: 'm-1', apiKey: 'sk-1' }
const browserProvider: AssistantProvider = {
  provider_id: 'p-1',
  kind: 'anthropic',
  label: 'Work',
  models: [{ id: 'm-1' }],
  default_model: 'm-1',
  status: 'ready',
  created_at: '2026-08-01T00:00:00Z',
}
const nodeProvider: AssistantProvider = {
  provider_id: 'p-2',
  kind: 'chatgpt',
  label: 'Codex subscription',
  models: [],
  default_model: null,
  status: 'pending',
  created_at: '2026-08-01T00:00:00Z',
}

// A tab reload can leave a summary behind without the key it needs.
const keyless: BrowserProvider = { kind: 'anthropic', id: 'p-3', label: 'Stale', model: 'm-1', apiKey: '' }
const staleProvider: AssistantProvider = { ...browserProvider, provider_id: 'p-3', label: 'Stale' }

const providers = ref<AssistantProvider[]>([browserProvider, nodeProvider])
const activeProvider = ref<AssistantProvider | null>(browserProvider)
const currentUser = ref<{ id: string } | null>({ id: 'u-1' })

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const BadgeStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('span', attrs, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': '' }, slots.default?.()) : null),
})
const EmptyStateStub = defineComponent({
  props: { title: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('div', { 'data-empty': '' }, [props.title, slots.default?.()]),
})
const FormStub = defineComponent({
  emits: ['done', 'cancel'],
  setup: (_, { emit }) => () =>
    h('div', { 'data-form': '' }, [h('button', { onClick: () => emit('done') }, 'Save provider')]),
})
const RefreshStub = defineComponent(() => () => h('button', { 'aria-label': 'Refresh providers' }))
const GateStub = defineComponent({
  emits: ['done'],
  setup: (_, { emit }) => () => h('div', { 'data-gate': '' }, [h('button', { onClick: () => emit('done') }, 'Passphrase set')]),
})
const VaultStub = defineComponent(() => () => h('div', { 'data-vault': '' }))
const SpinnerStub = defineComponent(() => () => h('span', { 'data-spinner': '' }))
const IconStub = defineComponent(() => () => h('i'))
const icons = new Proxy({}, { get: () => IconStub })
const LinkStub = defineComponent({
  props: { to: { type: Object, default: () => ({}) } },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const AssistantProviders = compileClientComponent(new URL('./AssistantProviders.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { info: String }, setup: (p, { slots }) => () => h('div', [p.info, slots.actions?.()]) })),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogFooter.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStateStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/components/ui/RefreshButton.vue': moduleDefault(RefreshStub),
  '@/components/ui/Spinner.vue': moduleDefault(SpinnerStub),
  './ProviderForm.vue': moduleDefault(FormStub),
  './ProviderIcon.vue': moduleDefault(IconStub),
  './VaultGate.vue': moduleDefault(GateStub),
  'vue-router': { RouterLink: LinkStub },
  './providerKinds': ProviderKinds,
  '@/composables/useAruna': { useAruna: () => ({ currentUser, sessionEpoch: ref(1) }) },
  '@/composables/useAssistantChat': {
    useAssistantChat: () => ({ provider: activeProvider, selectProvider }),
  },
  '@/composables/useAssistantProviders': {
    useAssistantProviders: () => ({
      providers,
      loading: ref(false),
      error: ref(null),
      load,
      remove,
      move,
      check,
      direct: (id: string) => (id === 'p-1' ? local : id === 'p-3' ? keyless : null),
      storageOf: (id: string) => (id === 'p-1' ? 'session' : id === 'p-3' ? 'node' : null),
    }),
  },
  '@/composables/useUserVault': { useUserVault: () => ({ state: vaultState }) },
  '@/composables/aruna/state': { apiBaseUrl: ref('https://node.test'), authToken: ref('t') },
  '@/lib/api': { testAssistantProvider, CENTRAL_PROVIDER_ID: 'central' },
  '@/lib/stateBadge': StateBadge,
  '@/lib/utils': { errorMessage },
})

function menuItem(root: Parameters<typeof content>[0], label: string) {
  return button(root, label)
}

beforeEach(() => {
  load.mockClear()
  remove.mockClear()
  move.mockClear()
  vaultState.value = 'absent'
  check.mockClear()
  selectProvider.mockClear()
  testAssistantProvider.mockClear()
  providers.value = [browserProvider, nodeProvider]
  activeProvider.value = browserProvider
  currentUser.value = { id: 'u-1' }
})

describe('AssistantProviders', () => {
  it('lists every provider with its status chip and the default marker', async () => {
    providers.value = [browserProvider, nodeProvider, staleProvider]
    const { root } = await mountApp(AssistantProviders)
    const text = content(root)

    expect(text).toContain('Work')
    expect(text).toContain('Codex subscription')
    expect(text).toContain('Ready')
    expect(text).toContain('Pending sign-in')
    expect(text).toContain('Needs key')
    expect(text).toContain('Default')
    // The row shows where the credential is kept: this session, sealed on the node, or the node's own.
    expect(text).toContain('This browser session')
    expect(text).toContain('Sealed on this node')
    expect(text).toContain('Node')
  })

  it('moves a session key to the node once the passphrase exists', async () => {
    vaultState.value = 'unlocked'
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Move to this node'))

    expect(move).toHaveBeenCalledWith('p-1', 'node')
  })

  it('asks for the passphrase before the first key goes to the node', async () => {
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Move to this node'))

    expect(move).not.toHaveBeenCalled()
    expect(content(root)).toContain('Move Work to this node')
    await click(button(root, 'Passphrase set'))

    expect(move).toHaveBeenCalledWith('p-1', 'node')
    expect(() => element(root, (node) => node.props['data-gate'] !== undefined)).toThrow()
  })

  it('unlocks a locked vault in place so its providers show', async () => {
    vaultState.value = 'locked'
    const { root } = await mountApp(AssistantProviders)

    expect(content(root)).toContain('Your vault is locked. Its providers stay hidden.')
    expect(() => element(root, (node) => node.props['data-gate'] !== undefined)).toThrow()
    await click(button(root, 'Unlock'))
    expect(element(root, (node) => node.props['data-gate'] !== undefined)).toBeTruthy()

    vaultState.value = 'unlocked'
    await flush()
    expect(content(root)).not.toContain('Your vault is locked.')
    expect(() => element(root, (node) => node.props['data-gate'] !== undefined)).toThrow()
  })

  it('shows no unlock notice while the vault is open or absent', async () => {
    vaultState.value = 'unlocked'
    const { root } = await mountApp(AssistantProviders)
    expect(content(root)).not.toContain('Your vault is locked.')
  })

  it('offers no node storage when the node cannot keep keys', async () => {
    vaultState.value = 'unsupported'
    const { root } = await mountApp(AssistantProviders)

    expect(() => menuItem(root, 'Move to this node')).toThrow()
    expect(content(root)).toContain('never sent to Aruna')
  })

  it('moves a sealed key back into this browser session', async () => {
    providers.value = [browserProvider, nodeProvider, staleProvider]
    vaultState.value = 'unlocked'
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Move to this browser session'))

    expect(move).toHaveBeenCalledWith('p-3', 'session')
  })

  it('opens the add dialog from the primary button', async () => {
    const { root } = await mountApp(AssistantProviders)
    expect(() => element(root, (node) => node.props['data-form'] !== undefined)).toThrow()

    await click(button(root, 'Add provider'))

    expect(element(root, (node) => node.props['data-form'] !== undefined)).toBeDefined()
    expect(content(root)).toContain('Add provider')
  })

  it('closes the dialog once the form reports a saved provider', async () => {
    const { root } = await mountApp(AssistantProviders)
    await click(button(root, 'Add provider'))
    await click(button(root, 'Save provider'))

    expect(() => element(root, (node) => node.props['data-form'] !== undefined)).toThrow()
  })

  it('asks for confirmation before removing a provider', async () => {
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Remove'))

    expect(remove).not.toHaveBeenCalled()
    expect(content(root)).toContain('Remove Work?')

    await click(element(root, (node) => node.tag === 'button' && node.props.variant === 'destructive'))

    expect(remove).toHaveBeenCalledWith('p-1')
  })

  it('makes a ready provider the default from its row menu', async () => {
    activeProvider.value = nodeProvider
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Set as default'))

    expect(selectProvider).toHaveBeenCalledWith('p-1')
  })

  it('tests a browser provider without touching the node', async () => {
    const { root } = await mountApp(AssistantProviders)
    await click(menuItem(root, 'Test connection'))

    expect(check).toHaveBeenCalledWith(local)
    expect(testAssistantProvider).not.toHaveBeenCalled()
    expect(content(root)).toContain('The provider answered.')
  })

  it('offers to add a provider when none is configured', async () => {
    providers.value = []
    const { root } = await mountApp(AssistantProviders)

    expect(content(root)).toContain('No providers yet.')
  })
})
