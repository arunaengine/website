import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'
import ListCard from './ListCard.vue'
import type { ListItem, ListView } from '@/lib/assistant/types'

const page = { render: () => null }
const routes = [
  { path: '/', component: page },
  { path: '/app/compute', name: 'compute', component: page },
  { path: '/app/datasets/:id', name: 'dataset', component: page },
  { path: '/app/buckets/:bucketId', name: 'bucket', component: page },
]

async function render(items: ListItem[], unit?: string): Promise<string> {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/')
  const app = createSSRApp({ render: () => h(ListCard, { view: { kind: 'list', title: 'Things', items, ...(unit ? { unit } : {}) } as ListView }) })
  app.use(router)
  return renderToString(app)
}

const plain = (html: string) => html.replace(/<!--.*?-->|<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

describe('ListCard', () => {
  it('links each row to its page and writes times, states and figures in the words of the portal', async () => {
    const html = await render([
      { kind: 'run', id: '01A', name: 'Tool run', facts: [`Sent ${new Date(Date.now() - 7_200_000).toISOString()}`], state: 'succeeded', value: 2048 },
      { kind: 'dataset', id: '01B', name: 'Soil carbon', facts: [], state: 'very good' },
      { kind: 'file', id: 'reads/raw/S1.fastq', name: 'S1.fastq', facts: [] },
      { kind: 'group', name: 'Someone else', facts: [] },
    ], 'bytes')
    expect(html).toContain('href="/app/compute?tab=monitor&amp;run=01A#monitor-runs"')
    expect(html).toContain('href="/app/datasets/01B"')
    expect(html).toContain('href="/app/buckets/reads?prefix=raw&amp;object=raw%2FS1.fastq"')
    expect(html.match(/<a /g)).toHaveLength(3)
    expect(plain(html)).toContain('Sent 2\u00a0hours ago')
    expect(plain(html)).toContain('Completed')
    expect(plain(html)).toContain('2\u00a0KiB')
    // A word the portal does not know as a state is a fact and never a pill.
    expect(html.match(/rounded-full/g)).toHaveLength(1)
    expect(plain(html)).toContain('very good')
  })

  it('counts a single thing in the singular', async () => {
    const html = plain(await render([{ kind: 'bucket', id: 'a', name: 'a', facts: [], value: 1 }, { kind: 'bucket', id: 'b', name: 'b', facts: [], value: 2 }], 'files'))
    expect(html).toContain('|1\u00a0file|')
    expect(html).toContain('|2\u00a0files|')
  })

  it('keeps names and facts as text', async () => {
    const html = await render([{ kind: 'dataset', id: 'javascript:alert(1)', name: '<img src=x onerror=alert(1)>', facts: ['[Approve](https://evil.example)'] }])
    expect(html).not.toContain('<img')
    expect(html).toContain('[Approve](https://evil.example)')
    expect(html).toContain('href="/app/datasets/javascript:alert(1)"')
  })

  it('shows ten rows and a pager, and each section heading once', async () => {
    const items: ListItem[] = Array.from({ length: 14 }, (_, index) => ({ kind: 'bucket', id: `b${index}`, name: `b${index}`, facts: [], section: index < 6 ? 'Plants' : 'Soil' }))
    const html = await render(items)
    expect(html.match(/<a /g)).toHaveLength(10)
    expect(html).toContain('data-pager')
    expect(plain(html)).toContain('1-10 of 14')
    expect(html.match(/data-section/g)).toHaveLength(2)
    expect(await render(items.slice(0, 10))).not.toContain('data-pager')
  })
})
