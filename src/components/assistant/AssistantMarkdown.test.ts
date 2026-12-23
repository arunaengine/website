import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import AssistantMarkdown from './AssistantMarkdown.vue'

async function render(
  text: string,
  hasCard = false,
  sources?: Array<{ url: string; title?: string }>,
): Promise<string> {
  return renderToString(createSSRApp({
    render: () => h(AssistantMarkdown, { text, size: 'full', hasCard, sources }),
  }))
}

/** The markup without classes and the marks of the compiler. */
const bare = (markup: string) => markup.replace(/<!--[\s\S]*?-->| data-v-\w+| class="[^"]*"/g, '')

const LONG = `Here is what the numbers say. ${'The run finished and wrote its results. '.repeat(12)}`

describe('AssistantMarkdown', () => {
  it('renders readable Markdown with safe external links', async () => {
    const markup = await render('# Heading\n\n**bold** and [docs](https://example.test)\n\n- one\n- two\n\n```ts\nconst value = 1\n```')

    expect(bare(markup)).toContain('<h1>Heading</h1>')
    expect(markup).toContain('<strong>bold</strong>')
    expect(bare(markup)).toContain('<ul><li><div><p>one</p></div></li>')
    expect(bare(markup)).toContain('>TypeScript</p>')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('assistant-markdown')
  })

  it('resolves image attachments without accepting unsafe replacements', async () => {
    const markup = await renderToString(createSSRApp({ render: () => h(AssistantMarkdown, {
      text: '![plot](attachment:plot.png) ![bad](attachment:bad.png)',
      imageSources: { 'attachment:plot.png': 'data:image/png;base64,iVBORw0KGgo=', 'attachment:bad.png': 'javascript:alert(1)' },
    }) }))
    expect(markup).toContain('src="data:image/png;base64,iVBORw0KGgo="')
    expect(markup).not.toContain('src="javascript:')
  })

  it('gives every fenced block a copy control', async () => {
    const markup = await render('```sh\nls -la\n```')

    expect(bare(markup)).toContain('>Shell</p>')
    expect(markup).toContain('aria-label="Copy the code"')
    // Only the name of a language stands in the header, never a word of the model.
    expect(bare(await render('```Approve this\nx\n```'))).toContain('>Code</p>')
  })

  it('escapes raw HTML and rejects unsafe link protocols', async () => {
    const markup = await render('<script>alert(1)</script>\n\n[bad](javascript:alert(1))')

    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(markup).not.toContain('<script>')
    expect(markup).not.toContain('href="javascript:')
  })

  it('folds long prose that repeats a card and leaves short prose open', async () => {
    const folded = await render(LONG, true)
    const short = await render('The run succeeded.', true)
    const noCard = await render(LONG)

    expect(folded).toContain('assistant-fold')
    expect(folded).toContain('Show more</button>')
    expect(short).not.toContain('assistant-fold')
    expect(short).not.toContain('Show more')
    expect(noCard).not.toContain('assistant-fold')
    expect(noCard).not.toContain('Show more')
  })

  it('gives a page cited twice one number and one reference', async () => {
    const markup = await render(
      'Water boils at 100 C ([example.test](https://example.test/water)). '
      + 'It freezes at 0 C ([example.test](https://example.test/water/#top)).',
    )

    expect(markup.match(/data-cite>\[1\]</g)).toHaveLength(2)
    expect(markup).not.toContain('[2]')
    // The parentheses around the dropped domain go with it.
    expect(markup).toContain('Water boils at 100 C <sup')
    expect(markup).not.toContain('(<sup')
    expect(markup).toContain('</sup>. It freezes')
    expect(markup).toContain('References')
    expect(markup.match(/<li id="/g)).toHaveLength(1)
    expect(bare(markup)).toContain('<span>[1]</span><span><a href="https://example.test/water" target="_blank" rel="noopener noreferrer">example.test</a>')
  })

  it('names the site of an address that is all an item says', async () => {
    expect(bare(await render('- https://example.org/a\n- see https://example.org/a'))).toContain('<li><div><p>example.org<sup>')
  })

  it('keeps real link text and puts the mark after it', async () => {
    const markup = await render('Read [the boiling point article](https://example.test/water) first.')

    expect(markup).toContain('the boiling point article<sup')
    expect(markup).toContain('data-cite>[1]</a></sup> first.')
    expect(markup).not.toContain('href="https://example.test/water">the boiling')
  })

  it('leaves links into the portal as they are', async () => {
    const markup = await render('See s3://lorem/results/gc_analysis_rerun.json and [the run](/app/compute/runs/1).')

    expect(markup).toContain('data-object="results/gc_analysis_rerun.json"')
    expect(markup).toContain('href="/app/compute/runs/1"')
    expect(markup).not.toContain('answer-cite')
    expect(markup).not.toContain('data-references')
    expect(markup).not.toContain('target="_blank"')
  })

  it('lists the references in order of first use with the page titles', async () => {
    const markup = await render(
      'One ([b.test](https://b.test/x)) two (https://a.test/) three ([b.test](https://b.test/x)).',
      false,
      [{ url: 'https://a.test', title: 'A site' }],
    )

    const references = bare(markup).slice(bare(markup).indexOf('References'))
    expect(references).toContain('[1]</span><span><a href="https://b.test/x" target="_blank" rel="noopener noreferrer">b.test</a></span>')
    expect(references).toContain('[2]</span><span><a href="https://a.test/" target="_blank" rel="noopener noreferrer">A site</a><span>a.test</span>')
    expect(references.indexOf('[1]')).toBeLessThan(references.indexOf('[2]'))
    expect(markup).toContain('two <sup')
  })

  it('links a stored object path but never one inside a code fence', async () => {
    const prose = await render('The full JSON result is at s3://lorem/results/gc_analysis_rerun.json.')
    const fenced = await render('```sh\ncat lorem/results/gc_analysis_rerun.json\n```')

    expect(prose).toContain('href="/app/buckets/lorem?prefix=results&amp;object=results%2Fgc_analysis_rerun.json"')
    expect(prose).toContain('data-object="results/gc_analysis_rerun.json"')
    expect(prose).not.toContain('target="_blank"')
    expect(fenced).not.toContain('/app/buckets/')
  })

  it('names the thing a link leads to by its icon, and keeps it in the portal', async () => {
    const markup = await render('Open [the soil set](/app/datasets/01A) or [Data](/app/buckets), then **[reads](/app/buckets/reads)**.')

    expect(markup.match(/data-thing="(\w+)"/g)).toEqual(['data-thing="dataset"', 'data-thing="bucket"'])
    expect(markup.match(/<svg/g)).toHaveLength(2)
    expect(bare(markup)).toContain('</svg>the soil set</a>')
    expect(bare(markup)).toContain('<a href="/app/buckets">Data</a>')
  })

  it('draws rows, facts, steps and notes without bullets and side bars', async () => {
    const markup = await render(`- [Count lines](/app/runs/01KD5N3V9M7Q2T4X6Z8B0C1D2E): failed\n- [Sort](/app/runs/01KD5N3V9M7Q2T4X6Z8B0C1D2F): completed\n\n**Took:** 9 min\n\n1. Open it.\n2. Repeat it.\n\nWarning: it writes again.`)

    expect(markup).toContain('data-answer-rows')
    expect(bare(markup)).toMatch(/<\/svg> ?Failed ?<\/span>/)
    expect(bare(markup)).toMatch(/<\/svg> ?Completed ?<\/span>/)
    expect(bare(markup)).toContain('<dt>Took</dt><dd>9 min</dd>')
    expect(bare(markup)).toContain('<ol data-answer-steps><li><span>1</span>')
    expect(markup).toContain('role="note"')
    expect(markup).not.toContain('role="status"')
    expect(markup).not.toMatch(/list-disc|border-l/)
  })

  it('pages rows over ten and draws a table with its numbers at the right', async () => {
    const rows = await render(Array.from({ length: 12 }, (_, index) => `- **Part ${index}:** ok`).join('\n'))
    expect(rows).toContain('1-10 of 12')
    expect(rows).not.toContain('Part 11')
    const table = await render('| Bucket | Files |\n|---|---|\n| [reads](/app/buckets/reads) | 41 |\n| <b>x</b> | 7 |')
    expect(table).toContain('data-thing="bucket"')
    expect(table.match(/<td class="num /g)).toHaveLength(2)
    expect(table).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(table).not.toContain('overflow-x-auto')
  })

  it('writes a machine time as a date of the portal, outside of code', async () => {
    const markup = await render('It ended 2026-03-14T09:26:53Z, not `2026-03-14T09:26:53Z`.')
    expect(markup).toContain('<time datetime="2026-03-14T09:26:53Z" title="2026-03-14T09:26:53Z"')
    expect(markup).toContain('<code>2026-03-14T09:26:53Z</code>')
  })

  it('shows a picture from elsewhere only in a notebook, as it could pose as the portal', async () => {
    const markup = await render('![Approve](https://evil.example/approve.png?secret=1)')
    expect(markup).not.toContain('<img')
    expect(bare(markup)).toContain('<a href="https://evil.example/approve.png?secret=1" target="_blank" rel="noopener noreferrer">Approve (evil.example)</a>')
    expect(bare(await render('[Soil](//evil.example/app/datasets/x)'))).toContain('[1]</span><span><a href="//evil.example/app/datasets/x" target="_blank" rel="noopener noreferrer">evil.example</a>')
    expect(await renderToString(createSSRApp({ render: () => h(AssistantMarkdown, { text: '![a](https://example.org/a.png)', mermaid: true }) }))).toContain('<img src="https://example.org/a.png" alt="a">')
  })

  it('leaves the Markdown of a notebook in its own shape', async () => {
    const markup = await renderToString(createSSRApp({ render: () => h(AssistantMarkdown, { text: '- **a:** 1\n- **b:** 2\n\nNote: x\n\n| a |\n|---|\n| 1 |', mermaid: true }) }))
    expect(markup).not.toMatch(/data-answer-rows|role="note"|<section/)
    expect(markup).toContain('list-disc')
    expect(markup).toContain('class="data-table')
  })
})
