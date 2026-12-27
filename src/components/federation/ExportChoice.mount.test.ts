import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, input, moduleDefault, mountApp, typeValue } from '@/test/clientRender'
import * as Utils from '@/lib/utils'
import * as DataEntities from '@/lib/dataEntities'
import * as DataIdentity from '@/lib/crate/dataIdentity'

const HELD = `https://w3id.org/aruna/data/${'a'.repeat(64)}`
const LINK = 'https://example.org/remote.csv'
const LOCAL_ARN = 'arn:aruna:R:N:s3/reads/one.csv@01JABCDEF0123456789ABCDEFG'
const FOREIGN_ARN = 'https://w3id.org/aruna/data/arn:aruna:F:N:s3/reads/two.csv@01JABCDEF0123456789ABCDEFG'
const REMOTE_ARN = 'arn:aruna:R:M:s3/reads/three.csv@01JABCDEF0123456789ABCDEFG'
const fetchRoCrateRaw = vi.fn()
// The catalog lists one dataset; a search finds one past any count of others.
const listMetadataPage = vi.fn(async () => ({ documents: [{ document_id: 'D1', document_path: 'Reads' }] }))
const searchMetadata = vi.fn(async () => ({ hits: [{ document_id: 'D9001', document_path: 'late', title: 'Late reads' }], nodes_queried: 1, nodes_failed: 0, next_cursor: null }))
const Empty = defineComponent(() => () => null)
const Plain = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const Button = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const modules = {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Button),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain),
  '@/components/ui/Spinner.vue': moduleDefault(Plain),
  '@/composables/useAruna': { useAruna: () => ({ searchMetadata, toMetadataDoc: (item: { document_path: string }) => ({ title: item.document_path }), realm: ref({ id: 'R' }), nodeInfo: ref({ node: { peer_id: 'N' } }) }) },
  '@/composables/aruna/catalog': { listMetadataPage },
  '@/composables/usePicker': await import('@/composables/usePicker'),
  '@vueuse/core': { useDebounceFn: (fn: unknown) => fn },
  '@/composables/aruna/crates': { fetchRoCrateRaw },
  '@/lib/crate/dataIdentity': DataIdentity,
  '@/lib/dataEntities': DataEntities,
  '@/lib/utils': Utils,
}
const ExportChoice = compileClientComponent(new URL('./ExportChoice.vue', import.meta.url), modules)

function crate(...ids: string[]) {
  return {
    '@graph': [
      { '@id': 'ro-crate-metadata.json', about: { '@id': './' } },
      { '@id': './', '@type': 'Dataset', hasPart: ids.map((id) => ({ '@id': id })) },
      ...ids.map((id) => ({ '@id': id, '@type': 'File', name: id })),
    ],
  }
}

async function choose(ids: string[], onSend = vi.fn()) {
  fetchRoCrateRaw.mockResolvedValue(crate(...ids))
  const mounted = await mountApp(ExportChoice, { props: { serving: { name: 'B' }, homeName: 'A', busy: false, onSend } })
  await flush()
  await click(button(mounted.root, 'Reads'))
  await flush()
  const withFiles = element(mounted.root, (node) => node.tag === 'input' && node.props.type === 'radio' && node.props.value === true)
  await (withFiles.props['onUpdate:modelValue'] as (value: unknown) => unknown)?.(true)
  await flush()
  return mounted
}

describe('ExportChoice', () => {
  it('pre-checks stored files and leaves a linked file out of the choice', async () => {
    const onSend = vi.fn()
    const mounted = await choose([HELD, LINK], onSend)
    await click(button(mounted.root, 'Send to B'))
    expect(onSend).toHaveBeenCalledWith({ documentId: 'D1', title: 'Reads', files: [HELD] })
    expect(() => input(mounted.root, 'value', LINK)).toThrow()
    expect(content(mounted.root)).toContain('1 linked file stays a link.')
    mounted.app.unmount()
  })

  it('pre-checks a bare ARN of this realm and leaves a foreign ARN out', async () => {
    const onSend = vi.fn()
    const mounted = await choose([LOCAL_ARN, FOREIGN_ARN], onSend)
    await click(button(mounted.root, 'Send to B'))
    expect(onSend).toHaveBeenCalledWith({ documentId: 'D1', title: 'Reads', files: [LOCAL_ARN] })
    expect(() => input(mounted.root, 'value', FOREIGN_ARN)).toThrow()
    expect(content(mounted.root)).toContain('1 linked file stays a link.')
    mounted.app.unmount()
  })

  it('leaves out a version that only another node of this realm holds', async () => {
    const onSend = vi.fn()
    const mounted = await choose([LOCAL_ARN, REMOTE_ARN], onSend)
    await click(button(mounted.root, 'Send to B'))
    expect(onSend).toHaveBeenCalledWith({ documentId: 'D1', title: 'Reads', files: [LOCAL_ARN] })
    expect(() => input(mounted.root, 'value', REMOTE_ARN)).toThrow()
    expect(content(mounted.root)).toContain('1 linked file stays a link.')
    mounted.app.unmount()
  })

  it('still lets the user send when every file is a link', async () => {
    const mounted = await choose([LINK])
    expect(content(mounted.root)).toContain('This dataset has no files to copy.')
    expect(button(mounted.root, 'Send to B').props.disabled).toBe(false)
    mounted.app.unmount()
  })

  it('finds a dataset by search on the nodes and goes back to the choice', async () => {
    const ExportWithInput = compileClientComponent(new URL('./ExportChoice.vue', import.meta.url), {
      ...modules,
      '@/components/ui/Input.vue': moduleDefault(defineComponent({ props: { modelValue: String }, emits: ['update:modelValue'], setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }) })),
    })
    const mounted = await mountApp(ExportWithInput, { props: { serving: { name: 'B' }, homeName: 'A', busy: false } })
    await flush()
    await typeValue(element(mounted.root, (node) => node.tag === 'input'), 'late')
    await flush()
    expect(searchMetadata).toHaveBeenLastCalledWith('late', expect.objectContaining({ limit: 25 }))
    fetchRoCrateRaw.mockResolvedValue(crate())
    await click(button(mounted.root, 'Late reads'))
    expect(content(mounted.root)).toContain('Send Late reads to B')
    await click(button(mounted.root, 'Back'))
    expect(content(mounted.root)).toContain('Late reads')
    expect(content(mounted.root)).not.toContain('Send Late reads to B')
    mounted.app.unmount()
  })

  it('says when some nodes did not answer a dataset search', async () => {
    searchMetadata.mockResolvedValueOnce({ hits: [], nodes_queried: 2, nodes_failed: 1, next_cursor: null })
    const ExportWithInput = compileClientComponent(new URL('./ExportChoice.vue', import.meta.url), {
      ...modules,
      '@/components/ui/Input.vue': moduleDefault(defineComponent({ props: { modelValue: String }, emits: ['update:modelValue'], setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }) })),
    })
    const mounted = await mountApp(ExportWithInput, { props: { serving: { name: 'B' }, homeName: 'A', busy: false } })
    await flush()
    await typeValue(element(mounted.root, (node) => node.tag === 'input'), 'missing')
    await flush()
    expect(content(mounted.root)).toContain('Datasets of some nodes are missing here.')
    mounted.app.unmount()
  })
})
