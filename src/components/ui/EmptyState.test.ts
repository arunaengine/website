import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import EmptyState from './EmptyState.vue'

describe('empty state', () => {
  it('leaves the outline of the logo to the ground of the page', async () => {
    const html = await renderToString(createSSRApp({ render: () => h(EmptyState, { title: 'No provider ready' }) }))
    expect(html).toContain('No provider ready')
    expect(html).not.toContain('empty-ground')
  })
})
