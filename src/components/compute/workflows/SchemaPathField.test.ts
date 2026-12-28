import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { buildForm, takesText } from '@/lib/workflows/schemaForm'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)

const SchemaPathField = compileClientComponent(new URL('./SchemaPathField.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Empty),
  '@/components/ui/DialogDescription.vue': moduleDefault(Empty),
  '@/components/ui/DialogTitle.vue': moduleDefault(Empty),
  '@/components/ui/IconButton.vue': moduleDefault(Plain('button')),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/compute/InputLocalityHint.vue': moduleDefault(Empty),
  '@/components/compute/starts/MiddleText.vue': moduleDefault(Empty),
  '@/components/compute/RemoteObjectPicker.vue': moduleDefault(Empty),
  './BucketChooser.vue': moduleDefault(Empty),
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ localNodeId: ref(null) }) },
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
  '@/lib/workflows/portCompat': await import('@/lib/workflows/portCompat'),
  '@/lib/workflows/sampleSheet': await import('@/lib/workflows/sampleSheet'),
  '@lucide/vue': new Proxy({}, { get: () => Plain('i') }),
})

const field = (format: string) => buildForm({ type: 'object', properties: { reads: { type: 'string', format } } }).children[0]!

describe('the focus target of a data input', () => {
  it('gives Browse data the id the launch page focuses', async () => {
    const { root } = await mountApp(SchemaPathField, { props: { field: field('file-path') } })
    const browse = nodes(root).find((node) => node.tag === 'button' && content(node).trim() === 'Browse data')
    expect(browse?.props.id).toBe('field-/reads')
    expect(nodes(root).filter((node) => node.props.id === 'field-/reads')).toHaveLength(1)
  })

  it('says the words of the author once, in the place that asks for the data', async () => {
    const about = { ...field('file-path'), description: 'Forward and reverse reads of one sample.' }
    const told = (root: Parameters<typeof nodes>[0]) => nodes(root).filter((node) => node.props['data-input-about'] !== undefined)
    const asking = await mountApp(SchemaPathField, { props: { field: about } })
    expect(told(asking.root)).toHaveLength(1)
    expect(content(nodes(asking.root).find((node) => node.props['data-empty-input'] !== undefined)!)).toContain('Forward and reverse reads of one sample.')
    const chosen = await mountApp(SchemaPathField, { props: { field: about, pins: { bucket: 'raw', key: 'a.fastq.gz', version_id: 'v1', source_node_id: null } } })
    expect(told(chosen.root)).toHaveLength(1)
  })

  it('says what the input takes, with a number only where the schema states one', () => {
    const one = (schema: Record<string, unknown>) => takesText(buildForm({ type: 'object', properties: { reads: schema } }).children[0]!, () => 'FASTQ')
    const item = { type: 'string', format: 'file-path', fileFormat: 'edam:format_1930' }
    expect(one({ type: 'array', items: item, minItems: 2, maxItems: 2 })).toBe('Two FASTQ files')
    expect(one({ type: 'array', items: item, minItems: 1 })).toBe('One or more FASTQ files')
    expect(one({ type: 'array', items: item })).toBe('FASTQ files')
    expect(one(item)).toBe('FASTQ file')
    expect(one({ type: 'string', format: 'directory-path' })).toBe('Folder')
  })

  it('gives the typed pattern the id when the input is a file glob', async () => {
    const glob = field('file-path-pattern')
    expect(glob.kind).toBe('pattern')
    const { root } = await mountApp(SchemaPathField, { props: { field: glob, value: 's3://b/*.fq' } })
    const typed = nodes(root).filter((node) => node.props.id === 'field-/reads')
    expect(typed.map((node) => node.tag)).toEqual(['input'])
  })

  it('marks only the version that is gone where two versions of one file are listed', async () => {
    const old = { bucket: 'raw', key: 'a.fastq.gz', version_id: 'v-old', source_node_id: null }
    const { root } = await mountApp(SchemaPathField, { props: { field: field('file-path'), pins: [old, { ...old, version_id: 'v-new' }], gone: [old] } })
    const rows = nodes(root).filter((node) => node.tag === 'li').map((row) => content(row))
    expect(rows.map((row) => row.includes('No longer found'))).toEqual([true, false])
  })
})
