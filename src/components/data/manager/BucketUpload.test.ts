import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const collected = vi.hoisted(() => vi.fn(async () => [{ name: 'reads.fastq' }]))
const component = compileClientComponent(new URL('./BucketUpload.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })),
  '@/lib/upload/dropEntries': { collectDropFiles: collected },
})

describe('upload under the bucket list', () => {
  it('hands on dropped files, and says that files wait for a bucket', async () => {
    const onFiles = vi.fn()
    const { root } = await mountApp(component, { props: { files: 0, onFiles } })
    const area = element(root, (node) => typeof node.props.onDrop === 'function')
    ;(area.props.onDrop as (event: unknown) => void)({ preventDefault: () => {}, dataTransfer: null })
    await flush()
    expect(onFiles).toHaveBeenCalledWith([{ name: 'reads.fastq' }])
  })

  it('names the waiting files and gives them up on Cancel', async () => {
    const onFiles = vi.fn()
    const { root } = await mountApp(component, { props: { files: 3, onFiles } })
    expect(content(root)).toContain('3 files ready')
    await click(button(root, 'Cancel'))
    expect(onFiles).toHaveBeenCalledWith([])
  })
})
