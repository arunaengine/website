import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'

const Slotted = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const Dialog = defineComponent({ props: { open: Boolean }, setup: (props, { slots }) => () => (props.open ? h('section', slots.default?.()) : null) })
// The chooser offers these buckets, two of one name on different nodes; one button picks each.
const choices = [
  { bucket: 'dest', nodeId: 'node-1', groupId: 'group' },
  { bucket: 'other', nodeId: 'node-1', groupId: 'group' },
  { bucket: 'remote', nodeId: 'node-2', groupId: 'group' },
  { bucket: 'raw', nodeId: 'node-2', groupId: 'group' },
  { bucket: 'raw', nodeId: 'node-3', groupId: 'group' },
]
const chooserGroups: unknown[] = []
const Chooser = defineComponent({
  props: ['groupId'], emits: ['choose'],
  setup: (props, { emit }) => () => {
    chooserGroups.push(props.groupId)
    return choices.map((choice) => h('button', { onClick: () => emit('choose', choice) }, `Bucket ${choice.bucket} on ${choice.nodeId}`))
  },
})
const Browser = defineComponent({
  props: ['bucket'], emits: ['navigate'],
  setup: (props, { emit }) => () => h('button', { onClick: () => emit('navigate', { bucket: props.bucket, prefix: 'out/' }) }, `Browse ${props.bucket} out`),
})

const modules: Record<string, unknown> = {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(Dialog),
  '@/components/compute/workflows/BucketChooser.vue': moduleDefault(Chooser),
  '@/components/data/ObjectBrowserPanel.vue': moduleDefault(Browser),
  '@/composables/useRealmNodes': {
    useRealmNodes: () => ({ isLocalNode: (id: string) => id === 'node-1' }),
  },
}
for (const name of ['DialogClose', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle']) {
  modules[`@/components/ui/${name}.vue`] = moduleDefault(Slotted)
}
const dialog = compileClientComponent(new URL('./NotebookCopyDialog.vue', import.meta.url), modules)

async function render(count: number) {
  const copy = vi.fn()
  const host = defineComponent({ setup: () => () => h(dialog, { open: true, source: 'a.csv', count, groupId: 'group', onCopy: copy }) })
  const { root, app } = await mountApp(host)
  await flush()
  return { root, app, copy }
}

describe('notebook copy dialog', () => {
  it('offers the group buckets and emits the browsed folder', async () => {
    const { root, app, copy } = await render(1)
    expect(chooserGroups.at(-1)).toBe('group')
    expect(button(root, 'Copy a.csv').props.disabled).toBe(true)
    await click(button(root, 'Bucket dest on node-1'))
    await click(button(root, 'Browse dest out'))
    expect(content(root)).toContain('s3://dest/out/')
    await click(button(root, 'Copy a.csv'))
    expect(copy).toHaveBeenCalledWith({ bucket: 'dest', prefix: 'out/', nodeId: null })
    app.unmount()
  })

  it('drops the folder when the bucket changes and counts files', async () => {
    const { root, app, copy } = await render(3)
    await click(button(root, 'Bucket dest on node-1'))
    await click(button(root, 'Browse dest out'))
    await click(button(root, 'Change'))
    await click(button(root, 'Bucket other on node-1'))
    expect(content(root)).toContain('s3://other/')
    await click(button(root, 'Copy 3 files'))
    expect(copy).toHaveBeenCalledWith({ bucket: 'other', prefix: '', nodeId: null })
    app.unmount()
  })

  it('keeps two buckets of one name apart and copies to the node of the chosen one', async () => {
    const { root, app, copy } = await render(1)
    await click(button(root, 'Bucket raw on node-3'))
    await click(button(root, 'Copy a.csv'))
    expect(copy).toHaveBeenCalledWith({ bucket: 'raw', prefix: '', nodeId: 'node-3' })
    app.unmount()
  })
})
