import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, type Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { approvalText } from '@/lib/assistant/approvalText'
import * as formatCount from '@/lib/formatCount'
import * as peekLines from '@/lib/assistant/peekLines'
import type { ApprovalRequest } from '@/lib/assistant/types'

const icons = { thingIcon: () => ({ render: () => null }) }
const ButtonStub = defineComponent({ inheritAttrs: false, props: { variant: String }, setup: (props, { attrs, slots }) => () => h('button', { ...attrs, 'data-variant': props.variant }, slots.default?.()) })
const NoticeStub = defineComponent({ props: { tone: String }, setup: (props, { slots }) => () => h('p', { 'data-notice': props.tone }, slots.default?.()) })
const TileStub = defineComponent({ props: { tone: String }, setup: (props) => () => h('i', { 'data-tile': props.tone }) })
const DetailsStub = defineComponent({ emits: ['close'], setup: (_, { emit }) => () => h('dialog', { onClick: () => emit('close') }) })
const Facts = compileClientComponent(new URL('./ApprovalFacts.vue', import.meta.url), { vue: VueRuntime })
const Files = compileClientComponent(new URL('./ApprovalFiles.vue', import.meta.url), { vue: VueRuntime })
const Peek = compileClientComponent(new URL('./ContentPeek.vue', import.meta.url), {
  vue: VueRuntime, '@/lib/assistant/peekLines': peekLines, '@/lib/formatCount': formatCount, '@/lib/codeHighlight': { highlightHtml: async (code: string) => (code.includes('import') ? code.replaceAll('import', '<b>import</b>') : null) },
})
const ApprovalCard = compileClientComponent(new URL('./ApprovalCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ height: ref(0) }) },
  '@/components/assistant/ApprovalDetails.vue': moduleDefault(DetailsStub),
  '@/components/assistant/ApprovalFacts.vue': moduleDefault(Facts),
  '@/components/assistant/ApprovalFiles.vue': moduleDefault(Files),
  '@/components/assistant/ContentPeek.vue': moduleDefault(Peek),
  '@/components/assistant/things': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/PageTile.vue': moduleDefault(TileStub),
  '@/composables/useApproval': { useApproval: (request: Ref<ApprovalRequest>) => computed(() => approvalText(request.value)) },
  '@/composables/useAssistantChat': { loadStored: async () => null },
  '@/lib/assistant/peekLines': peekLines,
  '@/lib/formatCount': formatCount,
})

const decide = vi.fn()
const show = (request: Omit<ApprovalRequest, 'id'>, more: Record<string, unknown> = {}) =>
  mountApp(ApprovalCard, { props: { pending: { request: { id: 'c1', ...request }, always: false, place: 1, total: 1, decide, rename: vi.fn(), ...more } } })
const folder = { name: 'write_object', input: { bucket: 'soil', key: 'raw/', text: '' } }
const attribute = (root: HostNode, name: string) => nodes(root).flatMap((node) => (name in node.props ? [node.props[name]] : []))
const past = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await flush() }

beforeEach(() => { vi.useFakeTimers(); decide.mockClear() })
afterEach(() => vi.useRealTimers())

describe('ApprovalCard', () => {
  it('takes no press in its first moments', async () => {
    const { root } = await show(folder)
    expect(button(root, 'Approve').props.disabled).toBe(true)
    expect(button(root, 'Decline').props.disabled).toBe(true)
    // A press that reaches the button anyway decides nothing.
    await click(button(root, 'Approve'))
    await past(600)
    await click(button(root, 'Approve'))
    expect(decide).not.toHaveBeenCalled()

    await past(200)
    expect(button(root, 'Approve').props.disabled).toBe(false)
    await click(button(root, 'Approve'))
    expect(decide).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('decides nothing by itself, however long it waits, nor when it goes away', async () => {
    const { app } = await show(folder)
    await past(60 * 60_000)
    app.unmount()
    expect(decide).not.toHaveBeenCalled()
  })

  it('declines with its own button', async () => {
    const { root } = await show(folder)
    await past(800)
    await click(button(root, 'Decline'))
    expect(decide).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('names the action, the thing and its place, and the turn of several', async () => {
    const { root } = await show(folder, { place: 2, total: 3 })
    expect(content(element(root, (node) => node.tag === 'h3'))).toBe('Create folder “raw”')
    expect(content(root)).toContain('2 of 3')
    expect(content((await show(folder)).root)).not.toContain('1 of 1')
  })

  it('wears red and says what is lost only where something is', async () => {
    const { root } = await show({ name: 'delete_dataset', input: { id: 'd' } })
    expect(button(root, 'Approve').props['data-variant']).toBe('destructive')
    expect(attribute(root, 'data-tile')).toEqual(['danger'])
    expect(attribute(root, 'data-notice')).toEqual(['error'])
    expect(content(root)).toContain('This cannot be undone.')
    const calm = await show(folder)
    expect(button(calm.root, 'Approve').props['data-variant']).toBe('default')
    expect(attribute(calm.root, 'data-notice')).toEqual([])
  })

  it('shows the first lines of a script and opens the rest', async () => {
    const script = Array.from({ length: 30 }, (_, at) => `line ${at + 1}`).join('\n')
    const { root } = await show({ name: 'run_script', input: { runtime: 'bash', bucket: 'soil', script } })
    expect(content(root)).toContain('line 4')
    expect(content(root)).not.toContain('line 5')
    expect(content(root)).toContain('26 more lines')
    await click(button(root, 'All details'))
    expect(nodes(root).some((node) => node.tag === 'dialog')).toBe(true)
    await click(element(root, (node) => node.tag === 'dialog'))
    expect(nodes(root).some((node) => node.tag === 'dialog')).toBe(false)
  })

  it('colors a script whose shown lines end with an empty one', async () => {
    const { root } = await show({ name: 'run_script', input: { runtime: 'python-uv', script: 'import a\nimport b\nimport c\n\nx = 1' } })
    await past(0)
    expect(attribute(root, 'innerHTML')).toEqual(['<b>import</b> a', '<b>import</b> b', '<b>import</b> c', ''])
  })

  it('shows the worded changes of a builder with their labels in gray and the whole line as text', async () => {
    const { root } = await show({ name: 'propose_desk_element', input: {}, title: 'Add a Number to the Desk', changes: ['Place: 8 steps wide', 'Every day at 02:00 CET.'] })
    expect(nodes(root).filter((node) => node.tag === 'li').map((node) => content(node))).toEqual(['Place: 8 steps wide', 'Every day at 02:00 CET.'])
  })

  it('draws markup of a call as text', async () => {
    const { root } = await show({ name: 'tune_probe', input: { note: '<img src=x onerror=alert(1)>' } })
    expect(content(root)).toContain('<img src=x onerror=alert(1)>')
    expect(attribute(root, 'innerHTML')).toEqual([])
  })
})
