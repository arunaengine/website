import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'
import * as ProfileIri from '@/composables/aruna/profileIri'
import * as DataEntities from '@/lib/dataEntities'
import * as DatasetAboutLib from '@/lib/datasetAbout'
import { readableIri } from '@/lib/identifiers'
import * as Utils from '@/lib/utils'

const Empty = moduleDefault(defineComponent(() => () => null))
const Passthrough = moduleDefault(defineComponent((_, { slots }) => () => h('div', slots.default?.())))
const LinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup: (props, { slots }) => () => h('a', { to: props.to }, slots.default?.()),
})

const ProfileSummary = compileClientComponent(new URL('./ProfileSummary.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@/components/ui/Badge.vue': Passthrough,
  '@/components/ui/Dialog.vue': Passthrough,
  '@/components/ui/DialogContent.vue': Passthrough,
  '@/components/ui/DialogDescription.vue': Passthrough,
  '@/components/ui/DialogHeader.vue': Passthrough,
  '@/components/ui/DialogTitle.vue': Passthrough,
  '@/components/metadata/view/RequirementFindings.vue': Passthrough,
  '@/composables/useAruna': {
    readableIri,
    useAruna: () => ({
      profiles: ref([]),
      profileValidationStatuses: ref({}),
      loadProfileValidationStatus: vi.fn(async () => undefined),
      revalidateProfileValidationStatus: vi.fn(async () => undefined),
    }),
  },
  '@/composables/aruna/profileIri': ProfileIri,
  '@/lib/dataEntities': DataEntities,
  '@/lib/utils': Utils,
})

const DatasetAbout = compileClientComponent(new URL('./DatasetAbout.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: LinkStub },
  '@vueuse/core': { useResizeObserver: () => {} },
  '@/components/ui/Button.vue': Passthrough,
  '@/components/ui/SectionHeading.vue': Empty,
  '@/components/ui/Skeleton.vue': Empty,
  '@/components/metadata/EntityFieldList.vue': Empty,
  '@/components/metadata/view/ProfileSummary.vue': moduleDefault(ProfileSummary),
  '@/components/metadata/view/PersistentIdRow.vue': Empty,
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([]) }) },
  '@/lib/datasetAbout': DatasetAboutLib,
  '@/lib/dataEntities': DataEntities,
  '@/lib/utils': Utils,
})

function aboutState(overrides: Record<string, unknown> = {}) {
  return {
    current: ref({ ulid: 'd1', title: 'Example', description: '', type: 'Dataset', license: '', keywords: [], conformsToIds: [] }),
    currentCrate: ref({}),
    presentation: ref({ fields: [], people: [], organizations: [], entities: [], comments: [] }),
    licenseLabel: ref(''),
    loadingCrate: ref(false),
    crateNotReady: ref(false),
    crateError: ref<string | null>(null),
    cratePending: ref<Record<string, boolean>>({}),
    detailId: ref('d1'),
    fetchCrate: vi.fn(),
    fetchedSummary: ref(null),
    ...overrides,
  }
}

describe('DatasetAbout', () => {
  it('shows Unknown for license and profile when the crate failed to load or is not ready', async () => {
    for (const patch of [{ crateError: ref('500 Server Error') }, { crateNotReady: ref(true) }]) {
      const mounted = await mountApp(DatasetAbout, { props: { state: aboutState(patch) } })
      const text = content(mounted.root)
      expect(text).toContain('LicenseUnknown')
      expect(text).toContain('ProfileUnknown')
      expect(text).not.toContain('Not given')
      expect(text).not.toContain('No profile')
      mounted.app.unmount()
    }
  })
})
