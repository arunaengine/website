import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as PagedList from '@/composables/usePagedList'
import * as FormatCount from '@/lib/formatCount'
import * as GraphIri from '@/lib/graphIri'
import * as Subcrates from '@/lib/subcrates'
import * as Utils from '@/lib/utils'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes, type HostNode, type Mounted } from '@/test/clientRender'

// The linked datasets of a project dataset behind the real Data-style pager.
const Empty = defineComponent(() => () => null)
const icons = new Proxy({}, { get: () => Empty })
const Pass = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const Pagination = compileClientComponent(new URL('../ui/Pagination.vue', import.meta.url), { vue: VueRuntime, '@lucide/vue': icons })
const ListPager = compileClientComponent(new URL('../ui/ListPager.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Pagination.vue': moduleDefault(Pagination),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/lib/formatCount': FormatCount,
})
const aruna = { toMetadataDoc: (item: { document_id: string }) => ({ title: item.document_id }), metadataItems: ref([]), getMetadataItem: vi.fn() }
const SubcratesSection = compileClientComponent(new URL('./SubcratesSection.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Pass },
  '@lucide/vue': icons,
  '@/components/ui/Badge.vue': moduleDefault(Pass),
  '@/components/ui/Button.vue': moduleDefault(Pass),
  '@/components/ui/EmptyState.vue': moduleDefault(defineComponent({ props: { title: String }, setup: (props) => () => h('p', props.title) })),
  '@/components/ui/ExternalLink.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props) => () => h('a', { 'data-linked': props.label }, props.label) })),
  '@/components/ui/ListPager.vue': moduleDefault(ListPager),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: { title: String, count: String }, setup: (props) => () => h('h2', `${props.title} ${props.count ?? ''}`) })),
  '@/composables/useAruna': { useAruna: () => aruna },
  '@/composables/usePagedList': PagedList,
  '@/lib/api': {},
  '@/lib/subcrates': Subcrates,
  '@/lib/graphIri': GraphIri,
  '@/lib/utils': Utils,
})

function projectCrate(count: number) {
  const parts = Array.from({ length: count }, (_, index) => ({
    '@id': `https://example.org/part-${index + 1}`,
    '@type': 'Dataset',
    name: `Part ${index + 1}`,
    conformsTo: { '@id': Subcrates.RO_CRATE_PROFILE_IRI },
  }))
  return {
    '@graph': [
      { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', hasPart: parts.map((part) => ({ '@id': part['@id'] })) },
      ...parts,
    ],
  }
}

let mounted: Mounted | null = null
async function open(count: number): Promise<HostNode> {
  mounted = await mountApp(SubcratesSection, { props: { crate: projectCrate(count), documentId: 'doc-1', canWrite: false } })
  return mounted.root
}
const shownParts = (root: HostNode) => nodes(root).filter((node) => node.props['data-linked'] !== undefined).map((node) => String(node.props['data-linked']))
const range = (root: HostNode) => content(element(root, (node) => node.tag === 'span' && /^\d+-\d+ of /.test(content(node))))
const pageButton = (root: HostNode, label: string) => element(root, (node) => node.tag === 'button' && node.props['aria-label'] === label)

afterEach(() => {
  mounted?.app.unmount()
  mounted = null
})

describe('linked datasets', () => {
  it('shows ten of thirteen linked datasets and pages to the rest', async () => {
    const root = await open(13)

    expect(content(element(root, (node) => node.tag === 'h2'))).toBe('Linked datasets 13')
    expect(shownParts(root)).toEqual(Array.from({ length: 10 }, (_, index) => `Part ${index + 1}`))
    expect(range(root)).toBe('1-10 of 13')

    await click(pageButton(root, 'Next page'))
    expect(shownParts(root)).toEqual(['Part 11', 'Part 12', 'Part 13'])
    expect(range(root)).toBe('11-13 of 13')
    expect(pageButton(root, 'Next page').props.disabled).toBe(true)

    await click(pageButton(root, 'Page 1'))
    expect(shownParts(root)[0]).toBe('Part 1')
    expect(range(root)).toBe('1-10 of 13')
  })

  it('lists ten or fewer linked datasets without a pager', async () => {
    const root = await open(10)

    expect(shownParts(root)).toHaveLength(10)
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Pagination')).toBe(false)
  })
})
