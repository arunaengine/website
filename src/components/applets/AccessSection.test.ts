import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Access from '@/lib/applets/access'
import * as Asking from '@/lib/applets/asking'
import * as Rights from '@/lib/applets/rights'
import * as Utils from '@/lib/utils'
import { NO_GRANTS } from '@/lib/applets/testing'
import type { GuestPolicy } from '@/lib/api/applets'
import { fakeWorkspace, HOSTING } from './testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Shown = defineComponent({ inheritAttrs: false, props: { open: Boolean }, setup: (props, { attrs, slots }) => () => (props.open ? h('div', attrs, slots.default?.()) : null) })
const SwitchStub = defineComponent({ inheritAttrs: false, props: { checked: Boolean }, emits: ['update:checked'], setup: (props, { attrs, emit }) => () => h('button', { ...attrs, 'data-switch': String(props.checked), onClick: () => emit('update:checked', !props.checked) }) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, description: String },
  emits: ['confirm'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-confirm': props.title }, [props.description, h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') })]) : null),
})
const GuestsStub = defineComponent({
  props: { open: Boolean },
  emits: ['save'],
  setup: (props, { emit }) => () => (props.open ? h('div', { 'data-guests-dialog': '', onClick: () => emit('save', GUESTS, (text: string | null) => saved.push(text)) }) : null),
})

const GUESTS: GuestPolicy = { in_frames: false, cpu_cores: 2, ram_bytes: 4 * 1024 ** 3, walltime_ms: 3_600_000, file_bytes: 1024 ** 3, hourly: 5, daily: 20, expiry_days: 30 }
const saved: Array<string | null> = []
const requestApproval = vi.fn()
const setGuests = vi.fn()
let workspace = fakeWorkspace()

const Section = compileClientComponent(new URL('./AccessSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/Dialog.vue': moduleDefault(Shown),
  '@/components/ui/DialogClose.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/lib/api/applets': { requestApproval, setGuests },
  '@/lib/applets/access': Access,
  '@/lib/applets/asking': Asking,
  '@/lib/applets/rights': Rights,
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  './GuestsDialog.vue': moduleDefault(GuestsStub),
  './workspace': { useWorkspace: () => workspace },
})

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
const takesFiles = { ...NO_GRANTS, submissions: { bucket: 'inbox', prefix: 'reads/' } }

beforeEach(() => {
  requestApproval.mockReset().mockResolvedValue(null)
  setGuests.mockReset().mockImplementation(async (_id: string, guests: GuestPolicy | null) => ({ ...workspace.applet.value, guests }))
  saved.length = 0
})

describe('who may open an applet', () => {
  it('says the access now and the access a waiting version asks for', async () => {
    const pending = { version: 2, access: 'group_members' as const, grants: NO_GRANTS, origins: [], requested_by: 'u1', requested_at: '2026-11-20T08:00:00Z' }
    workspace = fakeWorkspace({ applet: { pending } })
    const { root } = await mountApp(Section)

    expect(content(marked(root, 'data-applet-access-now'))).toBe('Anyone with the address')
    expect(content(marked(root, 'data-applet-access-asked'))).toBe('Version 2 waits for approval for members of the group.')
  })

  it('asks for approval of the chosen access with everything else as it is', async () => {
    workspace = fakeWorkspace()
    const { root } = await mountApp(Section)
    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Change'))
    const radios = nodes(root).filter((node) => node.tag === 'input' && node.props.type === 'radio')
    ;(radios[0]!.props.onChange as () => void)()
    await flush()
    await click(marked(root, 'data-applet-access-save'))

    expect(requestApproval).toHaveBeenCalledTimes(1)
    expect(requestApproval.mock.calls[0]![1]).toEqual({ version: 1, access: 'private', grants: NO_GRANTS, origins: [] })
    expect(has(root, 'data-applet-access-save')).toBe(false)
  })

  it('offers no change to a reader and none without a hosting node', async () => {
    workspace = fakeWorkspace({ access: { write: false } })
    expect(nodes((await mountApp(Section)).root).some((node) => node.tag === 'button' && content(node) === 'Change')).toBe(false)
    workspace = fakeWorkspace({ settings: { hosting: null } })
    expect(nodes((await mountApp(Section)).root).some((node) => node.tag === 'button' && content(node) === 'Change')).toBe(false)
  })

  it('shows guests only for an applet that takes in files or starts work', async () => {
    workspace = fakeWorkspace()
    expect(has((await mountApp(Section)).root, 'data-applet-guests')).toBe(false)
    workspace = fakeWorkspace({ applet: { grants: takesFiles } })
    expect(content((await mountApp(Section)).root)).toContain('A group admin sets this.')
  })

  it('says that files are still deleted after guests were turned off', async () => {
    workspace = fakeWorkspace({ applet: { grants: takesFiles } })
    expect(content((await mountApp(Section)).root)).not.toContain('deleted')
    const guest_deletion_at = new Date(2027, 0, 24, 12).toISOString()
    for (const grants of [takesFiles, NO_GRANTS]) {
      workspace = fakeWorkspace({ access: { admin: true }, applet: { grants, guest_deletion_at } })
      const { root } = await mountApp(Section)
      expect(content(root)).toContain('Files that guests sent before are deleted, not before 24 Jan 2027.')
      expect(nodes(root).some((node) => node.props['aria-label'] === 'Guests may send forms')).toBe(grants === takesFiles)
    }
  })

  it('says before guests are turned off what becomes of their files', async () => {
    const guest_deletion_at = new Date(2027, 0, 24, 12).toISOString()
    for (const [applet, text] of [
      [{ guests: GUESTS, guest_deletion_at }, 'Files they sent before are still deleted, not before 24 Jan 2027.'],
      [{ guests: GUESTS }, 'Files they sent before are kept 30 days.'],
      [{ guests: { ...GUESTS, expiry_days: 0 } }, 'What they sent stays.'],
    ] as const) {
      workspace = fakeWorkspace({ access: { admin: true }, applet: { grants: takesFiles, ...applet } })
      const { root } = await mountApp(Section)
      await click(element(root, (node) => node.props['aria-label'] === 'Guests may send forms'))
      expect(content(marked(root, 'data-confirm'))).toBe(`People without an account can no longer send forms and files. ${text}`)
    }
  })

  it('lets a group admin turn guests on with caps and off again', async () => {
    workspace = fakeWorkspace({ access: { admin: true }, applet: { grants: takesFiles } })
    const { root } = await mountApp(Section)
    await click(element(root, (node) => node.props['aria-label'] === 'Guests may send forms'))
    await click(marked(root, 'data-guests-dialog'))
    expect(setGuests.mock.calls[0]![1]).toEqual(GUESTS)
    expect(saved).toEqual([null])
    expect(content(root)).toContain('Guests may not submit')

    await click(element(root, (node) => node.props['aria-label'] === 'Guests may send forms'))
    await click(marked(root, 'data-confirm-go'))
    expect(setGuests.mock.calls[1]![1]).toBeNull()
    expect(has(root, 'data-confirm')).toBe(false)
  })

  it('does not save the guest form over settings that changed since it was opened', async () => {
    workspace = fakeWorkspace({ access: { admin: true }, applet: { grants: takesFiles, revision: 3 } })
    const { root } = await mountApp(Section)
    await click(element(root, (node) => node.props['aria-label'] === 'Guests may send forms'))
    workspace.record.applet.value = { ...workspace.record.applet.value, revision: 4 }
    await flush()
    await click(marked(root, 'data-guests-dialog'))
    expect(setGuests.mock.calls[0]![2]).toBe(3)
  })

  it('says a node without guest submissions and offers no switch there', async () => {
    workspace = fakeWorkspace({ access: { admin: true }, applet: { grants: takesFiles }, settings: { hosting: { ...HOSTING, guests: false } } })
    const { root } = await mountApp(Section)
    expect(content(root)).toContain('This node takes no guest submissions.')
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Guests may send forms')).toBe(false)
  })
})
