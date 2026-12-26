import { readFileSync } from 'node:fs'
import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import { fromRoCrate } from '@/lib/crate/editor'
import { analyzeCrateJson } from '@/lib/crateImport'
import { slugify } from '@/lib/profiles/emit'
import * as Utils from '@/lib/utils'

const source = readFileSync(new URL('./ImportCrateDialog.vue', import.meta.url), 'utf8')

const Empty = defineComponent(() => () => null)
const Slot = defineComponent((_, { slots }) => () => h('div', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const TextareaStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('textarea', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const ImportCrateDialog = compileClientComponent(new URL('./ImportCrateDialog.vue', import.meta.url), {
  vue: VueRuntime,
  ...Object.fromEntries(['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter', 'DialogClose', 'Notice'].map((name) => [`@/components/ui/${name}.vue`, moduleDefault(Slot)])),
  '@/components/ui/DiscardDraftConfirm.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Textarea.vue': moduleDefault(TextareaStub),
  '@/components/metadata/CrateGraph.vue': moduleDefault(Empty),
  '@/composables/useAruna': { profileReferenceIri: () => null, useAruna: () => ({ profiles: ref([]) }) },
  '@/lib/crateImport': { analyzeCrateJson },
  '@/lib/crate/editor': { fromRoCrate },
  '@/lib/profiles/emit': { slugify },
  '@/lib/utils': Utils,
})

const crate = (name: string) => JSON.stringify({
  '@context': 'https://w3id.org/ro/crate/1.2/context',
  '@graph': [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.2' } },
    { '@id': './', '@type': 'Dataset', name },
  ],
})

describe('ImportCrateDialog', () => {
  it('contains only the JSON-LD draft import surface', () => {
    expect(source).toContain('analyzeCrateJson')
    expect(source).toContain('fromRoCrate')
    expect(source).toContain("(e: 'imported', draft: CrateDraft): void")
    expect(source).toContain('>Import RO-Crate</DialogTitle>')
    expect(source).not.toContain('startTab')
    expect(source).not.toContain('TabsTrigger')
    expect(source).not.toContain('createMetadata')
  })

  it('uses only the text that was previewed last', async () => {
    const imported = vi.fn()
    const { root, app } = await mountApp(ImportCrateDialog, { props: { open: true, onImported: imported } })
    const text = element(root, (node) => node.tag === 'textarea')
    await typeValue(text, crate('Reef survey'))
    await click(button(root, 'Preview pasted JSON'))
    expect(content(root)).toContain('pasted JSON: Reef survey')

    await typeValue(text, crate('Corrected survey'))
    expect(content(root)).not.toContain('pasted JSON: Reef survey')
    expect(button(root, 'Use this RO-Crate').props.disabled).toBe(true)

    await click(button(root, 'Preview pasted JSON'))
    await click(button(root, 'Use this RO-Crate'))
    expect(JSON.stringify(imported.mock.calls[0]![0])).toContain('Corrected survey')
    app.unmount()
  })
})
