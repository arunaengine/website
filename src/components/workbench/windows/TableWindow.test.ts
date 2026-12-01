import * as VueRuntime from 'vue'
import { computed, defineComponent, h, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element as find, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { checkModel, evaluate, parseExpression, type Fields, type Row } from '../expression'
import { namingOf } from '../sources'

vi.mock('@/composables/aruna/state', async (importOriginal) => ({ ...(await importOriginal<object>()), nodeClientReady: vi.fn() }))
const Element = await import('../element')

const Empty = defineComponent(() => () => null)
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Pager = defineComponent({
  props: { page: Number, total: Number },
  emits: ['update:page'],
  setup: (props, { emit }) => () => h('nav', { 'data-pager': props.total }, [h('button', { onClick: () => emit('update:page', (props.page ?? 1) + 1) }, 'Next page')]),
})
const Stage = defineComponent({ props: { stage: Object }, setup: (props) => () => h('p', { 'data-stage': (props.stage as { stage: string }).stage }) })

const FIELDS: Fields = { name: 'text', kind: 'text', state: 'text', node: 'text', started: 'date', ended: 'date', minutes: 'minutes' }
const runs: Row[] = Array.from({ length: 14 }, (_, index) => ({
  name: index === 0 ? 'align-01HZX4Q8M0R6SN2KXW7Y3T5B9C-reads-of-the-drought-trial' : `run ${String(index).padStart(2, '0')}`,
  kind: 'Workflow run', state: index % 3 ? 'Completed' : 'Failed', node: 'Giessen compute 1', started: null, ended: null, minutes: index * 10,
}))

// One element window: its settings, what its view shows and its window frame.
const expr = ref('')
const focused = ref(false)
const missing = ref<string[]>([])
const partial = ref(false)
const failed = ref<string | null>(null)
const subtitle = ref<string | null>(null)
const model = computed(() => checkModel(parseExpression(expr.value), FIELDS, 'runs'))
const view = {
  naming: computed(() => namingOf('runs', 'Plant genomics')),
  checked: model,
  missing,
  note: ref<string | null>(null),
  stage: computed(() => (failed.value ? { stage: 'unavailable', message: failed.value } : { stage: 'shown', result: evaluate(model.value, runs, FIELDS), partial: partial.value })),
}
const win = { fallback: ref(''), focused, subtitle }
const settings = computed(() => ({ expr: expr.value }))

const TableWindow = compileClientComponent(new URL('./TableWindow.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useMediaQuery: () => shallowRef(true) },
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/lib/formatCount': await import('@/lib/formatCount'),
  '@/lib/utils': await import('@/lib/utils'),
  '../element': { columnWriter: Element.columnWriter, useElementWindow: () => ({ win, view, settings }) },
  '../expression': await import('../expression'),
  '../elements/ElementTools.vue': moduleDefault(Empty),
  '../elements/StageNote.vue': moduleDefault(Stage),
  '../elements/fit': await import('../elements/fit'),
})

const cells = (root: HostNode) => nodes(root).filter((node) => node.tag === 'tr').map((row) => nodes(row).filter((node) => node.tag === 'td' || node.tag === 'th').map((cell) => content(cell)))
const foot = (root: HostNode) => content(find(root, (node) => 'data-foot' in node.props))

async function show(text: string, change: () => void = () => {}) {
  expr.value = text
  focused.value = false
  missing.value = []
  partial.value = false
  failed.value = null
  change()
  const mounted = await mountApp(TableWindow)
  await flush()
  return mounted
}

describe('a Table on the Desk', () => {
  it('shows the chosen columns, each value in its column\'s format, and shortens a long ID in the middle', async () => {
    const mounted = await show('select name, minutes from runs order by minutes limit 3')
    expect(cells(mounted.root)).toEqual([
      ['Name', 'Duration'],
      ['align-01HZX4Q8M0R6\u2026-the-drought-trial', '0\u00a0min'],
      ['run 01', '10\u00a0min'],
      ['run 02', '20\u00a0min'],
    ])
    expect(foot(mounted.root)).toBe('3 of 14\u00a0rows')
    expect(win.fallback.value).toBe('Your runs and workflow runs in Plant genomics')
    mounted.app.unmount()
  })

  it('pages every row in full screen and goes back to the first page when the expression changes', async () => {
    const mounted = await show('select name from runs order by minutes', () => (focused.value = true))
    expect(cells(mounted.root)).toHaveLength(11)
    expect(find(mounted.root, (node) => node.tag === 'nav').props['data-pager']).toBe(14)
    await click(find(mounted.root, (node) => node.tag === 'button' && content(node) === 'Next page'))
    expect(cells(mounted.root).slice(1).map(([name]) => name)).toEqual(['run 10', 'run 11', 'run 12', 'run 13'])

    expr.value = 'select name from runs order by minutes desc'
    await flush()
    expect(cells(mounted.root)[1]).toEqual(['run 13'])
    expect(foot(mounted.root)).toBe('14\u00a0rows')
    mounted.app.unmount()
  })

  it('counts the rows its conditions keep against the rows it read', async () => {
    const mounted = await show("select name from runs where state = 'Failed'")
    expect(foot(mounted.root)).toBe('5\u00a0rows, from 14')
    mounted.app.unmount()
  })

  it('names the nodes that did not answer and says when no row matches', async () => {
    const mounted = await show("select name from runs where state = 'Running'", () => {
      partial.value = true
      missing.value = ['Giessen compute 2']
    })
    expect(content(find(mounted.root, (node) => 'data-partial' in node.props))).toBe('Giessen compute 2 did not answer. These are the rows of the nodes that answered.')
    expect(content(find(mounted.root, (node) => 'data-empty' in node.props))).toBe('No rows match.Change the conditions in the settings.')
    mounted.app.unmount()
  })

  it('shows the stage of a source it cannot read, never an empty table', async () => {
    const mounted = await show('select name from runs', () => (failed.value = 'Giessen compute 1 did not answer.'))
    expect(find(mounted.root, (node) => 'data-stage' in node.props).props['data-stage']).toBe('unavailable')
    expect(nodes(mounted.root).some((node) => node.tag === 'table')).toBe(false)
    mounted.app.unmount()
  })
})
