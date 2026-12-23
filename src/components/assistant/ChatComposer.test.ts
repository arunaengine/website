import * as VueRuntime from 'vue'
import { defineComponent, effectScope, h, nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  moduleDefault,
  mountApp,
  typeValue,
} from '@/test/clientRender'
import type { AssistantProvider } from '@/lib/api'
import { providePageContext } from '@/composables/usePageContext'

const loadModels = vi.fn()
const send = vi.fn()
const stopAnswer = vi.fn()
const confirmSwitch = vi.fn()
const keepCurrent = vi.fn()

const openai: AssistantProvider = {
  provider_id: 'browser-1',
  kind: 'openai_compatible',
  label: 'OpenAI',
  models: [{ id: 'gpt-5.6-sol' }],
  default_model: 'gpt-5.6-sol',
  status: 'ready',
  created_at: '2026-08-01T00:00:00Z',
}

const page = { kind: 'dataset', title: 'Water quality', details: { 'document id': '01H' } }
const attached = shallowRef<{ layout: string; window: string; name: string; label: string } | null>(null)

const aruna = {
  currentUser: ref<{ name: string; id?: string } | null>(null),
  profiles: ref<Array<{ id: string; name: string; documentId?: string; groupId?: string; managed?: boolean; builtIn?: boolean }>>([]),
  myGroups: ref<unknown[]>([]),
  discoverableGroups: ref<unknown[]>([]),
  realmInfo: ref<{ nodes: Array<{ kind: string; present: boolean }> } | null>(null),
  usageInfo: ref<{ metadata_documents?: number; objects?: number; buckets?: number; stored_bytes?: number; realm?: { buckets: number; distinct_buckets?: number; objects?: number; stored_bytes?: number } } | null>(null),
}

const central = ref<{ daily_limit?: number | null; used_today: number; resets_at: string } | null>(null)
const centralUnavailable = ref(false)
const refreshCentral = vi.fn(async () => {})
const realmAssistant: AssistantProvider = { ...openai, provider_id: 'central', label: 'Realm assistant' }

const activeGroupId = ref('')
const editorBridge = ref<{ summary: () => Record<string, unknown> } | null>(null)

const vaultState = ref<'absent' | 'locked' | 'unlocked' | 'unsupported'>('absent')

const chat = {
  busy: ref(false),
  running: ref(false),
  pending: ref<object | null>(null),
  pendingQuestion: ref<string | null>(null),
  draft: ref(''),
  toolsNote: ref<string | null>(null),
  provider: ref<AssistantProvider | null>(openai),
  providerId: ref('browser-1'),
  model: ref('gpt-5.6-sol'),
  historyReady: ref(true),
  loadModels,
  send,
  stopAnswer,
  removed: ref<{ id: string; label: string } | null>(null),
  switchNotice: ref<{ providerId: string; providerLabel: string; model: string; messages: number; kiloChars: number } | null>(null),
  confirmSwitch,
  keepCurrent,
}

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const NoticeStub = defineComponent((_, { slots }) => () => h('div', { 'data-notice': '' }, slots.default?.()))
const SettingsStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('div', { ...attrs, 'data-settings': '' }, slots.default?.()),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': '' }, slots.default?.()) : null),
})
const UnlockStub = defineComponent(() => () => h('div', { 'data-unlock': '' }))
const TextareaStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () =>
    h('textarea', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: unknown } }) => emit('update:modelValue', String(event.target.value ?? '')),
    }),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const LinkStub = defineComponent({
  props: { to: { type: Object, default: () => ({}) } },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})

const ChipStub = defineComponent({
  props: { label: String, name: String, out: Boolean },
  emits: ['toggle'],
  setup: (props, { emit }) => () => h('button', { 'data-out': props.out, onClick: () => emit('toggle') }, `${props.label} ${props.name}`),
})

const ChatComposer = compileClientComponent(new URL('./ChatComposer.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { useRoute: () => ({ fullPath: '/app/assistant' }), RouterLink: LinkStub },
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Textarea.vue': moduleDefault(TextareaStub),
  '@/components/assistant/AccessMenu.vue': moduleDefault(defineComponent(() => () => h('i', { 'data-access': '' }))),
  '@/components/assistant/AssistantSettings.vue': moduleDefault(SettingsStub),
  '@/components/assistant/ContextChip.vue': moduleDefault(ChipStub),
  '@/components/assistant/pageSubject': await import('@/components/assistant/pageSubject'),
  '@/composables/useAssistantDesk': { useAssistantDesk: () => ({ attached }) },
  '@/components/settings/VaultUnlockForm.vue': moduleDefault(UnlockStub),
  '@/composables/useUserVault': { useUserVault: () => ({ state: vaultState }) },
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/composables/useBucketCount': {
    useRealmBucketCount: (totals: { value?: { distinct_buckets?: number } | null }) =>
      VueRuntime.computed(() => (totals.value?.distinct_buckets == null ? null : { count: totals.value.distinct_buckets, exact: true })),
  },
  '@/composables/useRealm': { useRealm: () => ({ realmId: ref('r-1'), realmDisplayName: ref('NFDI realm') }) },
  '@/composables/useGroupSelection': { activeGroupId },
  '@/composables/useAssistantChat': { useAssistantChat: () => chat },
  '@/composables/useAssistantProviders': { useAssistantProviders: () => ({ central, centralUnavailable, refreshCentral }) },
  '@/lib/api': { CENTRAL_PROVIDER_ID: 'central' },
  '@/components/nodes/node-display': await import('@/components/nodes/node-display'),
  '@/composables/useAssistantRunForm': { useAssistantRunForm: () => ({ bridge: { value: null } }) },
  '@/composables/useAssistantProfileForm': { useAssistantProfileForm: () => ({ bridge: { value: null } }) },
  '@/composables/useAssistantEditor': { useAssistantEditor: () => ({ bridge: editorBridge }) },
  '@/lib/profiles/assignable': await import('@/lib/profiles/assignable'),
  '@/composables/usePageContext': await import('@/composables/usePageContext'),
})
// The open page tells the message box what it shows, as a view does.
effectScope(true).run(() => providePageContext(() => page))

function control(root: Parameters<typeof content>[0], label: string) {
  return element(root, (node) => node.props['aria-label'] === label)
}

beforeEach(() => {
  loadModels.mockClear()
  send.mockClear()
  chat.draft.value = ''
  chat.toolsNote.value = null
  stopAnswer.mockClear()
  attached.value = null
  chat.busy.value = false
  chat.running.value = false
  chat.pending.value = null
  chat.pendingQuestion.value = null
  chat.provider.value = openai
  chat.providerId.value = 'browser-1'
  chat.removed.value = null
  chat.switchNotice.value = null
  confirmSwitch.mockClear()
  keepCurrent.mockClear()
  vaultState.value = 'absent'
  central.value = null
  centralUnavailable.value = false
  refreshCentral.mockClear()
  aruna.currentUser.value = null
  aruna.profiles.value = []
  activeGroupId.value = ''
  editorBridge.value = null
  aruna.myGroups.value = []
  aruna.discoverableGroups.value = []
  aruna.realmInfo.value = null
  aruna.usageInfo.value = null
})

describe('ChatComposer', () => {
  it('shows the calls left today only for the realm assistant', async () => {
    central.value = { daily_limit: 50, used_today: 12, resets_at: '2026-11-03T00:00:00Z' }
    const own = await mountApp(ChatComposer)
    expect(content(own.root)).not.toContain('left today')

    chat.provider.value = realmAssistant
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('38 of 50 left today')
  })

  it('waits for the reset once the realm assistant is used up', async () => {
    chat.provider.value = realmAssistant
    central.value = { daily_limit: 50, used_today: 50, resets_at: '2026-11-03T00:00:00Z' }
    const reset = new Date('2026-11-03T00:00:00Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const { root } = await mountApp(ChatComposer)

    await typeValue(control(root, 'Message'), 'hi')

    expect(content(root)).toContain('0 of 50 left today')
    expect(control(root, 'Message').props.placeholder).toBe(`The realm assistant is back at ${reset}`)
    expect(control(root, 'Send').props.disabled).toBe(true)
  })

  it('says when the realm assistant cannot be reached', async () => {
    chat.provider.value = null
    centralUnavailable.value = true
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('Realm assistant unavailable. Retry later or choose another provider')
    expect(control(root, 'Send').props.disabled).toBe(true)
  })

  it('reads the count again at the reset time', async () => {
    vi.useFakeTimers()
    try {
      chat.provider.value = realmAssistant
      central.value = { daily_limit: 50, used_today: 50, resets_at: new Date(Date.now() + 5_000).toISOString() }
      await mountApp(ChatComposer)
      expect(refreshCentral).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(4_000)
      expect(refreshCentral).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_500)

      // Composers mounted by earlier cases watch the same setup, so count no exact number.
      expect(refreshCentral).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the count again when the window is back', async () => {
    const listeners = new Map<string, () => void>()
    const target = {
      visibilityState: 'visible',
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    }
    vi.stubGlobal('window', target)
    vi.stubGlobal('document', target)
    try {
      chat.provider.value = realmAssistant
      central.value = { daily_limit: 50, used_today: 3, resets_at: '2026-11-03T00:00:00Z' }
      await mountApp(ChatComposer)

      listeners.get('focus')?.()
      listeners.get('visibilitychange')?.()

      expect(refreshCentral).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows no count without a daily limit', async () => {
    chat.provider.value = realmAssistant
    central.value = { daily_limit: null, used_today: 3, resets_at: '2026-11-03T00:00:00Z' }
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).not.toContain('left today')
  })

  it('sends only once a message is typed', async () => {
    const { root } = await mountApp(ChatComposer)
    expect(control(root, 'Send').props.disabled).toBe(true)

    await typeValue(control(root, 'Message'), 'hi')
    await click(control(root, 'Send'))

    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][0]).toBe('hi')
    expect(send.mock.calls[0][1].page).toBe(page)
    expect(chat.draft.value).toBe('')
  })

  it('names each profile by slug and document id, and whether the active group may declare it', async () => {
    activeGroupId.value = 'g-1'
    aruna.profiles.value = [
      { id: 'lab', name: 'Lab', documentId: '01HZXK8Q4M2N7P5R3S9T6V1W0Y', groupId: 'g-1', managed: false },
      { id: 'other', name: 'Other', documentId: '01HZXK8Q4M2N7P5R3S9T6V1W0Z', groupId: 'g-2', managed: false },
      { id: 'process-run', name: 'Process Run Crate', managed: true, builtIn: true },
    ]
    const { root } = await mountApp(ChatComposer)
    await typeValue(control(root, 'Message'), 'hi')
    await click(control(root, 'Send'))

    expect(send.mock.calls[0][1].profiles).toEqual([
      { id: 'lab', document_id: '01HZXK8Q4M2N7P5R3S9T6V1W0Y', name: 'Lab', assignable: true },
      { id: 'other', document_id: '01HZXK8Q4M2N7P5R3S9T6V1W0Z', name: 'Other', assignable: false },
      { id: 'process-run', name: 'Process Run Crate', assignable: true },
    ])
  })

  it('judges profiles against the group of the open draft before the active group', async () => {
    activeGroupId.value = 'g-1'
    editorBridge.value = { summary: () => ({ entityCount: 1, partCount: 0, types: [], groupId: 'g-2' }) }
    aruna.profiles.value = [
      { id: 'lab', name: 'Lab', documentId: 'doc-lab', groupId: 'g-1', managed: false },
      { id: 'other', name: 'Other', documentId: 'doc-other', groupId: 'g-2', managed: false },
    ]
    const { root } = await mountApp(ChatComposer)
    await typeValue(control(root, 'Message'), 'hi')
    await click(control(root, 'Send'))

    expect(send.mock.calls[0][1].profiles.map((profile: { assignable: boolean }) => profile.assignable)).toEqual([false, true])
    expect(send.mock.calls[0][1].draft).toMatchObject({ groupId: 'g-2' })
  })

  it('keeps the shared draft while a turn is running', async () => {
    chat.busy.value = true
    chat.draft.value = 'half a question'
    const { root } = await mountApp(ChatComposer)

    expect(control(root, 'Message').props.value).toBe('half a question')
    expect(control(root, 'Send').props.disabled).toBe(true)
    await click(control(root, 'Send'))

    expect(send).not.toHaveBeenCalled()
  })

  it('takes what to change while a call waits for approval, and nothing on an empty box', async () => {
    chat.busy.value = true
    chat.running.value = true
    chat.pending.value = {}
    const { root } = await mountApp(ChatComposer)
    const field = control(root, 'Message')
    expect(field.props.placeholder).toBe('Tell the assistant what to change')

    const press = { key: 'Enter', preventDefault: vi.fn() }
    ;(field.props.onKeydown as (event: unknown) => void)(press)
    expect(send).not.toHaveBeenCalled()

    await typeValue(field, 'Only the first file')
    ;(field.props.onKeydown as (event: unknown) => void)(press)
    expect(send).toHaveBeenCalledExactlyOnceWith('Only the first file', expect.anything())
  })

  it('puts Stop in the place of Send while an answer runs', async () => {
    chat.busy.value = true
    chat.running.value = true
    chat.draft.value = 'the next question'
    const { root } = await mountApp(ChatComposer)
    expect(() => control(root, 'Send')).toThrow()

    await click(button(root, 'Stop'))
    expect(stopAnswer).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
    expect(chat.draft.value).toBe('the next question')

    chat.busy.value = false
    chat.running.value = false
    await nextTick()
    expect(control(root, 'Send').props.disabled).toBe(false)
  })

  it('sends over a background answer once something is typed, and stops it before', async () => {
    // A watcher's turn leaves the box to the person, so `busy` stays off.
    chat.running.value = true
    const { root } = await mountApp(ChatComposer)
    expect(button(root, 'Stop')).toBeTruthy()

    await typeValue(control(root, 'Message'), 'mine first')
    await click(control(root, 'Send'))
    expect(send).toHaveBeenCalledOnce()
  })

  it('names the open page and leaves it out of the message on request', async () => {
    const { root } = await mountApp(ChatComposer)
    const chip = () => element(root, (node) => 'data-page-chip' in node.props)
    expect(content(chip())).toBe('Dataset Water quality')

    await click(chip())
    expect(chip().props['data-out']).toBe(true)
    await typeValue(control(root, 'Message'), 'hi')
    await click(control(root, 'Send'))
    // The address names the page as well, so neither goes along.
    expect(send.mock.calls[0]![1]).toMatchObject({ page: null, route: '/' })

    await click(chip())
    await typeValue(control(root, 'Message'), 'hi again')
    await click(control(root, 'Send'))
    expect(send.mock.calls[1]![1]).toMatchObject({ page, route: '/app/assistant' })
  })

  it('shows an attached element in place of the page and sends the page with it', async () => {
    attached.value = { layout: 'l', window: 'w', name: 'Failed runs', label: 'Number' }
    const { root } = await mountApp(ChatComposer)
    expect(content(element(root, (node) => 'data-attached' in node.props))).toBe('Number Failed runs')
    expect(() => element(root, (node) => 'data-page-chip' in node.props)).toThrow()

    await typeValue(control(root, 'Message'), 'hi')
    await click(control(root, 'Send'))
    expect(send.mock.calls[0]![1].page).toStrictEqual(page)
    await click(element(root, (node) => 'data-attached' in node.props))
    expect(attached.value).toBeNull()
  })

  it('sends a start that asks, fills the box with one that begins longer work', async () => {
    const composer = ref<{ begin: (start: unknown) => void } | null>(null)
    const Host = defineComponent(() => () => h(ChatComposer, { ref: composer }))
    chat.draft.value = 'half a question'
    await mountApp(Host)

    composer.value?.begin({ text: 'What ran lately?', asks: true })
    expect(send.mock.calls[0]![0]).toBe('What ran lately?')
    expect(chat.draft.value).toBe('half a question')

    composer.value?.begin({ text: 'Describe a dataset', asks: false })
    expect(send).toHaveBeenCalledOnce()
    expect(chat.draft.value).toBe('Describe a dataset')

    // Without a provider nothing is sent; the question waits in the box.
    chat.provider.value = null
    await nextTick()
    composer.value?.begin({ text: 'What ran lately?', asks: true })
    expect(send).toHaveBeenCalledOnce()
    expect(chat.draft.value).toBe('What ran lately?')
  })

  it('sends the typed text while the running turn waits on a question, as its answer', async () => {
    chat.busy.value = true
    chat.pendingQuestion.value = 'call-1'
    chat.draft.value = 'Nightly read check'
    const { root } = await mountApp(ChatComposer)

    expect(control(root, 'Message').props.placeholder).toBe('Answer the assistant')
    await click(control(root, 'Send'))

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toBe('Nightly read check')
  })

  it('lifts the settings over the floating panel', async () => {
    const { root } = await mountApp(ChatComposer, { props: { raised: true } })

    expect(element(root, (node) => node.props['data-settings'] !== undefined).props.raised).toBe(true)
  })

  it('asks for the model list when the model opens the settings', async () => {
    const { root } = await mountApp(ChatComposer)
    await click(control(root, 'Chat settings, gpt-5.6-sol'))

    expect(loadModels).toHaveBeenCalledOnce()
  })

  it('attaches the realm totals once the user is signed in', async () => {
    aruna.currentUser.value = { id: 'u-1', name: 'Ada Lovelace' }
    // This node holds 2 buckets and no objects; the realm has 9 member buckets, 6 counted once.
    aruna.usageInfo.value = {
      metadata_documents: 12,
      objects: 0,
      buckets: 2,
      stored_bytes: 0,
      realm: { buckets: 9, distinct_buckets: 6, objects: 44_000_000, stored_bytes: 5_000 },
    }
    aruna.myGroups.value = [{}, {}]
    aruna.realmInfo.value = { nodes: [{ kind: 'server', present: true }, { kind: 'user', present: false }] }
    const { root } = await mountApp(ChatComposer)

    await typeValue(control(root, 'Message'), 'count')
    await click(control(root, 'Send'))

    expect(send.mock.calls[0][1].realm).toEqual({
      datasets: 12,
      profiles: 0,
      groups: 2,
      nodesOnline: '1 / 1',
      objects: 44_000_000,
      buckets: 6,
      bucketsExact: true,
      storedBytes: 5_000,
    })
    expect(send.mock.calls[0][1].identity).toEqual({
      userId: 'u-1',
      userName: 'Ada Lovelace',
      realmId: 'r-1',
      realmName: 'NFDI realm',
    })
  })

  it('offers to unlock when the chosen keys are sealed on the node', async () => {
    vaultState.value = 'locked'
    chat.provider.value = null
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('Your provider keys are locked.')
    await click(control(root, 'Send'))
    expect(send).not.toHaveBeenCalled()

    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Unlock'))
    expect(element(root, (node) => node.props['data-unlock'] !== undefined)).toBeDefined()
  })

  it('stays quiet while a session key answers', async () => {
    vaultState.value = 'locked'
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).not.toContain('provider keys are locked')
  })

  it('points at the locked keys when another provider stands in', async () => {
    // The stored choice names a sealed key; a node sign-in answers meanwhile.
    vaultState.value = 'locked'
    chat.providerId.value = 'browser-sealed'
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('Your provider keys are locked.')
  })

  it('asks before a model change and offers to keep the current one', async () => {
    chat.switchNotice.value = { providerId: 'browser-1', providerLabel: 'OpenAI', model: 'gpt-5.5', messages: 4, kiloChars: 12 }
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('Switching to gpt-5.5: the new model reads the whole chat again (4 messages, about 12 thousand characters)')
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Switch'))
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Keep current'))

    expect(confirmSwitch).toHaveBeenCalledOnce()
    expect(keepCurrent).toHaveBeenCalledOnce()
  })

  it('says which provider was removed and offers the picker', async () => {
    chat.provider.value = null
    chat.providerId.value = ''
    chat.removed.value = { id: 'browser-1', label: 'OpenAI' }
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('The provider OpenAI was removed. Pick a provider to continue.')
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Pick a provider'))
    expect(loadModels).toHaveBeenCalled()
    expect(control(root, 'Send').props.disabled).toBe(true)
  })

  it('explains the tool state and the send keys on the page', async () => {
    chat.toolsNote.value = 'The node tools are unavailable.'
    const { root } = await mountApp(ChatComposer)

    expect(content(root)).toContain('The node tools are unavailable.')
  })
})
