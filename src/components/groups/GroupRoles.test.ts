import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PermissionPaths from './permission-paths'
import * as GroupAdmin from '@/lib/groupAdmin'
import * as PermissionGlob from '@/lib/permissionGlob'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, confirmAsked, confirmDialog, content, element, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const deleteGroupRole = vi.fn(() => Promise.resolve())

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const BuilderStub = defineComponent({
  props: { role: Object, initialPublic: Boolean },
  setup: (props) => () => h('section', { 'data-builder': props.initialPublic ? 'public' : 'members' }, 'builder'),
})

const DialogStub = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('div', { role: 'dialog' }, slots.default?.()) : null),
})

const roles = compileClientComponent(new URL('./GroupRoles.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/plugins/ActionMenu.vue': { __esModule: true, default: defineComponent({ props: { name: String, groups: Array }, emits: ['pick'], setup: (props, { emit }) => () => h('nav', (props.groups as Array<Array<{ key: string; label: string }>>).flat().map((action) => h('button', { 'aria-label': `${action.label} ${props.name}`, onClick: () => emit('pick', action.key) }))) }) },
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({ emits: ['update:page'], setup: (_, { emit }) => () => h('button', { 'aria-label': 'Next page', onClick: () => emit('update:page', 2) }) })),
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@/components/ui/Input.vue': moduleDefault(defineComponent(() => () => null)),
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Slotted('div')),
  '@/components/ui/IconTile.vue': moduleDefault(IconStub),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(confirmDialog()),
  '@/components/ui/Dialog.vue': moduleDefault(DialogStub),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/settings/SectionBar.vue': moduleDefault(defineComponent({ props: { count: String }, setup: (props, { slots }) => () => h('header', { 'data-count': props.count }, [slots.default?.(), slots.actions?.()]) })),
  '@/components/ui/Spinner.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (p) => () => h('b', p.label) })),
  './RoleBuilder.vue': moduleDefault(BuilderStub),
  './permission-paths': PermissionPaths,
  '@/composables/useAruna': { useAruna: () => ({ deleteGroupRole, saving: ref(false) }) },
  '@/lib/groupAdmin': GroupAdmin,
  '@/lib/permissionGlob': PermissionGlob,
  '@/lib/utils': Utils,
})

const PREFIX = '/realm-1/g/g-1/'
const group = {
  display_name: 'Reef lab',
  group_id: 'g-1',
  realm_id: 'realm-1',
  roles: [
    { role_id: 'r-admin', name: 'admin', permissions: { [`${PREFIX}**`]: 'WRITE' }, assigned_users: ['u-1'] },
    {
      role_id: 'r-study',
      name: 'study',
      permissions: { [`${PREFIX}data/**`]: 'READ', [`${PREFIX}data/node-1/study/**`]: 'WRITE', [`${PREFIX}meta/reports/x`]: 'READ' },
      assigned_users: ['u-1', 'u-2'],
    },
    { role_id: 'r-public', name: 'public', permissions: { [`${PREFIX}data/node-1/open/**`]: 'READ' }, public: true },
  ],
}

async function render(target: object = group) {
  const host = defineComponent({ setup: () => () => h(roles, { group: target, canManage: true }) })
  const { root, errors } = await mountApp(host)
  expect(errors).toEqual([])
  return root
}

// The names of the scopes that a phone shows above the list are left out here.
const phoneGrid = (root: ReturnType<typeof nodes>[number]) => nodes(root).filter((node) => /\bgrid\b.*sm:hidden/.test(String(node.props.class)))
function headers(root: ReturnType<typeof nodes>[number]): string[] {
  return nodes(root).filter((node) => node.tag === 'th').map((node) => phoneGrid(node).reduce((text, names) => text.replace(content(names), ''), content(node)).trim())
}

describe('group roles table', () => {
  it('keeps one column per broad scope and counts narrower paths as custom', async () => {
    const root = await render()

    expect(headers(root)).toEqual(['Role', 'Group-wide access', 'Data', 'Custom', 'Assigned', 'Actions'])
    const study = element(root, (node) => node.tag === 'tr' && content(node).includes('study'))
    expect(content(study)).toContain('write')
    expect(content(study)).toContain('2 rules')
    expect(content(study)).not.toContain('files in "study/"')
    const open = element(root, (node) => node.tag === 'tr' && content(node).includes('public'))
    expect(content(open)).toContain('Everyone')
    expect(content(open)).toContain('read')
    expect(content(open)).toContain('1 rule')
  })

  it('names the scopes once on a phone and gives every role its level below them', async () => {
    const root = await render()
    const [names, ...levels] = phoneGrid(root).map((grid) => grid.children.map((child) => content(child)).filter(Boolean))
    expect(names).toEqual(['Data'])
    // Group-wide write reaches the data too; a role without a level says so.
    expect(levels).toEqual([['Write'], ['None'], ['Read']])
  })

  it('shows the wait on the Delete of the role being deleted, sends it once and frees it when it fails', async () => {
    let refuse: (err: unknown) => void = () => {}
    deleteGroupRole.mockReturnValueOnce(new Promise<void>((_, reject) => (refuse = reject)))
    const root = await render()
    const row = (name: string) => element(root, (node) => node.tag === 'tr' && content(node).includes(name))
    const remove = (name: string) => nodes(root).find((node) => node.tag === 'button' && node.props['aria-label'] === `Delete ${name}`)
    await click(remove('study')!)
    expect(deleteGroupRole).not.toHaveBeenCalled()
    await confirmAsked(root, 'Delete the role study')
    await flush()
    // While one is on its way no row offers its menu, so nothing else can be sent.
    expect(content(row('study'))).toContain('Deleting the role')
    expect(content(row('public'))).not.toContain('Deleting the role')
    expect([remove('study'), remove('public')]).toEqual([undefined, undefined])
    expect(deleteGroupRole).toHaveBeenCalledTimes(1)
    refuse(new Error('role still assigned'))
    await flush()
    expect(remove('study')).toBeDefined()
    expect(content(root)).toContain('role still assigned')
    // The refusal stays readable once the question is closed.
    await click(button(root, 'Close it'))
    expect(content(root)).toContain('role still assigned')
  })

  it('shows the first page once the last role of the second one is deleted', async () => {
    const target = ref({ ...group, roles: Array.from({ length: 11 }, (_, index) => ({ role_id: `r-${index}`, name: `role ${10 + index}`, permissions: {}, assigned_users: [] })) })
    const { root } = await mountApp(defineComponent(() => () => h(roles, { group: target.value, canManage: true })))
    const rows = () => nodes(root).filter((node) => node.tag === 'tr').slice(1)
    await click(element(root, (node) => node.props['aria-label'] === 'Next page'))
    expect(rows()).toHaveLength(1)
    target.value = { ...target.value, roles: target.value.roles.slice(0, 10) }
    await flush()
    expect(rows()).toHaveLength(10)
  })

  it('names every custom rule in a modal', async () => {
    const root = await render()
    expect(nodes(root).some((node) => node.props.role === 'dialog')).toBe(false)

    await click(element(root, (node) => node.props['aria-label'] === 'Show the custom rules of study'))

    const modal = element(root, (node) => node.props.role === 'dialog')
    expect(content(modal)).toContain('Custom rules of "study"')
    expect(content(modal)).toContain('files in "study/" on node node-1')
    expect(content(modal)).toContain('the dataset "reports/x"')
    expect(content(modal)).toContain(`${PREFIX}data/node-1/study/**`)
    expect(content(modal)).not.toContain('data/**\n')
  })

  it('opens the builder as a public role from the menu of New role', async () => {
    const root = await render()

    await click(element(root, (node) => node.tag === 'button' && content(node).includes('Public role')))

    expect(element(root, (node) => node.props['data-builder'] !== undefined).props['data-builder']).toBe('public')
  })

  it('combines group-wide and scope rules using node precedence (deny > write > read)', async () => {
    const root = await render({
      ...group,
      roles: [
        { role_id: 'r-writer', name: 'writer', permissions: { [`${PREFIX}**`]: 'WRITE', [`${PREFIX}data/**`]: 'READ' }, assigned_users: ['u-1'] },
        { role_id: 'r-nested', name: 'nested', permissions: { [`${PREFIX}data/**`]: 'DENY', [`${PREFIX}data/node-1/study/**`]: 'WRITE' }, assigned_users: ['u-1'] },
        { role_id: 'r-blocked', name: 'blocked', permissions: { [`${PREFIX}**`]: 'DENY', [`${PREFIX}data/**`]: 'WRITE' }, assigned_users: ['u-1'] },
      ],
    })

    const cells = (name: string) =>
      nodes(element(root, (node) => node.tag === 'tr' && content(node).includes(name)))
        .filter((node) => node.tag === 'td')
        .map((td) => content(td).trim())
    expect(cells('writer')[2]).toBe('write')
    expect(cells('blocked')[2]).toBe('deny')
    expect(cells('nested').join(' ')).not.toContain('write')
    // Sorted alphabetically: blocked, nested, then writer.
    const [, ...levels] = phoneGrid(root).map((grid) => grid.children.map((child) => content(child)).filter(Boolean))
    expect(levels).toEqual([['Deny'], ['Deny'], ['Write']])
  })

  it('counts a wildcard rule at the paths it covers', async () => {
    const root = await render({
      ...group,
      roles: [
        { role_id: 'r-1', name: 'reports', permissions: { [`${PREFIX}meta/reports/*`]: 'DENY', [`${PREFIX}meta/reports/june`]: 'WRITE' }, assigned_users: ['u-1'] },
        { role_id: 'r-2', name: 'tables', permissions: { [`${PREFIX}data/n/b/*.csv`]: 'DENY', [`${PREFIX}data/n/b/report[[]1[]].csv`]: 'WRITE' }, assigned_users: ['u-1'] },
      ],
    })

    for (const name of ['reports', 'tables']) {
      const row = content(element(root, (node) => node.tag === 'tr' && content(node).includes(name)))
      expect(row, name).toContain('deny')
      expect(row, name).not.toContain('write')
    }
  })
})
