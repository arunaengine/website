import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, Object.values(slots).map((slot) => slot?.())),
})
const Empty = defineComponent(() => () => null)
const Field = defineComponent({
  props: { modelValue: String, placeholder: String },
  setup: (props, { attrs }) => () => h('input', { ...attrs, value: props.modelValue, 'data-field': props.placeholder ?? attrs['aria-label'] }),
})
const Dialog = defineComponent({
  props: { open: Boolean },
  setup: (props, { slots }) => () => (props.open ? h('section', [slots.header?.(), slots.default?.(), slots.footer?.()]) : null),
})
const createTool = vi.fn()

const Add = compileClientComponent(new URL('./ToolAddDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Dialog),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/IconButton.vue': moduleDefault(Plain('button')),
  '@/components/ui/Input.vue': moduleDefault(Field),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Textarea.vue': moduleDefault(Field),
  '@/composables/aruna/state': { nodeClientReady: async () => ({ baseUrl: 'https://serving.test/api/v1' }) },
  '@/composables/useAruna': { useAruna: () => ({ sessionEpoch: ref(1) }) },
  '@/lib/api': { ApiError, apiErrorMessage: (cause: unknown) => String((cause as Error).message) },
  '@/lib/api/workflows': { createTool },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

const field = (root: HostNode, name: string) => nodes(root).find((node) => node.tag === 'input' && node.props['data-field'] === name)!
const type = async (root: HostNode, name: string, text: string) => {
  ;(field(root, name).props['onUpdate:modelValue'] as (value: string) => void)(text)
  await flush()
}
const addButton = (root: HostNode) => nodes(root).find((node) => node.tag === 'button' && content(node).includes('Add to the catalog'))!

describe('adding a tool to the catalog', () => {
  it('sends the definition built from the fields once and names a version the catalog holds already', async () => {
    createTool.mockReset().mockRejectedValue(new ApiError(409, 'exists'))
    const mounted = await mountApp(Add, { props: { open: true, groupId: 'g1' } })
    await flush()
    const root = mounted.root
    expect(content(root)).toContain('The tool needs a title and an ID.')
    await type(root, 'Reverse lines', 'Reverse')
    await type(root, 'reverse', 'reverse')
    await type(root, 'quay.io/biocontainers/fastp:0.23.4', 'debian:stable-slim')
    expect(nodes(root).some((node) => node.props['data-problem'] !== undefined)).toBe(false)

    await (addButton(root).props.onClick as () => Promise<void>)()
    await flush()
    expect(createTool).toHaveBeenCalledOnce()
    expect(createTool.mock.calls[0][0]).toEqual({
      group_id: 'g1',
      definition: { id: 'reverse', version: '1', title: 'Reverse', image: { name: 'debian:stable-slim' }, inputs: [], outputs: [] },
    })
    expect(content(root)).toContain('The catalog holds reverse version 1 already.')
    mounted.app.unmount()
  })

  it('uses edited JSON as it is and says the fields are not used then', async () => {
    createTool.mockReset().mockResolvedValue({ tool_id: 'x', version: '2', title: 'X', inputs: [], outputs: [] })
    const mounted = await mountApp(Add, { props: { open: true, groupId: 'g1' } })
    await flush()
    await type(mounted.root, 'Definition (JSON)', '{"id":"x","version":"2","title":"X","command":"rev"}')

    expect(content(mounted.root)).toContain('The JSON is used as it is; the fields above are not.')
    await (addButton(mounted.root).props.onClick as () => Promise<void>)()
    expect(createTool.mock.calls[0][0].definition).toEqual({ id: 'x', version: '2', title: 'X', command: 'rev' })
    mounted.app.unmount()
  })
})
