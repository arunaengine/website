import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import { buildForm, setValue, type Schema } from '@/lib/workflows/schemaForm'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const PathStub = defineComponent({ props: { field: Object }, setup: (props) => () => h('section', { 'data-path': (props.field as { pointer: string }).pointer }) })

const SchemaForm = compileClientComponent(new URL('./SchemaForm.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/IconButton.vue': moduleDefault(Plain('button')),
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/ui/Switch.vue': moduleDefault(Plain('button')),
  '@/components/ui/Textarea.vue': moduleDefault(Plain('textarea')),
  './SchemaPathField.vue': moduleDefault(PathStub),
  '@/lib/textLinks': await import('@/lib/textLinks'),
  '@/lib/workflows/runFill': await import('@/lib/workflows/runFill'),
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
  '@lucide/vue': new Proxy({}, { get: () => Plain('i') }),
})

// The shape of nf-core/demo: sections in $defs joined by allOf, a sample sheet and an outdir.
const DEMO: Schema = {
  type: 'object',
  $defs: {
    input_output_options: {
      title: 'Input/output options',
      description: 'Where the data comes from and goes.',
      type: 'object',
      required: ['input', 'outdir'],
      properties: {
        input: { type: 'string', format: 'file-path', schema: 'assets/schema_input.json', help_text: 'One row per sample.' },
        outdir: { type: 'string', format: 'directory-path' },
        email: { type: 'string', enum: ['always', 'never'] },
      },
    },
    reference_genome_options: {
      title: 'Reference genome options',
      type: 'object',
      required: ['genome'],
      properties: { genome: { type: 'string' }, fasta: { type: 'string', format: 'file-path' }, igenomes_ignore: { type: 'boolean' } },
    },
  },
  allOf: [{ $ref: '#/$defs/input_output_options' }, { $ref: '#/$defs/reference_genome_options' }],
}

async function render(part: 'inputs' | 'settings') {
  const { root } = await mountApp(SchemaForm, { props: { form: buildForm(DEMO), values: { outdir: 'results' }, bindings: {}, diagnostics: new Map(), part } })
  return root
}

// Mounts the form of one schema over `values` and hands back what it sets.
async function edit(properties: Record<string, Schema>, values: Record<string, unknown>) {
  const sets: Array<[string, unknown]> = []
  const props = { form: buildForm({ type: 'object', properties }, values), values, bindings: {}, diagnostics: new Map(), onSet: (pointer: string, value: unknown) => sets.push([pointer, value]) }
  const { root } = await mountApp(SchemaForm, { props })
  return { root, sets, after: () => sets.reduce<unknown>((found, [pointer, value]) => setValue(found, pointer, value), values) }
}

describe('a list of a workflow form', () => {
  const samples: Schema = { type: 'array', items: { type: 'string' } }
  const add = (root: Parameters<typeof nodes>[0]) => click(element(root, (node) => node.tag === 'button' && content(node).includes('Add item')))

  it('starts as a list with its first item and grows behind the items it has', async () => {
    const first = await edit({ samples }, {})
    await add(first.root)
    expect(first.after()).toEqual({ samples: [''] })

    const next = await edit({ samples }, { samples: ['a', 'b'] })
    expect(content(next.root)).toContain('2 items')
    await add(next.root)
    expect(next.after()).toEqual({ samples: ['a', 'b', ''] })
  })

  it('shows a record of a list as JSON and keeps it a record when it is edited', async () => {
    const { root, after } = await edit({ samples: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } } }, { samples: [{ name: 'a' }] })
    const input = element(root, (node) => node.tag === 'input' && node.props.id === 'field-/samples/0')
    expect(input.props['model-value'] ?? input.props.modelValue).toBe('{"name":"a"}')
    ;(input.props['onUpdate:modelValue'] as (text: string) => void)('{"name":"b"}')
    expect(after()).toEqual({ samples: [{ name: 'b' }] })
  })

  it('keeps an item whose text is cleared until it is removed', async () => {
    const { root, after } = await edit({ samples }, { samples: ['a', 'b'] })
    const input = element(root, (node) => node.tag === 'input' && node.props.id === 'field-/samples/0')
    ;(input.props['onUpdate:modelValue'] as (text: string) => void)('')
    expect(after()).toEqual({ samples: ['', 'b'] })
    await click(element(root, (node) => node.tag === 'button' && node.props.label === 'Remove Item 1'))
    expect(after()).toEqual({ samples: ['b'] })
  })

  it('starts an added item at the default the schema names for it', async () => {
    const { root, after } = await edit({ lanes: { type: 'array', items: { type: 'integer', default: 4 } } }, {})
    await add(root)
    expect(after()).toEqual({ lanes: [4] })
  })

  it('starts an added item at null when that is its default', async () => {
    const { root, after } = await edit({ modes: { type: 'array', items: { enum: [null, 'auto'], default: null } } }, {})
    await add(root)
    expect(after()).toEqual({ modes: [null] })
  })
})

describe('the launch form of an nf-core pipeline', () => {
  it('shows data and every required value under Inputs, and the output folder as a name to type', async () => {
    const root = await render('inputs')
    const pointers = nodes(root).map((node) => node.props['data-pointer']).filter(Boolean)
    expect(pointers).toEqual(['/input', '/outdir', '/genome', '/fasta'])
    expect(nodes(root).filter((node) => node.props['data-path']).map((node) => node.props['data-path'])).toEqual(['/input', '/fasta'])
    const outdir = nodes(root).find((node) => node.tag === 'input' && node.props.id === 'field-/outdir')
    expect(outdir?.props.placeholder).toBe('results')
    expect(content(root)).toContain('Relative folder inside the run\'s Results location')
    expect(content(root)).toContain('More details')
    expect(content(root)).toContain('One row per sample.')
    expect(content(root)).not.toContain('This workflow takes no inputs.')
  })

  it('folds the optional settings by their schema section and opens the first', async () => {
    const root = await render('settings')
    const sections = nodes(root).filter((node) => node.tag === 'details' && node.props['data-section'])
    expect(sections.map((node) => node.props['data-section'])).toEqual(['Input/output options', 'Reference genome options'])
    expect(sections.map((node) => Boolean(node.props.open))).toEqual([true, false])
    expect(nodes(sections[0]!).find((node) => node.tag === 'select')?.props.id).toBe('field-/email')
    expect(content(sections[0]!)).toContain('1 setting')
    expect(content(sections[0]!)).toContain('Where the data comes from and goes.')
    expect(content(sections[1]!)).toContain('Igenomes ignore')
  })

  it('links the addresses of a help text and keeps the rest as plain text', async () => {
    const schema: Schema = {
      type: 'object',
      required: ['input'],
      properties: {
        input: { type: 'string', help_text: 'See [usage](https://nf-co.re/demo/usage) or https://example.org/x. <b>bold</b> [bad](javascript:alert(1))' },
      },
    }
    const { root } = await mountApp(SchemaForm, { props: { form: buildForm(schema), values: {}, bindings: {}, diagnostics: new Map(), part: 'inputs' } })
    const help = nodes(root).find((node) => node.props['data-help'] !== undefined)!
    const links = nodes(help).filter((node) => node.tag === 'a')
    expect(links.map((node) => [content(node), node.props.href, node.props.target, node.props.rel])).toEqual([
      ['usage', 'https://nf-co.re/demo/usage', '_blank', 'noopener noreferrer'],
      ['https://example.org/x', 'https://example.org/x', '_blank', 'noopener noreferrer'],
    ])
    expect(nodes(help).some((node) => node.tag === 'b')).toBe(false)
    expect(content(help)).toBe('See usage or https://example.org/x. <b>bold</b> [bad](javascript:alert(1))')
  })
})
