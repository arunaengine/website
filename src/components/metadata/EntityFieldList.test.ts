import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'
import EntityFieldList from './EntityFieldList.vue'

describe('entity field list', () => {
  it('shows the human label and keeps the raw property name in the tooltip', async () => {
    const fields = [{ id: 'http://schema.org/datePublished', key: 'datePublished', label: 'Date published', profiled: true, termUri: 'http://schema.org/datePublished', values: [{ text: '2026-10-28' }] }]
    const html = await renderToString(createSSRApp(EntityFieldList, { fields }))
    const text = html.replace(/<[^>]+>/g, ' ')

    expect(text).toContain('Date published')
    expect(text).not.toContain('datePublished')
    expect(html).toContain('title="http://schema.org/datePublished"')
  })

  it('shortens a long link in the middle and keeps all of it in the tooltip', async () => {
    const url = `https://data.example.org/repositories/soil-microbiome/${'a'.repeat(96)}/index.html`
    const fields = [{ id: 'http://schema.org/url', key: 'url', label: 'URL', profiled: true, values: [{ text: url, href: url }] }]
    const html = await renderToString(createSSRApp(EntityFieldList, { fields }))

    expect(html).toContain('https://data.example.org/repositories/soil-micro…aaaaaaaaaaaaa/index.html')
    expect(html).toContain(`title="${url}"`)
    expect(html).toContain(`href="${url}"`)
  })
})
