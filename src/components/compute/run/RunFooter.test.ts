import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Tes from '@/lib/tes'
import { outputFolder } from '@/composables/useCustomRun'
import { button, click, compileClientComponent, content, mountApp, moduleDefault } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const inputs = ref<unknown[]>([])
const asked = ref<string[] | null>(null)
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
      language: ref({ file: 'run.sh' }),
      hasScript: ref(false),
      image: ref('minimap2'),
      placementSummary: ref('Any node'),
      unassignedPaths: ref([]),
      rememberInputs: ref(false),
      groupId: ref('g1'),
      groupOptions: ref([{ value: 'g1', label: 'Plant genomics' }]),
      savedStart: ref(asked.value ? { run: { ask: { inputs: asked.value } } } : null),
    }),
  },
  '@/lib/tes': Tes,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/IconTile.vue': moduleDefault({ render: () => null }),
})

const fixedRef = { kind: 'file', url: 's3://refs/k12.fna.gz', path: '/work/in/ref/k12.fna.gz', name: 'k12.fna.gz' }

describe('run summary', () => {
  it('counts an asked input of a saved run before it is chosen', async () => {
    inputs.value = [fixedRef]
    asked.value = ['/work/in/genome.fasta']
    const { root } = await mountApp(component)

    expect(content(root)).toMatch(/Inputs\s*2/)
    expect(content(root)).toMatch(/Group\s*Plant genomics/)
  })

  it('counts every listed input of a run that is not saved', async () => {
    inputs.value = [fixedRef, { ...fixedRef, path: '/work/in/genome.fasta' }]
    asked.value = null
    const { root } = await mountApp(component)

    expect(content(root)).toMatch(/Inputs\s*2/)
  })
})

describe('a Run that is not ready', () => {
  it('says it started nothing and leads to the first missing item', async () => {
    inputs.value = []
    asked.value = null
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
