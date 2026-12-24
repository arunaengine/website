import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, flush, moduleDefault, mountApp } from '@/test/clientRender'
import * as ProfileMode from '@/lib/profiles/mode'
import * as Rocrate from '@/lib/profiles/rocrate'
import * as Uri from '@/lib/profiles/uri'
import * as Utils from '@/lib/utils'

const Passthrough = moduleDefault(defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.())))
const loadRoCrate = vi.fn(async (_documentId: string) => ({ '@graph': [] }))
const profiles = ['doc-a', 'doc-b'].map((documentId) => ({ id: 'genomics', documentId, name: `Rules of ${documentId}` }))
const ImportProfileSection = compileClientComponent(new URL('./ImportProfileSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': Passthrough,
  '@/components/ui/Button.vue': moduleDefault(defineComponent({
    inheritAttrs: false,
    setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
  })),
  '@/components/ui/SearchableSelect.vue': moduleDefault(defineComponent({
    props: { options: { type: Array, default: () => [] } },
    emits: ['update:modelValue'],
    setup: (props, { emit }) => () => (props.options as Array<{ value: string; label: string }>).map((option) =>
      h('button', { onClick: () => emit('update:modelValue', option.value) }, option.label)),
  })),
  '@/components/ui/Notice.vue': Passthrough,
  '@/components/ui/Spinner.vue': Passthrough,
  '@/lib/profiles/mode': ProfileMode,
  '@/lib/profiles/rocrate': Rocrate,
  '@/lib/profiles/uri': Uri,
  '@/lib/utils': Utils,
  '@/composables/useAruna': { useAruna: () => ({ profiles: ref(profiles), loadRoCrate }) },
  './useArtifactFetch': { useArtifactFetch: () => ({ fetchArtifactText: vi.fn() }) },
  './LiftNotesPanel.vue': Passthrough,
})

it('starts from the chosen profile when groups share its path name', async () => {
  const mounted = await mountApp(ImportProfileSection, { props: { builder: { hasEdits: false, applyImport: vi.fn() } } })
  await click(button(mounted.root, 'Rules of doc-b'))
  await click(button(mounted.root, 'Use as starting point'))
  await flush()
  expect(loadRoCrate).toHaveBeenCalledWith('doc-b')
  mounted.app.unmount()
})
