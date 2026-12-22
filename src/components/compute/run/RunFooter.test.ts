import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Utils from '@/lib/utils'
import { outputFolder } from '@/composables/useCustomRun'
import { button, click, compileClientComponent, content, mountApp, moduleDefault } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const inputs = ref<unknown[]>([])
const problems = ref<Array<{ section: string; field: string; text: string }>>([])

const component = compileClientComponent(new URL('./RunFooter.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(defineComponent((_, { slots }) => () => h('button', slots.default?.()))),
  '@/composables/useCustomRun': {
    outputFolder,
    injectCustomRun: () => ({
      problems,
      inputs,
      outputRows: ref([]),
      cpuCores: ref(2),
      ramGb: ref(2),
      placementSummary: ref('Any node'),
      unassignedPaths: ref([]),
      rememberInputs: ref(false),
      groupId: ref('g1'),
      groupOptions: ref([{ value: 'g1', label: 'Plant genomics' }]),
    }),
  },
  '@/lib/utils': Utils,
  '@/components/ui/FactTile.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, ' ', slots.default?.()]) })),
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
})

describe('run summary', () => {
  it('names the group, the node and the resources, and leaves the rest to the page', async () => {
    const { root } = await mountApp(component)

    expect(content(root)).toMatch(/Group\s*Plant genomics/)
    expect(content(root)).toMatch(/Node\s*Any node/)
    expect(content(root)).toMatch(/Resources\s*2\s*CPU\s*2\s*GiB/)
    expect(content(root)).not.toContain('Inputs')
  })

  it('warns that only logs will be saved and leads to Add output', async () => {
    const onJump = vi.fn()
    const { root } = await mountApp(component, { props: { onJump } })

    expect(content(root)).toContain('Only logs will be saved')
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
    await click(button(root, 'Not started: 1 still needed.'))
    expect(onJump).toHaveBeenCalledWith('section-data', 'run-add-input')
    problems.value = []
  })
})
