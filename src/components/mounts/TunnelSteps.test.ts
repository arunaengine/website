import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Commands from '@/lib/mounts/commands'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Step = defineComponent({
  props: { number: Number, title: String, where: String, needs: String },
  setup: (props, { slots }) => () => h('li', { 'data-step': props.number }, [props.title, slots.default?.()]),
})
const Box = defineComponent({ props: { text: String, label: String }, setup: (props) => () => h('pre', props.text) })

const Steps = compileClientComponent(new URL('./TunnelSteps.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/mounts/CommandBox.vue': moduleDefault(Box),
  '@/components/mounts/MountStep.vue': moduleDefault(Step),
  '@/lib/mounts/commands': Commands,
})

const base = { system: 'linux', api: 'https://node-b.example/api/v1', nodeId: 'n2', bucket: 'plant-raw', prefix: 'reads/', readOnly: false }
const titles = (root: Parameters<typeof nodes>[0]) => nodes(root).filter((node) => node.props['data-step'] !== undefined).map((node) => node.props['data-step'])

describe('the aruna-cli mount steps', () => {
  it('signs in and mounts on the node that holds the bucket, and leaves out the tunnel-only step without a key', async () => {
    const mounted = await mountApp(Steps, { props: { ...base, keyOptions: [] } })
    await flush()
    expect(titles(mounted.root)).toEqual([1, 2, 3])
    const text = content(mounted.root)
    expect(text).toContain('aruna-cli login --api https://node-b.example/api/v1')
    expect(text).toContain('aruna-cli mount plant-raw/reads --node n2')
    expect(text).toContain('It mounts with gio')
    expect(text).not.toContain('--no-mount')
    mounted.app.unmount()
  })

  it('starts only the tunnel with the picked long-lived key, the secret asked for and never written', async () => {
    const picked: string[] = []
    const mounted = await mountApp(Steps, { props: { ...base, system: 'windows', readOnly: true, keyOptions: [{ value: 'AK1', label: 'AK1' }], keyId: '', 'onUpdate:keyId': (value: string) => picked.push(value) } })
    await flush()
    expect(titles(mounted.root)).toEqual([1, 2, 3, 4])
    expect(content(mounted.root)).not.toContain('--no-mount')
    const select = nodes(mounted.root).find((node) => node.tag === 'select')!
    ;(select.props['onUpdate:modelValue'] as (value: string) => void)('AK1')
    expect(picked).toEqual(['AK1'])
    mounted.app.unmount()

    const chosen = await mountApp(Steps, { props: { ...base, system: 'windows', readOnly: true, keyOptions: [{ value: 'AK1', label: 'AK1' }], keyId: 'AK1' } })
    await flush()
    const text = content(chosen.root)
    expect(text).toContain('Older Windows uses Cloud Files in Aruna\\plant-raw')
    expect(text).toContain('aruna-cli mount plant-raw/reads --node n2 --read-only --driver smb --no-mount')
    expect(text).toContain("Read-Host -AsSecureString 'Secret'")
    chosen.app.unmount()
  })
})
