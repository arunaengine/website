import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Utils from '@/lib/utils'
import { outputFolder } from '@/composables/useCustomRun'
import { button, click, compileClientComponent, content, mountApp, moduleDefault } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const inputs = ref<unknown[]>([])
const problems = ref<Array<{ section: string; field: string; text: string }>>([])

const modules = {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(defineComponent((_, { slots }) => () => h('button', slots.default?.()))),
  '@/composables/useCustomRun': {
    outputFolder,
    injectCustomRun: () => ({
      problems,
      inputs,
      outputRows: ref([]),
      unassignedPaths: ref([]),
      rememberInputs: ref(false),
    }),
  },
  '@/lib/utils': Utils,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
}
const component = compileClientComponent(new URL('./RunFooter.vue', import.meta.url), {
  ...modules,
  '@/components/compute/run/RunBar.vue': moduleDefault(compileClientComponent(new URL('./RunBar.vue', import.meta.url), modules)),
})

describe('run summary', () => {
  it('names no node and no resources again, as their sections stand on the page', async () => {
    const { root } = await mountApp(component)

    expect(content(root)).toContain('Ready to run')
    expect(content(root)).not.toContain('CPU')
    expect(content(root)).not.toContain('Any node')
  })

  it('warns that only logs will be saved and leads to Add output', async () => {
    const onJump = vi.fn()
    const { root } = await mountApp(component, { props: { onJump } })

    expect(content(root)).toContain('Only logs saved as output')
    await click(button(root, 'Add output'))
    expect(onJump).toHaveBeenCalledWith('section-data', 'run-add-output')
  })
})

describe('a Run that is not ready', () => {
  it('says it started nothing and leads to the first missing item', async () => {
    inputs.value = []
    problems.value = [{ section: 'section-data', field: 'run-add-input', text: 'Add an input for /work/in/reads.fq' }]
    const onRun = vi.fn()
    const onJump = vi.fn()
    const { root } = await mountApp(component, { props: { onRun, onJump } })
    expect(content(root)).not.toContain('Not started')

    await click(button(root, 'Run'))
    expect(onRun).toHaveBeenCalled()
    expect(content(root)).toContain('Not started: 1 still needed.')

    onJump.mockClear()
    await click(button(root, 'Next: Add an input for /work/in/reads.fq'))
    expect(onJump).toHaveBeenCalledWith('section-data', 'run-add-input')
    problems.value = []
  })
})
