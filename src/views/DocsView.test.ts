import { createSSRApp, defineComponent, h, type Component } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { docsTopics } from '@/docs/v1'
import { SETTINGS_TAB_ANCHORS, navAnchor, navEntries } from '@/components/layout/nav'

// Every source file that can carry a data-tour anchor.
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(vue|ts)$/.test(entry.name) ? [path] : []
  })
}

const route = { params: { topic: '' } }
const RouterLinkStub = defineComponent({
  props: { to: { type: [String, Object], required: true }, custom: Boolean },
  setup(props, { slots }) {
    const href = typeof props.to === 'string' ? props.to : JSON.stringify(props.to)
    return () => (props.custom ? slots.default?.({ href, navigate: () => {} }) : h('a', slots.default?.()))
  },
})
const PageHeaderStub = defineComponent({
  props: { title: String, description: String },
  setup(props, { slots }) {
    return () => h('header', [h('h1', props.title), h('p', props.description), slots.breadcrumbs?.(), slots.actions?.()])
  },
})
const ButtonStub = defineComponent((_, { slots }) => () => h('button', slots.default?.()))
const EmptyStateStub = defineComponent({
  props: { title: String, description: String },
  setup(props, { slots }) {
    return () => h('section', [h('h2', props.title), h('p', props.description), slots.default?.()])
  },
})

let DocsView: Component

beforeAll(async () => {
  vi.doMock('vue-router', () => ({ RouterLink: RouterLinkStub, useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }))
  vi.doMock('@/components/dashboard/PageHeader.vue', () => ({ default: PageHeaderStub }))
  vi.doMock('@/components/ui/Button.vue', () => ({ default: ButtonStub }))
  vi.doMock('@/components/ui/EmptyState.vue', () => ({ default: EmptyStateStub }))
  DocsView = (await import('./DocsView.vue')).default
})

async function renderTopic(slug: string): Promise<string> {
  route.params.topic = slug
  return renderToString(createSSRApp(DocsView))
}

describe('versioned in-portal Docs', () => {
  it('opens the storage feature guide', async () => {
    expect(await renderTopic('storage-features')).toContain('Choose storage')
  })

  it('renders every declared concept and how-to topic', async () => {
    // Guides lead; the concept wiki follows, glossary last as the long tail.
    expect(docsTopics.map((topic) => topic.slug)).toEqual([
      'portal-tour',
      'first-group',
      'upload-data',
      'where-data-lives',
      'first-dataset',
      'build-a-profile',
      'workbench',
      'compute-run',
      'notebooks',
      'applets',
      'storage-backend',
      'cli-access-key',
      'encrypted-buckets',
      'invenio-zenodo',
      'dataset-git',
      'assistant',
      'datasets',
      'realm-nodes-groups',
      'data-and-deletion',
      'profiles-conformance',
      'identifiers',
      'storage-access',
      'states-and-retry',
      'data-to-compute',
      'storage-features',
      'glossary',
    ])

    for (const topic of docsTopics) {
      const html = await renderTopic(topic.slug)
      expect(html).toContain(topic.title)
      for (const section of topic.sections) expect(html).toContain(section.title)
      expect(html).not.toContain('](')
    }
  })

  it('shows an orienting home', async () => {
    // Home: intro, the tour as entry point, the inline SVG map, group cards.
    const html = await renderTopic('')

    expect(html).toContain('Take the tour')
    expect(html).toContain('Data plus metadata become a dataset')
    expect(html).toContain('One RO-Crate bundle')
    expect(html).toContain('Query, validate, share')
    expect(html.indexOf('Search the docs')).toBeLessThan(html.indexOf('Take the tour'))
    expect(html).not.toContain('Docs home')
    // Ten guides a page, so the later ones wait behind the pager.
    expect(html).toMatch(/1-10 of \d+/)
    expect(html).toContain('Portal basics')
    expect(html).not.toContain('Choose storage')
    expect(html.indexOf('How-to guides')).toBeGreaterThan(-1)
    expect(html.indexOf('How-to guides')).toBeLessThan(html.indexOf('Concepts<'))
  })

  it('opens the list of guides on the page of the open guide', async () => {
    const html = await renderTopic('storage-features')
    expect(html).toMatch(/11-\d+ of \d+/)
    expect(html).not.toContain('Portal basics')
  })

  it('offers the API reference in the header', async () => {
    // Both the home and every topic link the node's REST reference.
    for (const slug of ['', 'datasets']) {
      const html = await renderTopic(slug)
      expect(html).toContain('API reference')
      expect(html).not.toContain('This is the portal documentation.')
    }
  })

  it('anchors every section', async () => {
    // Slugified heading ids make sections directly linkable.
    const html = await renderTopic('data-and-deletion')
    expect(html).toContain('id="buckets-hold-the-bytes"')
    expect(html).toContain('id="delete-is-recoverable"')
    expect(html).toContain('id="every-write-keeps-a-version"')
    expect(html).toContain('id="delete-permanently-is-separate"')
    expect(html).toContain('title="Link to this section"')
  })

  it('defines glossary terms', async () => {
    // The wiki's long tail: one linkable section per term.
    const html = await renderTopic('glossary')
    for (const term of ['role', 'run-family', 'result-execution', 'delete-marker', 'quota', 'mcp']) {
      expect(html).toContain(`id="${term}"`)
    }
  })

  it('renders inline links safely', async () => {
    // External links open in a new tab; no raw [label](target) syntax leaks.
    const html = await renderTopic('datasets')
    expect(html).toContain('href="https://www.researchobject.org/ro-crate/"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('](')
  })

  it('ships walkthrough screenshots', async () => {
    const html = await renderTopic('')

    expect(html).not.toContain('Screenshot status:')
    expect(JSON.stringify(docsTopics)).not.toMatch(/lorem ipsum/i)

    // Every screenshot is a shipped file; a figure is drawn inline instead.
    const publicRoot = fileURLToPath(new URL('../../public', import.meta.url))
    const images = docsTopics.flatMap((topic) => topic.sections.flatMap((s) => (s.image ? [s.image] : [])))
    expect(images.length).toBeGreaterThan(0)
    for (const image of images) {
      expect(image.alt.length).toBeGreaterThan(0)
      if (image.figure) {
        expect(image.figure).toBe('where-data-lives')
        continue
      }
      expect(image.src).toMatch(/^\/docs\/v1\/[a-z0-9-]+\.jpg$/)
      expect(existsSync(join(publicRoot, image.src)), image.src).toBe(true)
      const light = image.src!.replace('.jpg', '-light.jpg')
      expect(existsSync(join(publicRoot, light)), light).toBe(true)
    }

    const tourHtml = await renderTopic('portal-tour')
    expect(tourHtml).toContain('<figure')
    expect(tourHtml).toContain('/docs/v1/dashboard.jpg')
    // A phone asks for the cut of one card first.
    expect(tourHtml).toMatch(/<source media="\(max-width: 639px\)" srcset="\/docs\/v1\/dashboard-phone(-light)?\.jpg"/)
  })

  it('draws the where-data-lives figure inline in theme colours', async () => {
    // Loaded through <img>, the old SVG kept a white background in dark mode.
    const html = await renderTopic('where-data-lives')
    const figure = html.slice(html.indexOf('<figure'), html.indexOf('</figure>'))

    expect(figure).toContain('<svg')
    expect(figure).toContain('role="img"')
    expect(figure).toContain('Upload to one node')
    // The figure leads its page, before the first heading of the article.
    expect(html.indexOf('<figure')).toBeLessThan(html.indexOf('id="overview"') + html.slice(html.indexOf('id="overview"')).indexOf('<h2'))
    expect(figure).toContain('text-foreground')
    expect(figure).not.toContain('<img')
    expect(figure).not.toMatch(/#[0-9a-fA-F]{6}/)
    // The figure explains itself, so no caption repeats it.
    expect(figure).toContain('Allows or refuses, never adds a copy')
    expect(figure).not.toContain('<figcaption')
  })

  it('offers a guided tour only on the guides that declare one', async () => {
    expect(docsTopics.filter((topic) => topic.tour).map((topic) => topic.slug)).toEqual([
      'portal-tour',
      'first-group',
      'upload-data',
      'first-dataset',
      'storage-backend',
      'cli-access-key',
      'assistant',
    ])
    // The two guides whose controls need driving hand over to a tutorial.
    expect(docsTopics.filter((topic) => topic.tutorial).map((topic) => [topic.slug, topic.tutorial])).toEqual([
      ['build-a-profile', 'profile'],
      ['compute-run', 'compute'],
    ])
    expect(docsTopics.every((topic) => !(topic.tour && topic.tutorial))).toBe(true)
    expect(await renderTopic('portal-tour')).toContain('Start tour')
    expect(await renderTopic('datasets')).not.toContain('Start tutorial')

    const compute = await renderTopic('compute-run')
    expect(compute).toContain('Practice without creating data')
    expect(compute).toContain('Start tutorial')
    expect(await renderTopic('portal-tour')).toContain('Guided tour')
  })

  it('spotlights anchors the portal actually renders', () => {
    // A tour stop whose anchor no component carries would spotlight nothing.
    // Only literal attributes count, plus the two maps that bind one, so a
    // kebab-case string anywhere in a file can no longer stand in for an anchor.
    const rendered = new Set<string>()
    const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
    for (const file of sourceFiles(sourceRoot)) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/data-tour="([a-z0-9-]+)"/g)) rendered.add(match[1])
    }
    // The sidebar derives its anchors from the one nav definition.
    for (const entry of navEntries({ desktop: true, isRealmAdmin: true, canInspectUsers: true, assistant: true })) {
      if ('separator' in entry) continue
      rendered.add(navAnchor(entry.label))
    }
    for (const anchor of Object.values(SETTINGS_TAB_ANCHORS)) rendered.add(anchor)

    for (const step of docsTopics.flatMap((topic) => topic.tour ?? [])) {
      expect(rendered.has(step.anchor), `${step.anchor} (${step.title})`).toBe(true)
    }
  })

  it('walks real app routes and kebab-case anchors', () => {
    for (const step of docsTopics.flatMap((topic) => topic.tour ?? [])) {
      expect(step.route.startsWith('/app')).toBe(true)
      expect(step.anchor).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(step.title.length).toBeGreaterThan(0)
      expect(step.body.length).toBeGreaterThan(0)
    }
  })

  it('states the activated RO-Crate compatibility and 1.2 creation default', () => {
    const datasets = docsTopics.find((topic) => topic.slug === 'datasets')
    const copy = JSON.stringify(datasets)

    expect(copy).toContain('RO-Crate 1.2 and 1.3 are supported for import, validation, and round-trip export.')
    expect(copy).toContain('New portal-authored datasets currently emit RO-Crate 1.2.')
  })

  it('renders an honest unknown-topic state', async () => {
    const html = await renderTopic('not-a-topic')
    expect(html).toContain('Docs topic not found')
    expect(html).toContain('Browse Docs')
  })
})
