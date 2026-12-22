import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Page from '@/lib/applets/page'
import * as HtmlDocument from '@/lib/htmlDocument'
import * as Steps from '@/lib/applets/steps'
import { newSpec } from '@/lib/applets/spec'
import * as Web from '@/lib/applets/web'
import { encodeText } from '@/lib/applets/source'
import { readTable, type FileTable } from '@/lib/applets/table'

const TABLE = readTable('site,depth\nreef,1.5\nbay,2.5\n', 'raw/depths.csv') as FileTable
const draft = reactive({ spec: newSpec(), name: '', slug: '', dataset: null as string | null, node: null as string | null, files: null as Web.WebFiles | null })
const ready = ref(false)

const Preview = compileClientComponent(new URL('./BuilderPreview.vue', import.meta.url), {
  vue: VueRuntime,
  '@vueuse/core': { useElementSize: () => ({ width: ref(0), height: ref(0) }) },
  '@/lib/applets/page': Page,
  '@/lib/htmlDocument': HtmlDocument,
  '@/lib/applets/steps': Steps,
  '@/lib/applets/web': Web,
  './AppletSketch.vue': moduleDefault(defineComponent({ props: { kind: String }, setup: (props) => () => h('i', { 'data-sketch': props.kind }) })),
  './page': { useBuilderPage: () => ({ builder: { draft, table: ref(TABLE) }, done: () => ready.value, host: ref({ domain: 'apps.example.org' }) }) },
})

describe('applet builder preview', () => {
  it('draws the chosen kind until the data and the look are there', async () => {
    ready.value = false
    draft.spec = { ...newSpec(), kind: 'table' }
    const { root } = await mountApp(Preview)

    expect(nodes(root).some((node) => node.tag === 'iframe')).toBe(false)
    expect(nodes(root).some((node) => node.props['data-sketch'] === 'table')).toBe(true)
  })

  it('shows the page in a frame that runs no script and sends no referrer', async () => {
    ready.value = true
    draft.spec = { ...newSpec(), kind: 'table', source: { type: 'file', bucket: 'reef', key: 'raw/depths.csv', node: null }, columns: ['site', 'depth'] }
    draft.name = 'Depths'
    const { root } = await mountApp(Preview)
    const frame = element(root, (node) => node.tag === 'iframe')

    const sandbox = String(frame.props.sandbox).split(/\s+/)
    expect(sandbox).toEqual(['allow-same-origin'])
    expect(sandbox).not.toContain('allow-scripts')
    expect(frame.props.referrerpolicy).toBe('no-referrer')
    expect(String(frame.props.srcdoc)).toContain('Depths')
    expect(nodes(root).some((node) => node.props['data-sketch'] !== undefined)).toBe(false)
    expect(content(root)).toContain('applet.apps.example.org')
  })

  it('shows a web app with its own style and never runs its script', async () => {
    ready.value = true
    draft.name = 'Genome annotation'
    draft.spec = { ...newSpec(), kind: 'app' }
    draft.files = null
    const { root } = await mountApp(Preview)
    const page = String(element(root, (node) => node.tag === 'iframe').props.srcdoc)

    expect(page).toContain('Genome annotation')
    expect(page).toContain('<style>body { margin: 0;')
    expect(page).not.toContain('<script')
  })

  it('says when only scripts draw a web app, instead of an empty frame', async () => {
    draft.files = { 'index.html': encodeText('<!doctype html><title>Plot</title><div id="app"></div><script src="app.js"></script>') }
    const { root } = await mountApp(Preview)

    expect(nodes(root).some((node) => node.tag === 'iframe')).toBe(false)
    expect(nodes(root).some((node) => node.props['data-sketch'] === 'app')).toBe(true)
    expect(content(root)).toContain('Preview after saving')
  })
})
