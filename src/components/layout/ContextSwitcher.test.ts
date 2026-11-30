import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const currentUser = ref<Record<string, unknown> | null>({ id: 'u-1' })
const myGroups = ref([
  { id: 'group-a', name: 'Water quality' },
  { id: 'group-b', name: 'Soil archive' },
])
const active = ref('group-a')
const setActiveGroup = vi.fn((id: string) => {
  active.value = id
})
const setRealm = vi.fn()
const desktopMode = ref(false)
const realm = ref({ id: 'realm-1', name: 'Demo realm', shortName: 'Demo', color: '#336699' })
const realms = ref([
  { id: 'realm-1', name: 'Demo realm', shortName: 'Demo', color: '#336699' },
  { id: 'realm-2', name: 'Archive realm', shortName: 'Archive', color: '#993366' },
])

const Passthrough = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const CopyStub = defineComponent({
  props: { value: { type: String, default: '' }, label: { type: String, default: '' } },
  setup: (props) => () => h('button', { 'aria-label': props.label, 'data-value': props.value }),
})
const RouterLinkStub = defineComponent({
  props: { to: { type: [String, Object], default: '' } },
  setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
})
const DialogStub = defineComponent({
  props: { open: { type: Boolean, default: false } },
  setup: (props, { slots }) => () => (props.open ? h('div', { 'data-dialog': 'open' }, slots.default?.()) : null),
})
const pickedRealm = { realmId: 'realm-2', name: 'Archive realm', portalUrl: 'https://archive.example/' }
const PickerStub = defineComponent({
  props: { excludeRealmId: { type: String, default: '' } },
  emits: ['pick'],
  setup: (props, { emit }) => () =>
    h('button', { 'data-picker': props.excludeRealmId, onClick: () => emit('pick', pickedRealm) }, 'Pick archive'),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const ContextSwitcher = compileClientComponent(new URL('./ContextSwitcher.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: RouterLinkStub, },
  '@lucide/vue': icons,
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuLabel.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSub.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSubTrigger.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenuSubContent.vue': moduleDefault(Passthrough),
  '@/components/ui/CopyButton.vue': moduleDefault(CopyStub),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogDescription.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogHeader.vue': moduleDefault(Passthrough),
  '@/components/ui/DialogTitle.vue': moduleDefault(Passthrough),
  '@/components/federation/RealmPicker.vue': moduleDefault(PickerStub),
  '@/composables/useAruna': { useAruna: () => ({ currentUser, myGroups }) },
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@/composables/useRealm': {
    useRealm: () => ({
      realm,
      realmDisplayName: computed(() => realm.value.name),
      realmId: computed(() => realm.value.id),
      activeRealmId: computed(() => realm.value.id),
      accessibleRealms: realms,
      myMemberships: ref([{ userId: 'u-1', realmId: 'realm-1', role: 'realm-admin', since: '' }]),
      setRealm,
    }),
  },
  '@/composables/useGroupSelection': {
    activeGroupId: computed(() => active.value),
    setActiveGroup,
  },
  '@/lib/desktop': { isDesktop: () => desktopMode.value },
  '@/lib/utils': Utils,
})

beforeEach(() => {
  currentUser.value = { id: 'u-1' }
  myGroups.value = [
    { id: 'group-a', name: 'Water quality' },
    { id: 'group-b', name: 'Soil archive' },
  ]
  active.value = 'group-a'
  realm.value = { id: 'realm-1', name: 'Demo realm', shortName: 'Demo', color: '#336699' }
  setActiveGroup.mockClear()
  setRealm.mockClear()
  desktopMode.value = false
})

describe('ContextSwitcher', () => {
  it('finds a group of a long membership list by name and shows one page of them', async () => {
    myGroups.value = Array.from({ length: 10_000 }, (_, index) => ({ id: `group-${index}`, name: `Lab ${index}` }))
    const { root } = await mountApp(ContextSwitcher)
    const rows = () => nodes(root).filter((node) => node.tag === 'button' && content(node).startsWith('Lab '))
    expect(rows()).toHaveLength(10)

    const find = element(root, (node) => node.props['aria-label'] === 'Find a group')
    ;(find.props['onUpdate:modelValue'] as (value: string) => void)('Lab 9999')
    await flush()
    expect(rows().map((node) => content(node))).toEqual([expect.stringContaining('Lab 9999')])
    await click(rows()[0]!)
    expect(setActiveGroup).toHaveBeenCalledWith('group-9999')
  })

  it('names the active group and switches to another', async () => {
    const { root } = await mountApp(ContextSwitcher)
    expect(content(root)).toContain('Water quality')
    expect(content(root)).toContain('Demo realm· realm-1Water quality')

    await click(element(root, (node) => content(node).includes('Soil archive') && node.tag === 'button'))

    expect(setActiveGroup).toHaveBeenCalledWith('group-b')
    expect(content(root)).toContain('Soil archive')
  })

  it('switches the realm from the submenu', async () => {
    const { root } = await mountApp(ContextSwitcher)
    expect(content(root)).toContain('Realm: Demo realm')

    await click(element(root, (node) => content(node).includes('Archive realm') && node.tag === 'button'))

    expect(setRealm).toHaveBeenCalledWith('realm-2')
    expect(element(root, (node) => node.props['aria-label'] === 'Copy realm id').props['data-value'])
      .toBe('realm-1')
  })

  it('opens another realm in its own portal', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign } })
    const { root } = await mountApp(ContextSwitcher)
    expect(content(root)).not.toContain('Change realm')
    await click(element(root, (node) => content(node).includes('Other realms') && node.tag === 'button'))
    const picker = element(root, (node) => node.props['data-picker'] !== undefined)
    expect(picker.props['data-picker']).toBe('realm-1')
    await click(picker)
    expect(assign).toHaveBeenCalledWith('https://archive.example/')
    vi.unstubAllGlobals()
  })

  it('offers no realm change inside the desktop app', async () => {
    desktopMode.value = true
    const { root } = await mountApp(ContextSwitcher)

    expect(content(root)).not.toContain('Other realms')
    expect(content(root)).not.toContain('Change realm')
    expect(content(root)).toContain('realm-1')
  })

  it('offers the group id and the groups page', async () => {
    const { root } = await mountApp(ContextSwitcher)

    expect(element(root, (node) => node.props['aria-label'] === 'Copy group id').props['data-value'])
      .toBe('group-a')
    expect(JSON.parse(String(element(root, (node) => node.tag === 'a').props['data-to'])))
      .toEqual({ name: 'groups' })
  })

  it('keeps the realm name and short id above the group', async () => {
    realm.value = { ...realm.value, id: 'AbCdEfGh-full-realm-id' }
    const { root } = await mountApp(ContextSwitcher)

    const label = element(root, (node) => content(node).includes('Water quality') && node.tag === 'span'
      && String(node.props.class ?? '').includes('flex-col'))
    expect(String(label.props.class)).not.toContain('hidden')
    const line = element(label, (node) => node.props.title === 'AbCdEfGh-full-realm-id')
    expect(String(line.props.class)).not.toContain('uppercase')
    expect(content(line)).toContain('Demo realm')
    expect(content(line)).toContain('· AbCdEfGh')
    expect(content(line)).not.toContain('full-realm-id')
    // A phone keeps the room for the realm name; the id stays in the title.
    const id = element(line, (node) => node.tag === 'span' && content(node).trim() === '· AbCdEfGh')
    expect(String(id.props.class)).toContain('max-sm:hidden')
  })

  it('shows the realm in its own colour', async () => {
    const { root } = await mountApp(ContextSwitcher)
    expect(nodes(root).some((node) => typeof node.props.style === 'object' && node.props.style
      && (node.props.style as Record<string, string>).backgroundColor === '#336699')).toBe(true)
  })

  it('falls back to the realm without a membership', async () => {
    myGroups.value = []
    const without = await mountApp(ContextSwitcher)
    expect(content(without.root)).toContain('Active realm')
    expect(content(without.root)).toContain('Demo realm')
    expect(content(without.root)).not.toContain('Switch group')
    without.app.unmount()

    myGroups.value = [{ id: 'group-a', name: 'Water quality' }]
    currentUser.value = null
    const signedOut = await mountApp(ContextSwitcher)
    expect(content(signedOut.root)).toContain('Active realm')
    expect(content(signedOut.root)).not.toContain('Manage groups')
    signedOut.app.unmount()
  })
})
