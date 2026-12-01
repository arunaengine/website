import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { buildForm } from '@/lib/workflows/schemaForm'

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

  it('gives the typed pattern the id when the input is a file glob', async () => {
    const glob = field('file-path-pattern')
    expect(glob.kind).toBe('pattern')
    const { root } = await mountApp(SchemaPathField, { props: { field: glob, value: 's3://b/*.fq' } })
    const typed = nodes(root).filter((node) => node.props.id === 'field-/reads')
    expect(typed.map((node) => node.tag)).toEqual(['input'])
  })
})
