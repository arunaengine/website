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
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const stubs = [
  '@/components/assistant/cards/ArtifactCard.vue',
  '@/components/assistant/cards/ChartCard.vue',
  '@/components/assistant/cards/CodeCard.vue',
  '@/components/assistant/cards/CrateCard.vue',
  '@/components/assistant/cards/DiffCard.vue',
  '@/components/assistant/cards/ActionsCard.vue',
  '@/components/assistant/cards/JobCard.vue',
  '@/components/assistant/cards/ObjectCard.vue',
  '@/components/assistant/cards/StatsCard.vue',
  '@/components/assistant/cards/TableCard.vue',
  '@/components/assistant/cards/TimelineCard.vue',
  '@/components/assistant/cards/TreeCard.vue',
  '@/components/assistant/cards/QuestionCard.vue',
  '@/components/assistant/AssistantMarkdown.vue',
  '@/components/assistant/ToolCallDrawer.vue',
  '@/components/assistant/WorkingDots.vue',
  '@/components/ui/Notice.vue',
]

const modules = { '@/lib/utils': { formatDateTime, relativeTime } }
const FoldRow = compileClientComponent(new URL('./FoldRow.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
})

const MessageList = compileClientComponent(new URL('./MessageList.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/assistant/FoldRow.vue': moduleDefault(FoldRow),
  '@/components/ui/EmptyHint.vue': moduleDefault({ render: () => null }),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ setup: (_, { slots, attrs }) => () => h('button', attrs, slots.default?.()) })),
  ...Object.fromEntries(stubs.map((path) => [path, moduleDefault(PassthroughStub)])),
  ...modules,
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

  it('brings an approval into view from anywhere', async () => {
    // An approval blocks the turn, so it must not stay hidden behind the composer.
    const { root, calls } = await turn({ id: 'c-1', name: 'put_object', input: {}, state: 'running' })
    const node = scroller(root)
    const seen = jumps(node)
    await scrollTo(node, 0)

    calls.value = [{ id: 'c-1', name: 'put_object', input: {}, state: 'approval' }]
    await flush()

    expect(seen).toEqual([{ top: 1000 }])
  })

  it('puts a call that waits for approval at the end of the message, below its text', async () => {
    const calls: ToolCallView[] = [
      { id: 'c-1', name: 'studio_read', input: {}, state: 'done' },
      { id: 'c-2', name: 'studio_apply', input: {}, state: 'approval' },
    ]
    const { root } = await mountApp(MessageList, { props: { messages: [{ id: 'm-1', role: 'assistant', text: 'Here is the plan.', calls }], working: false } })
    const order = nodes(root).flatMap((node) => {
      if (node.props.text === 'Here is the plan.') return ['text']
      const listed = node.props.calls as ToolCallView[] | undefined
      return listed ? [listed.map((call) => call.id).join(',')] : []
    })
    expect(order).toEqual(['c-1', 'text', 'c-2'])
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

  it('dates both sides of a turn quietly', async () => {
    const at = Date.now() - 5 * 60_000
    const { root } = await mountApp(MessageList, {
      props: {
        messages: [
          { id: 'm-1', role: 'user', text: 'Hello', calls: [], at },
          { id: 'm-2', role: 'assistant', text: 'Hi', calls: [], at },
        ],
        working: false,
      },
    })
    const times = nodes(root).filter((node) => node.tag === 'time')

    expect(times).toHaveLength(2)
    expect(times.map((node) => content(node).trim())).toEqual(['5\u00a0min ago', '5\u00a0min ago'])
    for (const node of times) expect(String(node.props.title ?? '')).toBe(formatDateTime(at))
  })

  it('names the model that wrote an answer', async () => {
    const { root } = await mountApp(MessageList, {
      props: {
        messages: [
          { id: 'm-1', role: 'user', text: 'Hello', calls: [], at: 1_756_000_000_000 },
          {
            id: 'm-2',
            role: 'assistant',
            text: 'Hi',
            calls: [],
            at: 1_756_000_000_000,
            model: { providerId: 'p-1', providerLabel: 'OpenAI', model: 'gpt-5.6-sol' },
          },
        ],
        working: false,
        size: 'full',
      },
    })

    expect(content(root)).toContain('gpt-5.6-sol via OpenAI')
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
    expect(nodes(root).filter((node) => node.tag === 'time')).toHaveLength(2)

    await click(row)

    expect(row.props['aria-expanded']).toBe(true)
    expect(nodes(root).filter((node) => node.tag === 'p' && content(node).trim() === text)).toHaveLength(1)
  })

  it('shows what the turn is doing under the answer being written', async () => {
    const { root } = await mountApp(MessageList, {
      props: {
        messages: [
          { id: 'm-1', role: 'user', text: 'Hello', calls: [], at: 1_756_000_000_000 },
          { id: 'm-2', role: 'assistant', text: '', calls: [{ id: 'c-1', name: 'get_job', input: {}, state: 'running' }], at: 1_756_000_000_000 },
        ],
        working: true,
        workingLabel: 'Running get_job',
      },
    })
    const spinners = nodes(root).filter((node) => node.props.label === 'Running get_job')
    const answer = element(root, (node) => String(node.props.class ?? '').includes('space-y-1.5'))

    expect(spinners).toHaveLength(1)
    expect(nodes(answer)).toContain(spinners[0])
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

it('offers a retry on a failed answer', async () => {
  const seen: string[] = []
  const messages: ChatMessage[] = [
    { id: 'u-1', role: 'user', text: 'run it', calls: [], at: 1 },
    { id: 'a-1', role: 'assistant', text: '', calls: [], at: 2, error: '500: boom' },
  ]
  const Host = defineComponent(() => () =>
    h(MessageList, { messages, working: false, onRetry: (id: string) => seen.push(id) }))
  const { root } = await mountApp(Host)
  await click(button(root, 'Retry'))
  expect(seen).toEqual(['a-1'])
})
