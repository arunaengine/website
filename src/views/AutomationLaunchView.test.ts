import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, typeValue } from '@/test/clientRender'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)
const Field = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    props: { modelValue: [String, Number], checked: Boolean, options: Array },
    emits: ['update:modelValue', 'update:checked'],
    setup: (props, { attrs, emit }) => () =>
      h(tag, {
        ...attrs,
        value: props.modelValue,
        checked: props.checked,
        onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
        onClick: () => emit('update:checked', !props.checked),
      }),
  })
const PathStub = defineComponent({
  props: { field: Object, value: String, typed: Boolean },
  emits: ['bind', 'text'],
  setup: (props, { emit }) => () =>
    h('section', { 'data-path': (props.field as { pointer: string }).pointer, 'data-typed': props.typed }, [
      h('button', { onClick: () => emit('bind', [{ bucket: 'reads', key: 'run1/', version_id: '', source_node_id: 'n3' }], false) }, 'Pick'),
      props.value,
    ]),
})

const SCHEMA = {
  type: 'object',
  $defs: {
    io: {
      title: 'Input/output options',
      type: 'object',
      properties: {
        reads: { type: 'string', format: 'directory-path', title: 'Reads folder', help_text: 'One folder per run.' },
        trim: { type: 'boolean' },
        aligner: { type: 'string', enum: ['bwa', 'star'], default: 'star' },
        threads: { anyOf: [{ type: 'integer' }, { type: 'null' }], default: 4 },
      },
    },
  },
  allOf: [{ $ref: '#/$defs/io' }],
}
const values = '{"reads":"{{trigger.reads}}","trim":"{{trigger.trim}}","aligner":"{{trigger.aligner}}","threads":"{{trigger.threads}}"}'
const spec = { triggers: [{ kind: 'manual' }], conditions: { mode: 'all', items: [] }, stages: [{ name: 'count', kind: 'run', workflow_id: 'W1', version: 1, values_json: values }], scope: { limits: {} } }
const start = vi.fn(async (_values: unknown) => ({ kind: 'refused' as const, text: 'Stopped here.' }))
const whole = {
  automation: ref({ automation_id: 'A1', group_id: 'g', name: 'Report', host_node: 'n3', lifecycle: 'active', spec, revision: 2 }),
  earlier: ref(null),
  earlierMissing: ref(false),
  kept: ref(null),
  recent: ref(null),
  schemas: ref(new Map([['W1@1', SCHEMA]])),
  loadState: ref('ready'),
  error: ref(null),
  sending: ref(false),
  reload: vi.fn(),
  start,
}

const view = compileClientComponent(new URL('./AutomationLaunchView.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a'), useRoute: () => ({ params: { automationId: 'A1' }, query: {} }), useRouter: () => ({ push: vi.fn() }) },
  '@/components/dashboard/PageHeader.vue': moduleDefault(Empty),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/compute/run/RunBar.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/SectionHeading.vue': moduleDefault(Empty),
  '@/components/ui/SectionSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/StatusPill.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(Field('button')),
  '@/components/compute/workflows/SchemaPathField.vue': moduleDefault(PathStub),
  '@/components/compute/starts/access': { useStartAccess: () => ({ access: () => ({ write: true, admin: false }), features: () => ({ automations: true, applets: null }) }) },
  '@/components/compute/starts/names': { useStartNames: () => ({ names: {}, want: vi.fn() }) },
  '@/components/compute/starts/values': await import('@/components/compute/starts/values'),
  '@/components/compute/starts/whole': { useWholeStart: () => whole },
  '@/components/workbench/launch': { placeFiles: vi.fn(), useLaunchFiles: () => ({ take: () => null }) },
  '@/composables/useAruna': { useAruna: () => ({ myGroups: ref([{ id: 'g', name: 'Lab' }]) }) },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ displayName: (id: string) => id }) },
  '@/composables/useNow': { useNow: () => ref(Date.parse('2026-12-01T10:00:00Z')) },
  '@/lib/automations/forecast': await import('@/lib/automations/forecast'),
  '@/lib/automations/listing': await import('@/lib/automations/listing'),
  '@/lib/automations/starting': await import('@/lib/automations/starting'),
  '@/lib/automations/states': await import('@/lib/automations/states'),
  '@/lib/automations/words': await import('@/lib/automations/words'),
  '@/lib/workflows/schemaForm': await import('@/lib/workflows/schemaForm'),
  '@/lib/utils': await import('@/lib/utils'),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

describe('the values of a start by hand', () => {
  it('asks each value with a control for its type and sends typed values', async () => {
    const { root } = await mountApp(view)
    await flush()
    expect(element(root, (node) => node.props['data-path'] === '/reads').props['data-typed']).toBe(true)
    expect(content(root)).toContain('One folder per run.')
    expect(element(root, (node) => node.tag === 'select').props.value).toBe('1')
    const threads = element(root, (node) => node.tag === 'input' && node.props.id === 'value-threads')
    expect(threads.props.value).toBe('4')
    expect(threads.props.inputmode).toBe('decimal')

    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Pick'))
    await click(element(root, (node) => node.tag === 'button' && node.props.id === 'value-trim'))
    await typeValue(threads, '8')
    await click(nodes(root).find((node) => node.props['data-start'] !== undefined)!)
    expect(start).toHaveBeenCalledWith({ reads: 's3://reads/run1/', trim: true, aligner: 'star', threads: 8 })
  })

  it('asks for the file that an upload would bring, whole or as its address', async () => {
    const found = whole.automation.value
    const stage = (reads: string) => ({ ...spec.stages[0]!, values_json: JSON.stringify({ reads }) })
    const show = (reads: string) => { whole.automation.value = { ...found, spec: { ...spec, triggers: [{ kind: 'manual' }, { kind: 'data_uploaded', bucket: 'raw' }] as never, stages: [stage(reads)] } } }
    show('{{trigger.path}}')
    const { root, app } = await mountApp(view)
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Pick'))
    await click(nodes(root).find((node) => node.props['data-start'] !== undefined)!)
    expect(start).toHaveBeenLastCalledWith({ path: 's3://reads/run1/' })

    show('s3://{{trigger.bucket}}/{{trigger.key}}')
    await flush()
    expect(content(root)).toContain('Bucket')
    await typeValue(element(root, (node) => node.tag === 'input' && node.props.id === 'value-bucket'), 'raw')
    await typeValue(element(root, (node) => node.tag === 'input' && node.props.id === 'value-key'), 'run1/a.fastq')
    await click(nodes(root).find((node) => node.props['data-start'] !== undefined)!)
    expect(start).toHaveBeenLastCalledWith({ bucket: 'raw', key: 'run1/a.fastq' })
    app.unmount()
    whole.automation.value = found
  })

  it('takes no file of another node, as the host would read its own', async () => {
    const found = whole.automation.value
    whole.automation.value = { ...found, host_node: 'n1' }
    const { root, app } = await mountApp(view)
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node) === 'Pick'))
    expect(element(root, (node) => node.props['data-desk-left'] !== undefined).props.lines).toEqual(['run1/: It is on n3, and this workflow runs on n1.'])
    expect(content(root)).not.toContain('s3://reads/run1/')
    app.unmount()
    whole.automation.value = found
  })

  it('keeps edited values when a refused start reads the earlier run again', async () => {
    const earlier = () => ({ firing_id: 'F1', created_at: '2026-12-01T09:00:00Z', trigger_event: { kind: 'manual', values: { reads: 's3://reads/old/', threads: 2 } } })
    ;(whole.earlier as VueRuntime.Ref<unknown>).value = earlier()
    const { root, app } = await mountApp(view)
    await flush()
    const threads = () => element(root, (node) => node.tag === 'input' && node.props.id === 'value-threads')
    expect(threads().props.value).toBe('2')
    await typeValue(threads(), '8')
    ;(whole.earlier as VueRuntime.Ref<unknown>).value = earlier()
    await flush()
    expect(threads().props.value).toBe('8')
    app.unmount()
    whole.earlier.value = null
  })
})
