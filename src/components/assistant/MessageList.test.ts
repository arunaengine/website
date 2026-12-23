import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
  type HostNode,
} from '@/test/clientRender'
import type { ChatMessage, ToolCallView } from '@/lib/assistant/types'
import { formatDateTime, relativeTime } from '@/lib/utils'

const PassthroughStub = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
// An answer shows its text and hands its retry back up.
const MessageStub = defineComponent({
  props: { message: { type: Object, required: true }, live: Boolean, workingLabel: String },
  emits: ['retry'],
  setup: (props, { emit }) => () => h('article', { 'data-live': props.live, 'data-label': props.workingLabel, onClick: () => emit('retry') }, (props.message as ChatMessage).text),
})
const FoldRow = compileClientComponent(new URL('./FoldRow.vue', import.meta.url), { vue: VueRuntime })
const MessageList = compileClientComponent(new URL('./MessageList.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/assistant/AssistantMessage.vue': moduleDefault(MessageStub),
  '@/components/assistant/FoldRow.vue': moduleDefault(FoldRow),
  '@/components/assistant/WorkingDots.vue': moduleDefault(PassthroughStub),
  '@/components/ui/IconButton.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots, attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }, slots.default?.()) })),
  '@/lib/utils': { formatDateTime, relativeTime },
})

const messages: ChatMessage[] = [
  { id: 'm-1', role: 'user', text: 'Hello', calls: [], at: 1_756_000_000_000 },
  { id: 'm-2', role: 'assistant', text: 'Hi', calls: [], at: 1_756_000_000_000 },
]

function scroller(root: HostNode): HostNode {
  return element(root, (node) => String(node.props.class ?? '').includes('overflow-y-auto'))
}

/** The host tree has no layout, so the scroll numbers are set by hand. */
async function scrollTo(node: HostNode, top: number, height = 1000) {
  Object.assign(node, { scrollHeight: height, scrollTop: top, clientHeight: 400 })
  for (const listener of node.listeners.get('scroll') ?? []) listener({ target: node })
  await flush()
}

function endButton(root: HostNode): HostNode | undefined {
  return nodes(root).find((node) => content(node).trim() === 'Scroll to the end')
}

function jumps(node: HostNode): Array<{ top: number }> {
  const seen: Array<{ top: number }> = []
  Object.assign(node, { scrollTo: (options: { top: number }) => seen.push(options) })
  return seen
}

/** One assistant turn whose single tool call the test then moves along. */
async function turn(call: ToolCallView) {
  const calls = ref<ToolCallView[]>([call])
  const Host = defineComponent(() => () =>
    h(MessageList, { messages: [{ id: 'm-1', role: 'assistant', text: '', calls: calls.value }], working: false }))
  const { root } = await mountApp(Host)
  return { root, calls }
}

describe('MessageList', () => {
  it('offers the way back only after the reader scrolled up', async () => {
    const { root } = await mountApp(MessageList, { props: { messages, working: false } })
    expect(endButton(root)).toBeUndefined()

    await scrollTo(scroller(root), 0)
    expect(endButton(root)).toBeDefined()

    await scrollTo(scroller(root), 600)
    expect(endButton(root)).toBeUndefined()
  })

  it('jumps to the newest turn when the button is used', async () => {
    const { root } = await mountApp(MessageList, { props: { messages, working: false } })
    const jumps: Array<{ top: number }> = []
    Object.assign(scroller(root), { scrollTo: (options: { top: number }) => jumps.push(options) })

    await scrollTo(scroller(root), 0)
    await click(button(root, 'Scroll to the end'))

    expect(jumps).toEqual([{ top: 1000 }])
  })

  it('follows a new card only near the end', async () => {
    const { root, calls } = await turn({ id: 'c-1', name: 'stat_object', input: {}, state: 'running' })
    const node = scroller(root)
    const seen = jumps(node)
    await scrollTo(node, 0)

    calls.value = [{ id: 'c-1', name: 'stat_object', input: {}, state: 'done' }]
    await flush()
    expect(seen).toEqual([])

    await scrollTo(node, 600)
    calls.value = [{
      id: 'c-1',
      name: 'stat_object',
      input: {},
      state: 'done',
      view: { kind: 'object', bucket: 'lorem', key: 'notes/hello.txt' },
    }]
    await flush()

    expect(seen).toEqual([{ top: 1000 }])
  })

  it('keeps the newest question at the top of a long answer, until the reader reads on', async () => {
    const calls = ref<ToolCallView[]>([])
    const Host = defineComponent(() => () => h(MessageList, { messages: [messages[0]!, { ...messages[1]!, calls: calls.value }], working: true }))
    const { root } = await mountApp(Host)
    const node = scroller(root)
    const seen = jumps(node)
    // The question stands 300 px down the list, whatever the list shows now.
    Object.assign(node, {
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => [{ getBoundingClientRect: () => ({ top: 300 - (node as unknown as { scrollTop: number }).scrollTop }) }],
    })
    const step = async (top: number, view?: ToolCallView['view']) => {
      await scrollTo(node, top)
      seen.length = 0
      calls.value = [...calls.value, { id: `c-${calls.value.length}`, name: 'show_chart', input: {}, state: 'done', view }]
      await flush()
      return seen.map((jump) => jump.top)
    }

    expect(await step(600 - 312)).toEqual([])
    Object.assign(node, { clientHeight: 700 })
    await scrollTo(node, 200, 500)
    seen.length = 0
    calls.value = [...calls.value, { id: 'd', name: 'show_chart', input: {}, state: 'done' }]
    await flush()
    expect(seen).toEqual([{ top: 288 }])
    expect(await step(600)).toEqual([1000])
    expect(await step(600, { kind: 'question', title: 'Which?', answers: [], free: true })).toEqual([1000])
  })

  it('shows a model change as a small centred row, not a bubble', async () => {
    const { root } = await mountApp(MessageList, {
      props: {
        messages: [
          { id: 'm-1', role: 'user', text: 'Hello', calls: [], at: 1_756_000_000_000 },
          { id: 'm-2', role: 'user', text: 'Model changed to gpt-5.5', calls: [], at: 1_756_000_000_000, marker: true },
        ],
        working: false,
      },
    })
    const bubbles = nodes(root).filter((node) => String(node.props.class ?? '').includes('rounded-br-sm'))
    const row = element(root, (node) => node.tag === 'span' && content(node).trim() === 'Model changed to gpt-5.5')

    expect(bubbles).toHaveLength(1)
    expect(String(row.props.class)).toContain('rounded-full')
  })

  it('folds a background update like a tool call, not as a bubble', async () => {
    const text = 'Background update: the job 01JOB (read counts) reached the state succeeded.'
    const { root } = await mountApp(MessageList, {
      props: {
        messages: [
          { id: 'm-1', role: 'user', text: 'Hello', calls: [], at: 1_756_000_000_000 },
          { id: 'm-2', role: 'user', text, calls: [], at: 1_756_000_000_000, background: true },
        ],
        working: false,
      },
    })
    const bubbles = nodes(root).filter((node) => String(node.props.class ?? '').includes('rounded-br-sm'))
    const row = element(root, (node) => node.tag === 'button' && 'aria-expanded' in node.props)

    expect(bubbles).toHaveLength(1)
    expect(content(bubbles[0])).toContain('Hello')
    expect(row.props['aria-expanded']).toBe(false)
    expect(content(row)).toContain(text)
    expect(nodes(root).filter((node) => node.tag === 'time')).toHaveLength(1)

    await click(row)

    expect(row.props['aria-expanded']).toBe(true)
  })

  it('tells only the newest answer what is under way', async () => {
    const answers = [messages[1]!, { ...messages[1]!, id: 'm-3' }]
    const { root } = await mountApp(MessageList, { props: { messages: answers, working: true, workingLabel: 'Reading a run' } })
    const shown = nodes(root).filter((node) => node.tag === 'article')

    expect(shown.map((node) => node.props['data-live'])).toEqual([false, true])
    expect(shown[1]?.props['data-label']).toBe('Reading a run')
  })

  it('offers to write only the newest message of the person again', async () => {
    const reused: string[] = []
    const list: ChatMessage[] = [messages[0]!, messages[1]!, { ...messages[0]!, id: 'm-3', text: 'Second' }, { ...messages[0]!, id: 'm-4', text: 'Model changed', marker: true }]
    const Host = defineComponent(() => () => h(MessageList, { messages: list, working: false, onReuse: (text: string) => reused.push(text) }))
    const { root } = await mountApp(Host)
    const buttons = nodes(root).filter((node) => node.props['aria-label'] === 'Put it back into the message box')

    expect(buttons).toHaveLength(1)
    await click(buttons[0]!)
    expect(reused).toEqual(['Second'])
  })

  it('shows the indicator at the end while no answer exists yet', async () => {
    const { root } = await mountApp(MessageList, {
      props: { messages: [messages[0]], working: true, workingLabel: 'Thinking' },
    })

    expect(nodes(root).filter((node) => node.props.label === 'Thinking')).toHaveLength(1)
  })

  it('drops its scroll listener when it goes away', async () => {
    const { app, root } = await mountApp(MessageList, { props: { messages, working: false } })
    const node = scroller(root)
    expect(node.listeners.get('scroll')?.size).toBe(1)

    app.unmount()
    expect(node.listeners.get('scroll')?.size).toBe(0)
  })
})

it('hands the retry of an answer on with its id', async () => {
  const seen: string[] = []
  const messages: ChatMessage[] = [
    { id: 'u-1', role: 'user', text: 'run it', calls: [], at: 1 },
    { id: 'a-1', role: 'assistant', text: '', calls: [], at: 2, error: '500: boom' },
  ]
  const Host = defineComponent(() => () =>
    h(MessageList, { messages, working: false, onRetry: (id: string) => seen.push(id) }))
  const { root } = await mountApp(Host)
  await click(element(root, (node) => node.tag === 'article'))
  expect(seen).toEqual(['a-1'])
})
