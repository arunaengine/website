import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import EmptyState from './EmptyState.vue'

describe('empty state', () => {
  it('takes the width of its parent, as a query container has none of its own', async () => {
    const html = await renderToString(createSSRApp({ render: () => h(EmptyState, { title: 'No provider ready' }) }))
    const root = html.match(/class="([^"]*@container[^"]*)"/)?.[1].split(' ')
    expect(root).toContain('w-full')
    expect(html).toContain('No provider ready')
  })
})
