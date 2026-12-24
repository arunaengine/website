import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, moduleDefault, mountApp } from '@/test/clientRender'
import * as ProfileIri from '@/composables/aruna/profileIri'
import { profileItems } from '@/composables/aruna/state'
import * as DataEntities from '@/lib/dataEntities'
import { readableIri } from '@/lib/identifiers'
import * as Utils from '@/lib/utils'

const Passthrough = moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.())))
const profiles = ['doc-a', 'doc-b'].map((documentId) => ({ id: 'genomics', documentId, name: `Rules of ${documentId}` }))
const ProfileSummary = compileClientComponent(new URL('./ProfileSummary.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': {
    RouterLink: defineComponent({
      props: { to: { type: Object, required: true } },
      setup: (props, { slots }) => () => h('a', { 'data-profile': props.to.params.profileId }, slots.default?.()),
    }),
  },
  '@/components/ui/Badge.vue': Passthrough,
  '@/components/ui/Dialog.vue': Passthrough,
  '@/components/ui/DialogContent.vue': Passthrough,
  '@/components/ui/DialogDescription.vue': Passthrough,
  '@/components/ui/DialogHeader.vue': Passthrough,
  '@/components/ui/DialogTitle.vue': Passthrough,
  '@/components/metadata/view/RequirementFindings.vue': Passthrough,
  '@/composables/useAruna': {
    readableIri,
    useAruna: () => ({ profiles: ref(profiles), profileValidationStatuses: ref({}), loadProfileValidationStatus: vi.fn(async () => undefined) }),
  },
  '@/composables/aruna/profileIri': ProfileIri,
  '@/lib/dataEntities': DataEntities,
  '@/lib/utils': Utils,
})

it('names and links the declared profile when groups share its path name', async () => {
  profileItems.value = profiles.map(({ documentId }) => ({ document_id: documentId, document_path: 'profiles/genomics', graph_iri: '' })) as typeof profileItems.value
  const state = {
    current: ref({ conformsToIds: [ProfileIri.publicProfileIri('doc-b')] }),
    currentCrate: ref({}),
    detailId: ref('dataset-1'),
  }
  const mounted = await mountApp(ProfileSummary, { props: { state } })
  expect(content(mounted.root)).toContain('Rules of doc-b')
  expect(element(mounted.root, (node) => node.tag === 'a').props['data-profile']).toBe('doc-b')
  mounted.app.unmount()
  profileItems.value = []
})
