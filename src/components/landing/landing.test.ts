import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import LandingView from '@/views/LandingView.vue'
import HeroMap from './HeroMap.vue'
import LandingHeader from './LandingHeader.vue'
import PortalNodes from './PortalNodes.vue'
import PortalSearch from './PortalSearch.vue'
import PortalShowcase from './PortalShowcase.vue'

const ALLOWED = new Set([
  '/news',
  '/app',
  '/app/docs/v1',
  '/app/datasets',
  'https://github.com/arunaengine/aruna',
  'https://github.com/arunaengine/aruna/issues',
  'https://github.com/arunaengine/aruna#small-local-realm',
  'https://github.com/arunaengine/aruna#run-with-docker-single-node',
  'https://v3.aruna-engine.org',
  'https://v3.aruna-engine.org/app',
  'https://www.nfdi4biodiversity.org/en/',
  'https://nfdi4microbiota.de/',
  'https://www.denbi.de/',
  'https://computational.bio.uni-giessen.de/',
  // The rendered markup escapes the ampersand of the survey address.
  'https://www.surveymonkey.de/r/denbi-service?sc=bigi&amp;tool=aruna',
])

async function render(component: object, props: Record<string, unknown> = {}): Promise<string> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:any(.*)*', component: { render: () => null } }] })
  const app = createSSRApp({ render: () => h(component, props) })
  app.use(router)
  await router.push('/')
  return renderToString(app)
}

function hrefs(markup: string): string[] {
  return [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!)
}

describe('landing page', () => {
  it('lists the six folders of the example bucket', async () => {
    const markup = await render(HeroMap)

    expect(markup).toContain('1 bucket, 6 folders, 6 places')
    const folders = [...markup.matchAll(/<li[^>]*>.*?<code>([^<]+)<\/code>/g)].map((match) => match[1])
    expect(folders).toEqual([
      'boston-fish/',
      'heidelberg-imaging/',
      'mumbai-archive/',
      'sandiego-variants/',
      'tokyo-sequencing/',
      'ncbi-reference/',
    ])
    // The imaging facility starts highlighted; NCBI is linked only and has no pin.
    expect(markup).toMatch(/<li class="on">.*?heidelberg-imaging\//)
    expect(markup.match(/\bw-site\b/g)).toHaveLength(5)
  })

  it('links only to the agreed routes and sites', async () => {
    const markup = await render(LandingView)
    const targets = hrefs(markup).filter((href) => !href.startsWith('#'))

    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) expect(ALLOWED, target).toContain(target)
    expect(markup).not.toContain('/welcome')
  })

  it('offers the portal instead of sign-in to a visitor with a session', async () => {
    expect(await render(LandingHeader)).toContain('Sign in')
    vi.stubGlobal('window', {
      localStorage: { 'aruna.authToken:realm@origin': 'token', getItem: () => null, setItem: () => undefined },
      matchMedia: () => ({ matches: false, addEventListener: () => undefined }),
    })
    try {
      const markup = await render(LandingHeader)
      expect(markup).toContain('Open portal')
      expect(markup).not.toContain('Sign in')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('points every in-page anchor at a section on the page', async () => {
    const markup = await render(LandingView)
    const ids = new Set([...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))
    const anchors = hrefs(markup).filter((href) => href.startsWith('#'))

    expect(new Set(anchors)).toEqual(new Set(['#top', '#why', '#what', '#portal', '#start']))
    for (const anchor of anchors) expect(ids, anchor).toContain(anchor.slice(1))
  })

  it('leads from a page beside it to the same sections', async () => {
    const here = hrefs(await render(LandingHeader)).filter((href) => href.startsWith('#'))
    const away = hrefs(await render(LandingHeader, { away: true }))

    expect(here.length).toBeGreaterThan(0)
    for (const anchor of here) expect(away).toContain(`/${anchor}`)
    expect(away.filter((href) => href.startsWith('#'))).toEqual([])
  })

  it('shows one of five portal views, each owned by its tab', async () => {
    const markup = await render(PortalShowcase)
    const panels = [...markup.matchAll(/<div id="(pv-[a-z0-9]+)" class="pv"( hidden)?/g)]
    const tabs = [...markup.matchAll(/aria-controls="(pv-[a-z0-9]+)" aria-selected="(true|false)"/g)]

    expect(panels.map((match) => match[1])).toEqual(['pv-ds', 'pv-s3', 'pv-nd', 'pv-sh', 'pv-rn'])
    expect(tabs.map((match) => match[1])).toEqual(panels.map((match) => match[1]))
    expect(panels.filter((match) => !match[2]).map((match) => match[1])).toEqual(['pv-ds'])
    expect(tabs.filter((match) => match[2] === 'true').map((match) => match[1])).toEqual(['pv-ds'])
  })

  it('lists every hit of the example search', async () => {
    const markup = await render(PortalSearch)
    const count = Number(/Results <small>(\d+)<\/small>/.exec(markup)![1])

    expect(count).toBeGreaterThan(5)
    expect(markup.match(/>(Public|Your groups|Sharing)</g)).toHaveLength(count)
    expect(markup).toMatch(new RegExp(`<button[^>]*>View all ${count}</button>`))
  })

  it('has the switch of the fish facility on while its node is online', async () => {
    expect(await render(PortalNodes)).toMatch(/<button aria-checked="true"[^>]*role="switch"[^>]*>.*?Fish facility online/)
  })
})
