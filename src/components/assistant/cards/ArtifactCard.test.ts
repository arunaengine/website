import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyObject } from '@/composables/useObjectPreview'
import { firstLines } from '@/lib/assistant/textLines'
import * as ContentPreview from '@/lib/assistant/contentPreview'
import * as Utils from '@/lib/utils'
import {
  compileClientComponent,
  click,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
  type HostNode,
} from '@/test/clientRender'
import { ARTIFACT_TEXT_CAP } from '@/lib/assistant/types'
import type { ArtifactView } from '@/lib/assistant/types'

const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })
const TextStub = defineComponent({
  props: { text: { type: String, default: '' } },
  setup: (props) => () => h('pre', {}, props.text),
})
const NoticeStub = defineComponent({ setup: (_, { slots }) => () => h('p', {}, slots.default?.()) })
const LinkStub = defineComponent({
  props: { bucket: { type: String, default: '' }, objectKey: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('a', { 'data-object': `${props.bucket}/${props.objectKey}` }, slots.default?.()),
})
const BucketStub = defineComponent({
  props: { bucket: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('a', { 'data-bucket': props.bucket }, slots.default?.()),
})
const ButtonStub = defineComponent({ setup: (_, { slots, attrs }) => () => h('button', attrs, slots.default?.()) })
const SpinnerStub = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: (props) => () => h('span', {}, props.label),
})

// The frame's own look and its dialog are tested with the frame; here it only holds what the card gives it.
const FrameStub = defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h('section', [slots.title?.(), slots.actions?.(), slots.default?.(), slots.footer?.()]) })

const loadArtifact = vi.fn()

const ArtifactCard = compileClientComponent(new URL('./ArtifactCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/composables/useAssistantChat': { loadArtifact },
  '@/components/assistant/cards/CardFrame.vue': moduleDefault(FrameStub),
  '@/components/assistant/cards/CodeLines.vue': moduleDefault(TextStub),
  '@/components/assistant/cards/CsvRows.vue': moduleDefault(TextStub),
  '@/components/assistant/cards/SaveMenu.vue': moduleDefault(TextStub),
  '@/components/preview/MarkdownPreview.vue': moduleDefault(TextStub),
  '@/components/assistant/ObjectLink.vue': moduleDefault(LinkStub),
  '@/components/assistant/BucketLink.vue': moduleDefault(BucketStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/button': { buttonVariants: () => '' },
  '@/lib/assistant/textLines': { firstLines },
  '@/lib/assistant/contentPreview': ContentPreview,
  '@/components/ui/Spinner.vue': moduleDefault(SpinnerStub),
  '@/composables/useObjectPreview': { classifyObject },
  '@/lib/assistant/types': { ARTIFACT_TEXT_CAP },
  '@/lib/utils': Utils,
})

function artifact(overrides: Partial<ArtifactView> = {}): ArtifactView {
  return {
    url: 'blob:aruna/chart',
    contentType: 'image/png',
    previewKind: 'image',
    name: 'chart.png',
    size: 4096,
    bucket: 'work',
    key: 'results/run-1/chart.png',
    jobId: 'job-1',
    ...overrides,
  }
}

async function card(view: ArtifactView, caption?: string) {
  const mounted = await mountApp(ArtifactCard, {
    props: { title: view.name, artifact: view, ...(caption ? { caption } : {}) },
  })
  await flush()
  return mounted
}

function tag(root: HostNode, name: string): HostNode | undefined {
  return nodes(root).find((node) => node.tag === name)
}

afterEach(() => {
  loadArtifact.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ArtifactCard', () => {
  it('opens the file viewer from its title and from an Open control', async () => {
    const { root } = await card(artifact())
    const open = element(root, (node) => node.props.title === 'Open the file viewer')
    const heading = element(root, (node) => node.props.title === 'Open work/results/run-1/chart.png')

    expect(open.props['data-object']).toBe('work/results/run-1/chart.png')
    expect(heading.props['data-object']).toBe('work/results/run-1/chart.png')
    expect(content(root)).toContain('Open')
  })

  it('links the bucket beside the key', async () => {
    const { root } = await card(artifact())

    expect(element(root, (node) => node.props['data-bucket'] === 'work')).toBeTruthy()
  })

  it('shows an image under its own filename', async () => {
    const { root } = await card(artifact())
    const image = element(root, (node) => node.tag === 'img')

    expect(image.props.src).toBe('blob:aruna/chart')
    expect(image.props.alt).toBe('chart.png')
    expect(content(root)).toContain('work/results/run-1/chart.png')
    // The footer names the file and its size only.
    expect(content(root)).not.toContain('job-1')
    expect(content(root)).not.toContain('image/png')
  })

  it('shows the text it was given without fetching', async () => {
    // A blob URL cannot be fetched back under the node's connect-src policy.
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { root } = await card(artifact({
      url: 'blob:aruna/summary',
      contentType: 'application/json',
      previewKind: 'text',
      name: 'summary.json',
      key: 'out/summary.json',
      text: '{"reads": 12}',
    }))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(content(root)).toContain('{"reads": 12}')
  })

  it('shows the first lines of a long text and the rest on request', async () => {
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index + 1}`)
    const { root } = await card(artifact({
      contentType: 'text/plain',
      previewKind: 'text',
      name: 'log.txt',
      key: 'out/log.txt',
      text: lines.join('\n'),
    }))

    expect(content(root)).toContain('line 40')
    expect(content(root)).not.toContain('line 41')
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Show more'))
    expect(content(root)).toContain('line 60')
    expect(content(root)).toContain('Show less')
  })

  it('reads more of a cut file only when the reader asks', async () => {
    loadArtifact.mockResolvedValue({ url: '', contentType: 'text/plain', kind: 'text', name: 'run.log', text: 'start\nrest of the log', truncated: false })
    const { root } = await card(artifact({
      contentType: 'text/plain', previewKind: 'text', name: 'run.log', key: 'logs/run.log', text: 'start', truncated: true,
    }))

    expect(loadArtifact).not.toHaveBeenCalled()
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Show more'))
    await flush()

    expect(loadArtifact).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'work', key: 'logs/run.log' }), ARTIFACT_TEXT_CAP)
    expect(content(root)).toContain('rest of the log')
  })

  it('reads more of a remote file from the node it lives on', async () => {
    loadArtifact.mockResolvedValue({ url: '', contentType: 'text/plain', kind: 'text', name: 'run.log', text: 'more', truncated: false })
    const { root } = await card(artifact({
      contentType: 'text/plain', previewKind: 'text', name: 'run.log', key: 'run.log', text: 'start', truncated: true,
      nodeId: 'node-2', endpointUrl: 'https://s3.node-2.test',
    }))

    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'Show more'))
    await flush()

    expect(loadArtifact).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'node-2', endpointUrl: 'https://s3.node-2.test' }), ARTIFACT_TEXT_CAP)
  })

  it('reads a restored remote image from the node it lives on', async () => {
    loadArtifact.mockResolvedValue({ url: 'blob:aruna/again', contentType: 'image/png', kind: 'image', name: 'chart.png' })
    await card(artifact({ url: '', nodeId: 'node-2' }))

    expect(loadArtifact).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'node-2' }))
  })

  it('offers no more for a short file read whole', async () => {
    const { root } = await card(artifact({ contentType: 'text/plain', previewKind: 'text', name: 'a.txt', key: 'a.txt', text: 'all' }))

    expect(content(root)).not.toContain('Show more')
  })

  it('draws a restored card from its text alone', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { root } = await card(artifact({
      url: '',
      contentType: 'text/plain',
      previewKind: 'text',
      name: 'notes.txt',
      key: 'out/notes.txt',
      text: 'still here',
    }))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(loadArtifact).not.toHaveBeenCalled()
    expect(content(root)).toContain('still here')
    expect(content(root)).not.toContain('Loading the file')
  })

  it('reads the object again for a restored image', async () => {
    // A stored card keeps the record only; the bytes are read once on mount.
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    loadArtifact.mockResolvedValue({
      url: 'blob:aruna/restored',
      contentType: 'image/png',
      kind: 'image',
      name: 'chart.png',
      size: 4096,
    })

    const { app, root } = await card(artifact({ url: '', versionId: 'v-2' }))
    await flush()

    expect(loadArtifact).toHaveBeenCalledOnce()
    expect(loadArtifact).toHaveBeenCalledWith({
      bucket: 'work',
      key: 'results/run-1/chart.png',
      versionId: 'v-2',
      contentType: 'image/png',
      filename: 'chart.png',
      size: 4096,
    })
    expect(element(root, (node) => node.tag === 'img').props.src).toBe('blob:aruna/restored')

    app.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:aruna/restored')
  })

  it('falls back to the file link when the object cannot be read', async () => {
    loadArtifact.mockRejectedValue(new Error('The object could not be fetched (HTTP 403).'))

    const { root } = await card(artifact({ url: '' }))
    await flush()
    const open = nodes(root).filter((node) => node.props.title === 'Open the file viewer')

    expect(tag(root, 'img')).toBeUndefined()
    expect(content(root)).toContain('The object could not be fetched (HTTP 403).')
    expect(open).toHaveLength(2)
    expect(open[1].props['data-object']).toBe('work/results/run-1/chart.png')
    expect(nodes(root).some((node) => node.tag === 'a' && node.props.download)).toBe(false)
  })

  it('reads a json output and shows its text', async () => {
    const fetchMock = vi.fn(async () => new Response('{"reads": 12}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const { root } = await card(artifact({
      url: 'blob:aruna/summary',
      contentType: 'application/json',
      previewKind: 'text',
      name: 'summary.json',
      key: 'out/summary.json',
    }))

    // The stored address is read in a bounded range, never whole.
    expect(fetchMock).toHaveBeenCalledWith('blob:aruna/summary', { headers: { Range: `bytes=0-${ARTIFACT_TEXT_CAP - 1}` } })
    expect(content(root)).toContain('{"reads": 12}')
    expect(tag(root, 'img')).toBeUndefined()
  })

  it('offers a download for bytes it cannot render', async () => {
    const { root } = await card(artifact({
      url: 'https://s3.node.test/work/run.bam?signature',
      contentType: 'application/octet-stream',
      previewKind: 'download',
      name: 'run.bam',
      key: 'results/run-1/run.bam',
      size: 60 * 1024 * 1024,
    }))
    const link = element(root, (node) => node.tag === 'a' && Boolean(node.props.download))

    expect(link.props.href).toBe('https://s3.node.test/work/run.bam?signature')
    expect(link.props.download).toBe('run.bam')
    expect(content(root)).toContain('Download')
    expect(content(root)).toContain('60\u00a0MiB')
  })

  it('never turns a stored address with another scheme into a download link', async () => {
    const { root } = await card(artifact({ url: 'javascript:alert(1)', previewKind: 'download', contentType: 'application/octet-stream', name: 'x.bin', key: 'x.bin' }))

    expect(nodes(root).some((node) => String(node.props.href ?? '').startsWith('javascript:'))).toBe(false)
  })

  it('keeps an image above the cap as a download row', async () => {
    // The bytes were never fetched, so the classifier must not win here.
    const { root } = await card(artifact({
      url: 'https://s3.node.test/work/big.png?signature',
      previewKind: 'download',
      name: 'big.png',
      key: 'results/big.png',
    }))

    expect(tag(root, 'img')).toBeUndefined()
    expect(element(root, (node) => node.tag === 'a' && Boolean(node.props.download)).props.download).toBe('big.png')
  })

  it('says it is reading, then reports a failed read', async () => {
    let release = () => {}
    vi.stubGlobal('fetch', vi.fn(async () => {
      await new Promise<void>((resolve) => { release = resolve })
      throw new Error('The object could not be fetched (HTTP 403).')
    }))

    const { root } = await card(artifact({
      url: 'blob:aruna/notes',
      contentType: 'text/plain',
      previewKind: 'text',
      name: 'notes.txt',
      key: 'out/notes.txt',
    }))
    expect(content(root)).toContain('Loading the file')

    release()
    await flush()

    expect(content(root)).toContain('The object could not be fetched (HTTP 403).')
    expect(content(root)).not.toContain('Loading the file')
  })

  it('shows the caption the assistant wrote', async () => {
    const { root } = await card(artifact(), 'Reads per day across the run')

    expect(content(root)).toContain('Reads per day across the run')
  })
})
