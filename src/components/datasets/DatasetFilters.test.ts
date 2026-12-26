import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp } from '@/test/clientRender'
import * as CrateType from '@/lib/crateType'
import * as Assignable from '@/lib/profiles/assignable'
import * as Utils from '@/lib/utils'

const Bar = defineComponent({
  props: { facets: Array },
  setup: (props) => () => h('p', (props.facets as Array<{ key: string; options?: Array<{ value: string; label: string }> }>)
    .filter((facet) => facet.key === 'profile').flatMap((facet) => facet.options!.map((option) => `${option.value}=${option.label};`))),
})
const profiles = ref([{ id: 'shared', documentId: 'doc-a', name: 'Alpha' }, { id: 'shared', documentId: 'doc-b', name: 'Beta' }, { id: 'single', documentId: 'doc-c', name: 'Gamma' }])
const DatasetFilters = compileClientComponent(new URL('./DatasetFilters.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/search/SearchFilterBar.vue': moduleDefault(Bar),
  '@/composables/useAruna': { useAruna: () => ({ profiles, currentUser: ref(null) }) },
  '@/lib/crateType': CrateType,
  '@/lib/profiles/assignable': Assignable,
  '@/lib/utils': Utils,
})

it('offers every profile by its document and keeps the clear path name of an older link', async () => {
  const shown = async (profile: string | null) => {
    const { root, app } = await mountApp(DatasetFilters, { props: { modelValue: { profile }, groupOptions: [] } })
    const text = content(root)
    app.unmount()
    return text
  }
  expect(await shown(null)).toBe('doc-a=Alpha;doc-b=Beta;doc-c=Gamma;')
  expect(await shown('single')).toBe('doc-a=Alpha;doc-b=Beta;single=Gamma;')
  expect(await shown('shared')).toBe('doc-a=Alpha;doc-b=Beta;doc-c=Gamma;shared=shared;')
})
