import * as VueRuntime from 'vue'
import { defineComponent, effectScope, h, nextTick, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as ObjectLinks from '@/lib/assistant/objectLinks'

const activeGroupId = ref('g1')
const DialogStub = defineComponent({
  props: ['raised', 'open', 'tab', 'bucket', 'objectKey', 'name', 'size', 'nodeId', 'groupId', 'browseHref'],
  // Listeners stay undeclared, so the test reads them off the rendered element.
  setup: (props, { attrs }) => () => h('section', { ...props, ...attrs }),
})

const objects = await import('@/composables/useAssistantObject')
const AssistantFileDialog = compileClientComponent(new URL('./AssistantFileDialog.vue', import.meta.url), {
  vue: { ...VueRuntime, defineAsyncComponent: () => DialogStub },
  '@/composables/useGroupSelection': { activeGroupId },
  '@/composables/useAssistantObject': objects,
  '@/lib/assistant/objectLinks': ObjectLinks,
})

function dialog(root: Parameters<typeof nodes>[0]) {
  return nodes(root).find((node) => node.tag === 'section')
}

describe('the file dialog of the assistant', () => {
  it('opens the file a link asks for and closes again', async () => {
    const { root, app } = await mountApp(AssistantFileDialog, { props: { raised: true } })
    expect(dialog(root)).toBeUndefined()

    objects.useAssistantObject().opener.value?.({ bucket: 'reef', key: 'raw/a.fastq', size: 12, nodeId: 'n2' })
    await nextTick()
    const shown = dialog(root)!
    expect(shown.props).toMatchObject({ raised: true, open: true, tab: 'preview', bucket: 'reef', objectKey: 'raw/a.fastq', name: 'a.fastq', size: 12, nodeId: 'n2', groupId: 'g1' })
    expect(shown.props.browseHref).toBe(ObjectLinks.objectHref({ bucket: 'reef', key: 'raw/a.fastq' }))

    ;(shown.props['onUpdate:open'] as (value: boolean) => void)(false)
    await nextTick()
    expect(dialog(root)).toBeUndefined()
    app.unmount()
  })

  it('starts each file on its preview and keeps the tab picked meanwhile', async () => {
    const { root, app } = await mountApp(AssistantFileDialog)
    const open = objects.useAssistantObject().opener.value!
    open({ bucket: 'reef', key: 'a', name: 'Named' })
    await nextTick()
    ;(dialog(root)!.props['onUpdate:tab'] as (value: string) => void)('metadata')
    await nextTick()
    expect(dialog(root)!.props).toMatchObject({ tab: 'metadata', name: 'Named', nodeId: null })
    open({ bucket: 'reef', key: 'b' })
    await nextTick()
    expect(dialog(root)!.props).toMatchObject({ tab: 'preview', objectKey: 'b' })
    app.unmount()
  })

  it('hands the opener back to the surface before it when it goes', async () => {
    const outer = effectScope()
    const before = () => {}
    outer.run(() => objects.provideObjectOpener(before))
    const { app } = await mountApp(AssistantFileDialog)
    expect(objects.useAssistantObject().opener.value).not.toBe(before)
    app.unmount()
    expect(objects.useAssistantObject().opener.value).toBe(before)
    outer.stop()
  })
})
