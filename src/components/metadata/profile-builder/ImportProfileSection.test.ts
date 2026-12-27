import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as ProfileMode from '@/lib/profiles/mode'
import * as Rocrate from '@/lib/profiles/rocrate'
import * as ShaclLift from '@/lib/shacl/lift'
import * as Uri from '@/lib/profiles/uri'
import * as Utils from '@/lib/utils'

const Passthrough = moduleDefault(defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.())))
const loadRoCrate = vi.fn(async (_documentId: string) => ({ '@graph': [] }))
const fetchArtifactText = vi.fn()
const profiles = ['doc-a', 'doc-b'].map((documentId) => ({ id: 'genomics', documentId, name: `Rules of ${documentId}` }))
const ImportProfileSection = compileClientComponent(new URL('./ImportProfileSection.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(defineComponent({
    props: { modelValue: { type: [String, Number], default: '' } },
    emits: ['update:modelValue'],
    setup: (props, { attrs, emit }) => () => h('input', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
    }),
  })),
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
  '@/lib/shacl/lift': ShaclLift,
  '@/composables/useAruna': { useAruna: () => ({ profiles: ref(profiles), loadRoCrate }) },
  './useArtifactFetch': { useArtifactFetch: () => ({ fetchArtifactText }) },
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

it('keeps the source SHACL attached when importing a SHACL-only profile crate with unlifted constraints', async () => {
  const fixture = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../../../lib/shacl/__fixtures__/${name}`, import.meta.url)), 'utf8')
  const crateUrl = 'https://example.org/crates/chemical-substance/ro-crate-metadata.json'
  const shapesUrl = 'https://example.org/crates/chemical-substance/constraints/chemical-substance.shacl.ttl'
  const crateText = fixture('chemical-substance-profile-crate.json')
  const shapesText = fixture('chemical-substance.shacl.ttl')
  fetchArtifactText.mockImplementation(async (target: string) => {
    if (target === crateUrl) return crateText
    if (target === shapesUrl) return shapesText
    throw new Error(`not found: ${target}`)
  })
  const applyImport = vi.fn()
  const mounted = await mountApp(ImportProfileSection, { props: { builder: { hasEdits: false, applyImport } } })

  await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props.type !== 'file'), crateUrl)
  await click(button(mounted.root, 'Fetch'))
  await flush()

  expect(applyImport).toHaveBeenCalledOnce()
  const result = applyImport.mock.calls[0]?.[0]
  expect(result.liftNotes?.length).toBeGreaterThan(0)
  expect(result.customShapesText).toBe(shapesText)
  expect(mounted.errors).toEqual([])
  mounted.app.unmount()
})

it.each([false, true])('imports nothing when one of several rule files cannot be read (own fields: %s)', async (ownFields) => {
  const crateUrl = 'https://example.org/crates/two/ro-crate-metadata.json'
  const rules = (id: string) => [
    { '@id': `#rules-of-${id.split('.')[0]}`, '@type': 'ResourceDescriptor', hasRole: { '@id': 'http://www.w3.org/ns/dx/prof/role/validation' }, hasArtifact: { '@id': id } },
    { '@id': id, '@type': 'File', encodingFormat: 'text/turtle' },
  ]
  const first = `@prefix sh: <http://www.w3.org/ns/shacl#> .
    @prefix schema: <http://schema.org/> .
    <https://example.org/first> a sh:NodeShape ; sh:targetClass schema:Dataset ; sh:property [ sh:path schema:name ; sh:minCount 1 ] .`
  // A mode file gives the fields of the form, so nothing else tells that rules are missing.
  const mode = Rocrate.buildProfileCrate({ slug: 'two', name: 'Two', description: '', version: '1.0', datePublished: '2026-12-01', license: 'https://example.org/license', entityRules: ShaclLift.liftShapes(first).entities })
  const fields = (mode['@graph'] as Array<Record<string, unknown>>).filter((entry) => ['mode.json', '#mode-resource'].includes(String(entry['@id'])))
  fetchArtifactText.mockImplementation(async (target: string) => {
    if (target === crateUrl) {
      return JSON.stringify({ '@context': 'https://w3id.org/ro/crate/1.2/context', '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' } },
        { '@id': './', '@type': ['Dataset', 'Profile'], name: 'Two rule files' },
        ...rules('first.ttl'),
        ...rules('second.ttl'),
        ...(ownFields ? fields : []),
      ] })
    }
    if (target.endsWith('/first.ttl')) return first
    throw new Error(`not found: ${target}`)
  })
  const applyImport = vi.fn()
  const mounted = await mountApp(ImportProfileSection, { props: { builder: { hasEdits: false, applyImport } } })

  await typeValue(element(mounted.root, (node) => node.tag === 'input' && node.props.type !== 'file'), crateUrl)
  await click(button(mounted.root, 'Fetch'))
  await flush()

  expect(content(mounted.root)).toContain('The rules file second.ttl is missing.')
  expect(applyImport).not.toHaveBeenCalled()
  mounted.app.unmount()
})
