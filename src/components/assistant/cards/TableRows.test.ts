import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import * as ObjectLinks from '@/lib/assistant/objectLinks'
import * as TableView from '@/lib/assistant/tableView'
import * as ThingLinks from '@/lib/assistant/thingLinks'
import * as StateBadge from '@/lib/stateBadge'
import * as Terms from '@/lib/terms'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const width = ref(900)
const Link = defineComponent({ props: { to: { type: Object, default: null } }, setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()) })
const Field = defineComponent({ props: { modelValue: { type: String, default: '' } }, emits: ['update:modelValue'], setup: (_, { emit }) => () => h('input', { onInput: (value: string) => emit('update:modelValue', value) }) })
const Pager = defineComponent({ props: { page: Number, pageSize: Number, total: Number, compact: Boolean }, emits: ['update:page', 'update:pageSize'], setup: (props, { emit }) => () => h('nav', { 'data-total': props.total, 'data-compact': props.compact, onTurn: (page: number) => emit('update:page', page) }) })
const TableRows = compileClientComponent(new URL('./TableRows.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ width }) },
  '@/components/assistant/ObjectLink.vue': moduleDefault(Link),
  '@/components/assistant/ThingLink.vue': moduleDefault(Link),
  '@/components/ui/Input.vue': moduleDefault(Field),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/StatusPill.vue': moduleDefault(defineComponent({ props: { state: { type: String, default: '' }, tone: { type: String, default: '' } }, setup: (props) => () => h('b', { 'data-tone': props.tone }, props.state) })),
  '@/lib/assistant/objectLinks': ObjectLinks,
  '@/lib/assistant/tableView': TableView,
  '@/lib/assistant/thingLinks': ThingLinks,
  '@/lib/stateBadge': StateBadge,
  '@/lib/terms': Terms,
})

const COLUMNS = ['Run', 'State', 'Size', 'Sent']
const ROWS = Array.from({ length: 23 }, (_, index) => [`Run ${index + 1}`, index % 2 ? 'succeeded' : 'failed', (index + 1) * 1024, '2026-01-05T10:00:00Z'])
const mount = async (props: Record<string, unknown> = {}) => (await mountApp(TableRows, { props: { columns: COLUMNS, rows: ROWS, ...props } })).root
const cells = (root: HostNode, column: number) => nodes(root).filter((node) => node.tag === 'tr' && node.children.some((child) => child.tag === 'td')).map((row) => content(row.children.filter((child) => child.tag === 'td')[column]!))
const heading = (root: HostNode, name: string) => element(root, (node) => node.tag === 'button' && node.props.title === `Sort by ${name}`)

describe('TableRows', () => {
  it('turns pages of ten and starts over when the order changes', async () => {
    const root = await mount()
    expect(cells(root, 0)).toEqual(ROWS.slice(0, 10).map((row) => row[0]))
    ;(element(root, (node) => node.tag === 'nav').props.onTurn as (page: number) => void)(3)
    await flush()
    expect(cells(root, 0)).toEqual(['Run 21', 'Run 22', 'Run 23'])
    await click(heading(root, 'Size'))
    // A number is read from the top first.
    expect(cells(root, 2).slice(0, 2)).toEqual(['23\u00a0KiB', '22\u00a0KiB'])
    await click(heading(root, 'Size'))
    expect(cells(root, 2)[0]).toBe('1\u00a0KiB')
  })

  it('finds rows by the words they show', async () => {
    const root = await mount()
    ;(element(root, (node) => node.tag === 'input').props.onInput as (value: string) => void)('run 2')
    await flush()
    expect(cells(root, 0)).toEqual(['Run 2', 'Run 20', 'Run 21', 'Run 22', 'Run 23'])
    ;(element(root, (node) => node.tag === 'input').props.onInput as (value: string) => void)('nothing')
    await flush()
    expect(content(root)).toContain('No row matches')
  })

  it('shows states as pills and opens the page of a linked row', async () => {
    const root = await mount({ rows: ROWS.slice(0, 2), links: [{ kind: 'run', id: '01A' }, { kind: 'elsewhere', id: 'x' }] })
    expect(nodes(root).filter((node) => node.tag === 'b').map((node) => [content(node), node.props['data-tone']])).toEqual([['Failed', 'failed'], ['Completed', 'done']])
    expect(nodes(root).filter((node) => node.tag === 'a').map((node) => node.props['data-to'])).toEqual(['{"name":"compute","query":{"tab":"monitor","run":"01A"},"hash":"#monitor-runs"}'])
    // A short table needs neither a field nor a pager.
    expect(nodes(root).some((node) => node.tag === 'nav' || node.tag === 'input')).toBe(false)
  })

  it('leaves columns that do not fit to the large view', async () => {
    width.value = 300
    const root = await mount()
    expect(cells(root, 0)).toHaveLength(10)
    const more = element(root, (node) => node.props['data-more-columns'] !== undefined)
    expect(content(more).trim()).toMatch(/^[12] more columns?$/)
    expect(content(await mount({ large: true }))).toContain('Sent')
    width.value = 900
  })
})
