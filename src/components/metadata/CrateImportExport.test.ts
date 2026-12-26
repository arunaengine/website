import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, typeValue, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import { crateGraph } from '@/lib/dataEntities'
import { analyzeCrateJson } from '@/lib/crateImport'
import * as CrateIssues from '@/lib/crate/issues'
import * as Utils from '@/lib/utils'

const replaceMetadataRoCrate = vi.fn()
const previewProfileValidation = vi.fn()
const copyToClipboard = vi.fn(async () => {})
const downloadCrateJson = vi.fn()
const crateRevisions = new Map<string, string | undefined>()
const profiles = ref([{ profileUri: 'https://w3id.org/aruna/profile/known', graphIri: '' }])

const Empty = defineComponent(() => () => null)
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const TextareaStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('textarea', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const NoticeStub = defineComponent((_, { slots }) => () => h('div', slots.default?.()))

const CrateImportExport = compileClientComponent(new URL('./CrateImportExport.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Notice.vue': moduleDefault(NoticeStub),
  '@/components/ui/Textarea.vue': moduleDefault(TextareaStub),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/useAruna': { useAruna: () => ({ profiles, saving: ref(false), replaceMetadataRoCrate, apiBaseUrl: ref('https://node.test'), authToken: ref('T') }) },
  '@/composables/aruna/state': { crateRevisions },
  '@/lib/api': { ApiError, previewProfileValidation },
  '@/lib/crate/issues': CrateIssues,
  '@/lib/dataEntities': { crateGraph },
  '@/lib/crateImport': { analyzeCrateJson, downloadCrateJson },
  '@/lib/utils': { ...Utils, copyToClipboard },
})

const CRATE = {
  '@context': 'https://w3id.org/ro/crate/1.2/context',
  '@graph': [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.2' } },
    { '@id': './', '@type': 'Dataset', name: 'Reef survey', hasPart: [{ '@id': 'a.csv' }], conformsTo: [{ '@id': 'https://w3id.org/aruna/profile/known' }, { '@id': 'https://example.org/profile/other' }] },
    { '@id': 'a.csv', '@type': 'File', name: 'a.csv' },
  ],
}

// The section with a handle on what it exposes to the page header.
async function shown(canImport = true, isPublic = false) {
  const documentId = ref('doc-1')
  const section = ref<{ openImport: () => void; openRaw: () => void } | null>(null)
  const imported = vi.fn()
  const Host = defineComponent(() => () => h(CrateImportExport, { ref: section, crate: CRATE, documentId: documentId.value, canImport, isPublic, groupId: 'g1', onImported: imported }))
  const mounted = await mountApp(Host)
  return { documentId, section, imported, ...mounted }
}

async function paste(root: HostNode, text: string) {
  ;(element(root, (node) => node.tag === 'textarea').props.onInput as (event: { target: { value: string } }) => void)({ target: { value: text } })
  await nextTick()
  await click(button(root, 'Preview pasted JSON'))
}

beforeEach(() => {
  vi.clearAllMocks()
  crateRevisions.clear()
  // An older node was read and named no revision.
  crateRevisions.set('doc-1', undefined)
  // The host tree cannot scroll, so the frame that scrolls the panel into view never runs.
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('window', { setTimeout: () => 1, clearTimeout: () => {} })
  replaceMetadataRoCrate.mockResolvedValue({ id: 'doc-1', updated_at: '2026-12-01T10:00:00Z' })
})

afterEach(() => vi.unstubAllGlobals())

describe('the raw RO-Crate of a dataset', () => {
  it('counts the entities, shows the JSON-LD and copies it', async () => {
    const { root, app } = await shown()
    expect(content(root)).toContain('3 entities')
    expect(content(root)).not.toContain('"Reef survey"')
    await click(button(root, 'RO-Crate JSON-LD (raw)'))
    expect(content(root)).toContain('"name": "Reef survey"')
    await click(element(root, (node) => node.props['aria-label'] === 'Copy JSON-LD to clipboard'))
    expect(copyToClipboard).toHaveBeenCalledWith(JSON.stringify(CRATE, null, 2))
    await click(element(root, (node) => node.props['aria-label'] === 'Download ro-crate-metadata.json'))
    expect(downloadCrateJson).toHaveBeenCalledWith(CRATE)
    app.unmount()
  })
})

describe('importing RO-Crate metadata', () => {
  it('opens only for a caller who may import', async () => {
    const reader = await shown(false)
    reader.section.value?.openImport()
    await flush()
    expect(content(reader.root)).not.toContain('Import RO-Crate metadata')
    reader.app.unmount()
  })

  it('previews pasted metadata, names unknown profiles and replaces only after the confirm', async () => {
    const { root, section, imported, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, '{"@graph": []}')
    expect(content(root)).toContain('Not an RO-Crate: the top-level @context is missing.')

    await paste(root, JSON.stringify(CRATE))
    const text = content(root)
    expect(text).toContain('pasted JSON: Reef survey')
    expect(text).toContain('3 entities in the graph, 1 referenced data file.')
    expect(text).toContain('https://example.org/profile/other')
    expect(text).not.toContain('https://w3id.org/aruna/profile/known')
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()

    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', { rocrate: CRATE })
    expect(imported).toHaveBeenCalledWith({ id: 'doc-1', updated_at: '2026-12-01T10:00:00Z' })
    expect(content(root)).toContain('Imported Reef survey (3 entities).')
    app.unmount()
  })

  it('takes the preview back when the pasted text changes', async () => {
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    expect(content(root)).toContain('pasted JSON: Reef survey')
    await typeValue(element(root, (node) => node.tag === 'textarea'), JSON.stringify(CRATE).replace('Reef survey', 'Reef survey 2'))
    expect(content(root)).not.toContain('pasted JSON: Reef survey')
    expect(content(root)).not.toContain('Replace metadata')
    await click(button(root, 'Preview pasted JSON'))
    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate.mock.calls[0]![1].rocrate['@graph'][1].name).toBe('Reef survey 2')
    app.unmount()
  })

  it('names a refused write and keeps the preview', async () => {
    replaceMetadataRoCrate.mockRejectedValue(new ApiError(403, 'forbidden'))
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(content(root)).toContain('You need write permission in the owning group.')
    expect(content(root)).toContain('pasted JSON: Reef survey')
    app.unmount()
  })

  it('names the files of a public dataset that visitors cannot read before it replaces', async () => {
    previewProfileValidation.mockResolvedValueOnce({ restricted_files: [{ entity_id: 'a.csv', bucket: 'raw', key: 'a.csv' }], restricted_files_complete: true })
    const { root, section, app } = await shown(true, true)
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(previewProfileValidation).toHaveBeenCalledWith(CRATE, { baseUrl: 'https://node.test', token: 'T' }, undefined, 'g1', true)
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(content(root)).toContain('raw/a.csv')
    await click(button(root, 'Replace anyway'))
    expect(replaceMetadataRoCrate).toHaveBeenCalledTimes(1)

    // A check without an answer says so, and one that finds nothing asks nothing.
    previewProfileValidation.mockRejectedValueOnce(new Error('offline'))
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(content(root)).toContain('Visitors may be unable to download some files.')
    expect(replaceMetadataRoCrate).toHaveBeenCalledTimes(1)
    previewProfileValidation.mockResolvedValueOnce({ restricted_files: [], restricted_files_complete: true })
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate).toHaveBeenCalledTimes(2)
    app.unmount()
  })

  it('names the properties Aruna left out of the replaced metadata', async () => {
    replaceMetadataRoCrate.mockResolvedValueOnce({ id: 'doc-1', unknown_properties: { names: ['depth', 'salinity'], total: 2 } })
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(content(root)).toContain('Imported Reef survey')
    expect(content(root)).toContain('Aruna left out 2 properties that no context defines: depth, salinity.')
    app.unmount()
  })

  it('names what Aruna refused in the metadata', async () => {
    replaceMetadataRoCrate.mockRejectedValueOnce(new ApiError(400, 'Validation failed', 'validation_failed', {
      violations: [{ code: 'missing_name', message: 'The root dataset needs a name.', entity_id: './' }],
    }))
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(content(root)).toContain('Aruna refused this metadata, so nothing was replaced.')
    expect(content(root)).toContain('./: The root dataset needs a name.')
    expect(content(root)).not.toContain('Validation failed')

    await click(button(root, 'Replace metadata'))
    expect(content(root)).not.toContain('The root dataset needs a name.')
    app.unmount()
  })

  it('replaces only the revision this page has read and says when the dataset changed since', async () => {
    crateRevisions.set('doc-1', '01JABCDEFGHJKMNPQRSTVWXYZ0')
    replaceMetadataRoCrate.mockRejectedValue(new ApiError(412, 'the document changed since revision 1; it is now at 2'))
    const { root, section, imported, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', { rocrate: CRATE, expected_revision: '01JABCDEFGHJKMNPQRSTVWXYZ0' })
    expect(content(root)).toContain('The dataset changed since this page read it. Nothing was replaced.')
    expect(imported).not.toHaveBeenCalled()
    app.unmount()
  })

  it('replaces the revision the preview was made for, not one read while it was open', async () => {
    crateRevisions.set('doc-1', 'before')
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    // The page of a running run reads its record again.
    crateRevisions.set('doc-1', 'after')
    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate).toHaveBeenCalledWith('doc-1', { rocrate: CRATE, expected_revision: 'before' })
    app.unmount()
  })

  it('replaces no dataset that could not be read', async () => {
    crateRevisions.clear()
    const { root, section, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    // Another dialog reads the dataset only after the preview was made.
    crateRevisions.set('doc-1', 'later')
    await click(button(root, 'Replace metadata'))
    expect(replaceMetadataRoCrate).not.toHaveBeenCalled()
    expect(content(root)).toContain('This dataset could not be read. Nothing was replaced.')
    app.unmount()
  })

  it('drops a preview when the page moves to another dataset', async () => {
    const { root, section, documentId, app } = await shown()
    section.value?.openImport()
    await flush()
    await paste(root, JSON.stringify(CRATE))
    documentId.value = 'doc-2'
    await flush()
    expect(content(root)).not.toContain('pasted JSON: Reef survey')
    expect(content(root)).not.toContain('Import RO-Crate metadata')
    app.unmount()
  })
})
