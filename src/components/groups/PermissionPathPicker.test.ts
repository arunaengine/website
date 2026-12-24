import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as PermissionGlob from '@/lib/permissionGlob'
import * as PermissionPaths from './permission-paths'
import * as Utils from '@/lib/utils'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault, typeValue } from '@/test/clientRender'

const PREFIX = '/realm-1/g/g-1/'
const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const InputStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value) }),
})
const SelectStub = defineComponent({ emits: ['update:modelValue'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('update:modelValue', 'node-2') }, 'other node') })

const useAruna = () => ({
  apiBaseUrl: ref(''),
  authToken: ref('t'),
  realmInfo: ref({ nodes: ['node-1', 'node-2'].map((node_id) => ({ node_id, kind: 'server' })) }),
  nodeInfo: ref({ node: { peer_id: 'node-1' } }),
  listGroupMetadata: vi.fn().mockResolvedValue({ documents: [{ document_path: 'runs [old]/count*' }], total_returned: 1, limit: 100 }),
})
const listGroupDataPaths = vi.fn().mockResolvedValue({
  entries: [
    { kind: 'folder', permission_path: `${PREFIX}data/node-1/reef/raw [private]/` },
    { kind: 'file', permission_path: `${PREFIX}data/node-1/reef/a*.txt` },
  ],
})

const shared = { vue: VueRuntime, '@/composables/useAruna': { useAruna }, '@/lib/permissionGlob': PermissionGlob, '@/lib/utils': Utils, './permission-paths': PermissionPaths, '@/components/ui/Skeleton.vue': moduleDefault(Slotted('i')) }
// The trees show themselves for the folders below, which the renderer finds by name.
const tree = (name: string, modules: Record<string, unknown>) =>
  moduleDefault(Object.assign(compileClientComponent(new URL(`./${name}.vue`, import.meta.url), { ...shared, ...modules }), { name }))
const picker = compileClientComponent(new URL('./PermissionPathPicker.vue', import.meta.url), {
  ...shared,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/RefreshButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/components/nodes/node-display': { kindLabel: {} },
  '@/composables/useRefresh': { useRefresh: (refresh: () => unknown) => ({ busy: ref(false), refresh }) },
  './MetaPathTree.vue': tree('MetaPathTree', {}),
  './DataPathTree.vue': tree('DataPathTree', { '@/lib/api': { ApiError: class extends Error {}, listGroupDataPaths } }),
})

describe('permission path picker', () => {
  it('picks names with wildcard signs as rules that reach those names only', async () => {
    const picked: string[] = []
    const { root, errors } = await mountApp(picker, {
      props: { groupId: 'g-1', pathPrefix: PREFIX, onSelect: (suffixes: string[]) => picked.push(...suffixes) },
    })
    await click(button(root, 'Custom'))
    await flush()
    await click(button(root, 'select folder'))
    await click(button(root, 'a*.txt'))
    await click(button(root, 'other node'))
    await typeValue(element(root, (node) => node.tag === 'input'), 'reef/raw [private]/')
    await click(button(root, 'Select folder'))
    await click(element(root, (node) => node.tag === 'button' && !node.props.title && content(node).trim() === 'Datasets'))
    await flush()
    await click(button(root, 'select folder'))
    await click(button(root, 'count*'))

    expect(errors).toEqual([])
    const named = [
      'data/node-1/reef/raw [private]/x', 'data/node-1/reef/a*.txt', 'data/node-2/reef/raw [private]/x',
      'meta/runs [old]/x', 'meta/runs [old]/count*',
    ]
    expect(picked).toHaveLength(named.length)
    picked.forEach((rule, index) => expect(PermissionGlob.permissionRegex(rule)!.test(named[index]!), rule).toBe(true))
    expect(PermissionGlob.permissionRegex(picked[1]!)!.test('data/node-1/reef/a-secret.txt')).toBe(false)
  })
})
