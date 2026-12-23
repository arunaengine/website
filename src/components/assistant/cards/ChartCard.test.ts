import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import ChartCard from './ChartCard.vue'
import type { ChartView } from '@/lib/assistant/types'

// The message list hands the stored view over as it is, its kind included.
const render = (view: ChartView) => renderToString(createSSRApp({ render: () => h(ChartCard, view) }))
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ')

describe('ChartCard', () => {
  it('draws a chart of an older chat, which has no unit and no axis names', async () => {
    for (const chart of ['bar', 'line', 'pie'] as const) {
      const markup = await render({ kind: 'chart', title: 'Old chart', chart, labels: ['A', 'B'], series: [{ name: 'Series 1', values: [3, 1] }] })
      expect(markup).toContain('data-scene')
      expect(words(markup)).toContain('Old chart')
      expect(markup).not.toMatch(/NaN|undefined/)
    }
  })

  it('names the unit, the axes and every series', async () => {
    const text = words(await render({ kind: 'chart', title: 'Yield', chart: 'line', unit: 'g', xLabel: 'Month', yLabel: 'Weight', labels: ['2026-01', '2026-02'], series: [{ name: 'Wheat', values: [10, 20] }, { name: 'Maize', values: [5, null] }] }))
    for (const word of ['Month', 'Weight', 'Wheat', 'Maize', '20\u00a0g', 'Jan 2026', 'No value']) expect(text).toContain(word)
  })

  it('can be opened large', async () => {
    expect(await render({ kind: 'chart', title: 'Runs', chart: 'bar', labels: ['Mon'], series: [{ name: 'Runs', values: [3] }] })).toContain('aria-label="Open large"')
  })
})
