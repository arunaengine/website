import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Draw from '@/lib/charts/draw'
import * as Numbers from '@/lib/charts/numbers'
import * as Ring from '@/lib/charts/ring'
import * as Scene from '@/lib/charts/scene'
import * as Tones from '@/lib/charts/tones'
import * as Units from '@/lib/charts/units'
import * as Words from '@/lib/charts/words'
import { click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'

const file = (path: string) => new URL(path, import.meta.url)
const MiniChart = compileClientComponent(file('./MiniChart.vue'), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ width: ref(328) }) },
  '@/components/charts/ChartLegend.vue': moduleDefault(compileClientComponent(file('../charts/ChartLegend.vue'), { vue: VueRuntime, '@/lib/charts/tones': Tones, '@/lib/charts/words': Words })),
  '@/components/charts/ChartScene.vue': moduleDefault(compileClientComponent(file('../charts/ChartScene.vue'), { vue: VueRuntime, '@/lib/charts/scene': Scene, '@/lib/charts/tones': Tones })),
  '@/components/charts/ChartTip.vue': moduleDefault(defineComponent({ props: { slot: { type: Object, default: null } }, setup: () => () => h('i') })),
  '@/lib/charts/draw': Draw,
  '@/lib/charts/numbers': Numbers,
  '@/lib/charts/ring': Ring,
  '@/lib/charts/scene': Scene,
  '@/lib/charts/units': Units,
})

const yields: Scene.ChartData = { title: 'Yield', chart: 'bar', unit: 'g', labels: ['Control', 'Heat'], series: [{ name: 'First', values: [82, 55] }, { name: 'Second', values: [79, 61] }] }
const mount = async (data: Scene.ChartData) => (await mountApp(MiniChart, { props: { data } })).root
const tones = (root: HostNode) => nodes(root).filter((node) => node.props['data-bar'] !== undefined).map((node) => node.props['data-tone'])
const series = (root: HostNode, name: string) => nodes(root).find((node) => node.props['data-series'] === name)!
const plot = (root: HostNode) => nodes(root).find((node) => node.props.tabindex === '0')!
const spoken = (root: HostNode) => content(nodes(root).find((node) => node.props.role === 'status')!)

/** A key on the chart, as the reader presses it; answers what the chart did with it. */
async function press(root: HostNode, key: string) {
  const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() }
  ;(plot(root).props.onKeydown as (event: unknown) => void)(event)
  await flush()
  return event
}

describe('MiniChart', () => {
  it('switches a series off by its name and keeps the color of the other', async () => {
    const root = await mount(yields)
    expect(tones(root)).toEqual([0, 1, 0, 1])
    await click(series(root, 'First'))
    expect(tones(root)).toEqual([1, 1])
    expect(series(root, 'First').props['aria-pressed']).toBe(false)
    // The last one stays, so the chart never stands empty.
    await click(series(root, 'Second'))
    expect(tones(root)).toEqual([1, 1])
    await click(series(root, 'First'))
    expect(tones(root)).toEqual([0, 1, 0, 1])
  })

  it('shortens a long name of the legend in the middle and keeps it whole in its tooltip', async () => {
    const name = (end: string) => `plant-genomics-annotations-2026-reprocessed-${end}`
    const root = await mount({ ...yields, series: [{ name: name('one'), values: [1, 2] }, { name: name('two'), values: [2, 1] }] })
    const second = series(root, name('two'))
    expect(content(second)).toMatch(/^plant-.*….*-two$/)
    expect(second.props.title).toBe(`Hide ${name('two')}`)
  })

  it('reads the values of one place with the arrow keys and lets go with Escape', async () => {
    const root = await mount(yields)
    expect(spoken(root)).toBe('')
    await press(root, 'ArrowRight')
    expect(spoken(root)).toBe('Control: First 82\u00a0g, Second 79\u00a0g')
    expect((await press(root, 'End')).preventDefault).toHaveBeenCalled()
    expect(spoken(root)).toBe('Heat: First 55\u00a0g, Second 61\u00a0g')
    // Escape is for the values first; without them it closes the dialog around the chart.
    expect((await press(root, 'Escape')).stopPropagation).toHaveBeenCalled()
    expect(spoken(root)).toBe('')
    expect((await press(root, 'Escape')).stopPropagation).not.toHaveBeenCalled()
  })

  it('hands the numbers to a screen reader as a table with a summary', async () => {
    const root = await mount(yields)
    const rows = nodes(nodes(root).find((node) => node.tag === 'table')!).filter((node) => node.tag === 'tr').map((row) => content(row))
    expect(rows).toHaveLength(3)
    expect(rows[1]).toContain('82\u00a0g')
    expect(String(plot(root).props['aria-label'])).toContain('Highest First, Control with 82\u00a0g')
  })

  it('tells the total of a ring and the share of the part that is read', async () => {
    const root = await mount({ title: 'Storage', chart: 'pie', labels: ['Lab', 'Field'], series: [{ name: 'Stored', values: [30, 10] }] })
    const center = () => content(nodes(root).find((node) => node.props['data-center'] !== undefined)!)
    expect(center()).toBe('40')
    await press(root, 'ArrowRight')
    expect(center()).toBe('30')
    await click(series(root, 'Lab'))
    expect(center()).toBe('10')
  })

  it('says so when there is nothing to draw', async () => {
    const root = await mount({ title: 'Runs', chart: 'line', labels: ['Mon'], series: [{ name: 'Runs', values: [null] }] })
    expect(content(root)).toContain('No values to draw')
  })
})
