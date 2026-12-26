import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Preview from '@/lib/applets/preview'
import * as Rights from '@/lib/applets/rights'
import * as States from '@/lib/applets/states'
import * as Versions from '@/lib/applets/versions'
import * as Utils from '@/lib/utils'
import type { Applet } from '@/lib/api/applets'
import { fakeWorkspace } from '../testing'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const ConfirmStub = defineComponent({
  props: { open: Boolean, title: String, description: String, error: String, busy: Boolean },
  emits: ['confirm', 'update:open'],
  setup: (props, { emit }) => () => (props.open
    ? h('div', { 'data-confirm': props.title, 'data-busy': props.busy }, [props.description, props.error ?? '', h('button', { 'data-confirm-go': '', onClick: () => emit('confirm') }), h('button', { 'data-confirm-close': '', onClick: () => emit('update:open', false) })])
    : null),
})

const rollbackVersion = vi.fn()
const takeDown = vi.fn()
let workspace = fakeWorkspace()

const VersionsTab = compileClientComponent(new URL('./AppletVersions.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ConfirmDialog.vue': moduleDefault(ConfirmStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Plain('button')),
  '@/components/ui/DropdownMenuSeparator.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('div', props.title) })),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent((_, { slots }) => () => h('header', slots.actions?.()))),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: String }, setup: (props) => () => h('span', props.state) })),
  '@/components/compute/KindTile.vue': moduleDefault(Empty),
  '@/components/plugins/usePlugins': { usePersonName: () => (id: string) => id },
  '@/composables/useAruna': { useAruna: () => ({ userInfo: ref(null) }) },
  '@/lib/api/applets': { rollbackVersion, takeDown },
  '@/lib/applets/preview': Preview,
  '@/lib/applets/rights': Rights,
  '@/lib/applets/states': States,
  '@/lib/applets/versions': Versions,
  '@/lib/utils': Utils,
  '../workspace': { useWorkspace: () => workspace },
  './ChangesDialog.vue': moduleDefault(Empty),
  './ReleaseDialog.vue': moduleDefault(Empty),
  './RequestDialog.vue': moduleDefault(Empty),
})

const VERSIONS: Applet['versions'] = [
  { version: 1, commit: 'c1c1c1c1', state: 'approved', created_by: 'u1', created_at: '2026-11-20T08:00:00Z', approved_by: 'u2' },
  { version: 2, commit: 'c2c2c2c2', state: 'approved', created_by: 'u1', created_at: '2026-11-21T08:00:00Z', approved_by: 'u2' },
]

const marked = (root: HostNode, key: string) => element(root, (node) => node.props[key] !== undefined)
const has = (root: HostNode, key: string) => nodes(root).some((node) => node.props[key] !== undefined)
const inRow = (root: HostNode, version: number, label: string) => button(element(root, (node) => node.props['data-version-row'] === version), label)

// The busy control follows the change that runs, as the record marks it.
function acting(base: ReturnType<typeof fakeWorkspace>) {
  const change = base.change
  base.change = async (key, call, done) => {
    base.record.acting.value = key
    try {
      return await change(key, call, done)
    } finally {
      base.record.acting.value = ''
    }
  }
  return base
}

beforeEach(() => {
  rollbackVersion.mockReset()
  takeDown.mockReset()
  workspace = acting(fakeWorkspace({ applet: { versions: VERSIONS, live_version: 2 } }))
})

describe('the versions of an applet', () => {
  it('rolls back only after the question, shows it busy while it runs and keeps its failure inside', async () => {
    const { root, app } = await mountApp(VersionsTab)
    expect(() => inRow(root, 2, 'Roll back to this version')).toThrow()
    await click(inRow(root, 1, 'Roll back to this version'))
    expect(marked(root, 'data-confirm').props['data-confirm']).toBe('Roll back to version 1?')
    expect(rollbackVersion).not.toHaveBeenCalled()

    workspace.failNext.value = 'The revision changed.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The revision changed.')

    let answer: (value: Applet) => void = () => {}
    rollbackVersion.mockReturnValue(new Promise((done) => (answer = done)))
    const sent = click(marked(root, 'data-confirm-go'))
    await flush()
    expect(marked(root, 'data-confirm').props['data-busy']).toBe(true)
    expect(content(marked(root, 'data-confirm'))).not.toContain('The revision changed.')
    answer({ ...workspace.applet.value, live_version: 1 })
    await sent
    await flush()
    expect(rollbackVersion).toHaveBeenCalledWith(workspace.applet.value.applet_id, 1, 3, expect.anything())
    expect(has(root, 'data-confirm')).toBe(false)
    app.unmount()
  })

  it('says that a paused applet serves the version only once it is resumed', async () => {
    workspace = fakeWorkspace({ applet: { versions: VERSIONS, live_version: null, lifecycle: 'paused' } })
    const change = vi.spyOn(workspace, 'change')
    const { root, app } = await mountApp(VersionsTab)
    await click(inRow(root, 1, 'Roll back to this version'))
    expect(content(marked(root, 'data-confirm'))).toContain('It serves version 1 once it is resumed, with the access and grants approved now.')
    rollbackVersion.mockResolvedValue({ ...workspace.applet.value, live_version: 1 })
    await click(marked(root, 'data-confirm-go'))
    await flush()
    expect((await change.mock.results[0]!.value).text).toBe('Version 1 is chosen. Submit reads is paused and serves it once it is resumed.')
    app.unmount()
  })

  it('says what taking the live version down does and starts the next question without the old failure', async () => {
    const { root, app } = await mountApp(VersionsTab)
    await click(inRow(root, 2, 'Take this version down'))
    expect(content(marked(root, 'data-confirm'))).toContain('It is live, so the applet pauses until another version is approved or rolled back to, and then resumed.')
    workspace.failNext.value = 'The node did not answer.'
    await click(marked(root, 'data-confirm-go'))
    expect(content(marked(root, 'data-confirm'))).toContain('The node did not answer.')
    await click(marked(root, 'data-confirm-close'))
    expect(has(root, 'data-confirm')).toBe(false)

    await click(inRow(root, 1, 'Take this version down'))
    expect(content(marked(root, 'data-confirm'))).not.toContain('The node did not answer.')
    takeDown.mockResolvedValue({ ...workspace.applet.value, versions: [{ ...VERSIONS[0]!, state: 'taken_down' }, VERSIONS[1]!] })
    await click(marked(root, 'data-confirm-go'))
    expect(takeDown).toHaveBeenCalledWith(workspace.applet.value.applet_id, 1, 3, expect.anything())
    expect(has(root, 'data-confirm')).toBe(false)
    expect(() => inRow(root, 1, 'Take this version down')).toThrow()
    app.unmount()
  })
})
