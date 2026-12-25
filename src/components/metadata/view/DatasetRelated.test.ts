import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as PagedList from '@/composables/usePagedList'
import * as DataEntities from '@/lib/dataEntities'
import * as GraphIri from '@/lib/graphIri'
import * as Utils from '@/lib/utils'

const getMetadataItem = vi.fn()
const toMetadataDoc = vi.fn(() => ({ title: 'Live dataset title' }))
const Empty = moduleDefault(defineComponent(() => () => null))
const LinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()),
})

const DatasetRelated = compileClientComponent(new URL('./DatasetRelated.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@/components/ui/ExternalLink.vue': Empty,
  '@/components/ui/ListPager.vue': Empty,
  '@/components/ui/SectionHeading.vue': Empty,
  '@/composables/useAruna': { useAruna: () => ({ getMetadataItem, toMetadataDoc }) },
  '@/composables/usePagedList': PagedList,
  '@/lib/dataEntities': DataEntities,
  '@/lib/graphIri': GraphIri,
  '@/lib/utils': Utils,
})

const TARGET_ID = '01JABCDEF0123456789ABCDEFG'
const TARGET_IRI = `https://w3id.org/aruna/${TARGET_ID}`

describe('DatasetRelated', () => {
  it('fetches the live title for related portal datasets already present on mount', async () => {
    getMetadataItem.mockResolvedValueOnce({ document_id: TARGET_ID, document_path: 'datasets/live' })
    const state = {
      currentCrate: ref({
        '@graph': [
          { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
          { '@id': './', '@type': 'Dataset', mentions: [{ '@id': TARGET_IRI }] },
          { '@id': TARGET_IRI, '@type': 'Dataset', name: 'Old stub title' },
        ],
      }),
    }
    const mounted = await mountApp(DatasetRelated, { props: { state } })
    await flush()
    expect(getMetadataItem).toHaveBeenCalledWith(TARGET_ID)
    expect(content(mounted.root)).toContain('Live dataset title')
    mounted.app.unmount()
  })
})
