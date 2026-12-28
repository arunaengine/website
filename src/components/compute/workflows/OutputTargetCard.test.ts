import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Empty = defineComponent(() => () => null)

const OutputTargetCard = compileClientComponent(new URL('./OutputTargetCard.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/DetailDialog.vue': moduleDefault(Empty),
  '@/components/ui/DialogDescription.vue': moduleDefault(Empty),
  '@/components/ui/DialogTitle.vue': moduleDefault(Empty),
  '@/components/ui/Input.vue': moduleDefault(Plain('input')),
  '@/components/ui/NodeLabel.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(Plain('button')),
  '@/components/ui/Textarea.vue': moduleDefault(Plain('textarea')),
  '@/components/ui/InfoHint.vue': moduleDefault(Empty),
  '@/components/metadata/editor/ValueInput.vue': moduleDefault(Empty),
  './BucketChooser.vue': moduleDefault(Empty),
  '@/composables/useWorkflowLaunch': { folderOf: (prefix: string) => prefix },
  '@/lib/crate/editor': { LICENSE_PRESETS: [] },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
})

describe('the run record next to a results dataset', () => {
  const record = async (enabled: boolean) => {
    const { root } = await mountApp(OutputTargetCard, { props: { target: { bucket: 'results', prefix: '', nodeId: null }, crate: false, dataset: { enabled, name: '', description: '', license: '', public: false } } })
    const { checked, disabled } = nodes(root).find((node) => node.props['aria-label'] === 'Keep a record of this run')!.props
    return { checked, disabled }
  }

  it('shows as on and fixed while a results dataset is made from it', async () => {
    expect(await record(true)).toEqual({ checked: true, disabled: true })
    expect(await record(false)).toEqual({ checked: false, disabled: false })
  })
})
