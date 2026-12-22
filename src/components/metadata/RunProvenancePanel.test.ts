import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, mountApp, moduleDefault, nodes } from '@/test/clientRender'
import * as Identifiers from '@/lib/identifiers'
import * as RunCrate from '@/lib/runCrate'
import * as Utils from '@/lib/utils'

const Slot = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const LinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()),
})

const RunProvenancePanel = compileClientComponent(new URL('./RunProvenancePanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@/components/ui/Badge.vue': moduleDefault(Slot),
  '@/components/ui/ExternalLink.vue': moduleDefault(defineComponent({ props: { href: String, label: String }, setup: (props) => () => h('a', { href: props.href }, props.label) })),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent({ props: { value: String, label: String }, setup: (props) => () => h('button', { 'aria-label': props.label, 'data-copy': props.value }) })),
  '@/components/ui/DetailList.vue': moduleDefault(defineComponent({
    props: { items: { type: Array, required: true } },
    setup: (props, { slots }) => () => h('dl', (props.items as { key?: string; label: string; value: string }[]).map((item) =>
      h('div', [h('dt', item.label), h('dd', slots[item.key ?? item.label]?.({ item }) ?? item.value)]))),
  })),
  '@/components/ui/IconTile.vue': moduleDefault(defineComponent(() => () => h('i'))),
  '@/components/ui/ListPager.vue': moduleDefault(defineComponent({
    props: { page: Number, pageSize: Number, total: Number },
    emits: ['update:page'],
    setup: (props, { emit }) => () => h('nav', [h('button', { onClick: () => emit('update:page', (props.page ?? 1) + 1) }, `Next page of ${props.total}`)]),
  })),
  '@/composables/usePagedList': await import('@/composables/usePagedList'),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props, { slots }) => () => h('div', [h('h2', props.title), slots.actions?.()]) })),
  '@/components/data/ObjectIcon.vue': moduleDefault(defineComponent(() => () => h('i'))),
  '@/composables/usePortalFeatures': { usePortalFeatures: () => ({ shown: () => true }) },
  '@/composables/useAruna': { useAruna: () => ({ apiBaseUrl: ref('https://api.test') }) },
  '@/composables/useUserDirectory': {
    useUserDirectory: () => ({ resolveUsers: vi.fn(), cachedUser: () => null }),
  },
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({
      displayName: (id: string) => (id === 'node-2' ? 'Giessen' : id),
      isLocalNode: (id: string) => id === 'n1',
      // `given` is the shared name rule's answer: the realm display name first, then the labels.
      nodes: ref([
        { nodeId: 'device-1', info: { labels: { name: 'laptop' } }, given: 'laptop' },
        { nodeId: 'device-2', info: { labels: { device: 'old-slug' } }, given: 'Microbiology laptop' },
      ]),
    }),
  },
  '@/lib/config': { featureEnabled: () => false },
  '@/lib/runCrate': RunCrate,
  '@/lib/identifiers': Identifiers,
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Slot }),
})

describe('RunProvenancePanel', () => {
  it('shows what ran and where, without the files the dataset lists', async () => {
    const run = {
      inputs: [{ id: 'db', name: 'bakta-db' }],
      outputs: [{ id: 'a', name: 'genome.gff3', contentUrl: 's3://results/bakta/genome.gff3' }],
      command: '/bakta --db /work/in/db genome.fasta',
      site: { nodeId: 'node-2', kind: 'kubernetes' },
      container: { name: 'bakta-rs', sha256: `2bf2${'0'.repeat(55)}f32cc` },
      cpuCores: '4',
      // TES asks for 2\u00a0GiB, which the run view shows as 2\u00a0GiB, not 1.9.
      ramBytes: '2000000000',
    }
    const mounted = await mountApp(RunProvenancePanel, { props: { run } })
    const text = content(mounted.root)

    expect(text).not.toContain('genome.gff3')
    expect(text).toContain('Command/bakta --db /work/in/db genome.fasta')
    expect(text).toContain('WhereGiessenKubernetes')
    expect(text).toContain('bakta-rs@sha256:2bf2…f32cc')
    expect(text).not.toContain('0'.repeat(55))
    expect(text).toContain('Resources4\u00a0CPU, 1.9\u00a0GiB memory')
    expect(text).not.toContain('Started by')
    mounted.app.unmount()
  })
})

describe('RunProvenancePanel workflow runs', () => {
  it('links the workflow run the crate records', async () => {
    const mounted = await mountApp(RunProvenancePanel, { props: { run: { inputs: [], outputs: [], runId: 'WR1', workflowRunId: 'WR1' } } })
    const link = nodes(mounted.root).find((node) => node.tag === 'a' && content(node).includes('View workflow run'))
    expect(link?.props.to).toEqual({ name: 'workflow-run', params: { runId: 'WR1' }, query: {} })
    expect(content(mounted.root)).not.toContain('Open run')
    mounted.app.unmount()
  })

  it('names the node that holds the workflow run', async () => {
    const linkOf = async (coordinator: string) => {
      const mounted = await mountApp(RunProvenancePanel, { props: { run: { inputs: [], outputs: [], runId: 'WR1', workflowRunId: 'WR1', coordinator } } })
      const to = nodes(mounted.root).find((node) => node.tag === 'a' && content(node).includes('View workflow run'))?.props.to
      mounted.app.unmount()
      return to
    }
    expect(await linkOf('n3')).toEqual({ name: 'workflow-run', params: { runId: 'WR1' }, query: { node: 'n3' } })
    expect(await linkOf('n1')).toEqual({ name: 'workflow-run', params: { runId: 'WR1' }, query: {} })
  })
})

describe('RunProvenancePanel record facts', () => {
  it('names the record id and its API address with copy buttons, without a provenance button', async () => {
    const run = { inputs: [], outputs: [], command: 'run.sh' }
    const mounted = await mountApp(RunProvenancePanel, { props: { run, documentId: 'doc-1', published: '2026-10-29T10:00:00Z' } })
    const copies = nodes(mounted.root).filter((node) => node.props['data-copy']).map((node) => node.props['data-copy'])

    expect(content(mounted.root)).toContain('Record IDdoc-1')
    expect(copies).toEqual(['doc-1', 'https://api.test/metadata/doc-1', 'run.sh'])
    expect(content(mounted.root)).toContain('Recorded')
    expect(content(mounted.root)).not.toContain('Provenance')
    mounted.app.unmount()
  })
})
