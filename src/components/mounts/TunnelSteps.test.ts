import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Commands from '@/lib/mounts/commands'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)
const Step = defineComponent({
  props: { number: Number, title: String, where: String, needs: String },
  setup: (props, { slots }) => () => h('li', { 'data-step': props.number, 'data-needs': props.needs }, [props.title, slots.default?.()]),
})
const Box = defineComponent({ props: { text: String, label: String }, setup: (props) => () => h('pre', props.text) })

const Steps = compileClientComponent(new URL('./TunnelSteps.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': { Plus: Empty },
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Select.vue': moduleDefault(Plain('select')),
  '@/components/mounts/CommandBox.vue': moduleDefault(Box),
  '@/components/mounts/MountStep.vue': moduleDefault(Step),
  '@/lib/mounts/commands': Commands,
})

const base = { system: 'linux', api: 'https://node-b.example/api/v1', nodeId: 'n2', bucket: 'plant-raw', prefix: 'reads/', readOnly: false }
const key = [{ value: 'AK1', label: 'AK1' }]
type Root = Parameters<typeof nodes>[0]
const numbers = (root: Root) => nodes(root).filter((node) => node.props['data-step'] !== undefined).map((node) => node.props['data-step'])
const step = (root: Root, number: number) => nodes(root).find((node) => node.props['data-step'] === number)!

describe('the aruna-cli mount steps', () => {
  it('signs in and mounts on the node that holds the bucket, and leaves out the tunnel-only step without a key', async () => {
    const mounted = await mountApp(Steps, { props: { ...base, keyOptions: [] } })
    await flush()
    expect(numbers(mounted.root)).toEqual([1, 2, 3])
    const text = content(mounted.root)
    expect(text).toContain('aruna-cli login --api https://node-b.example/api/v1')
    expect(text).toContain('aruna-cli mount plant-raw/reads --node n2')
    expect(text).toContain('It mounts with gio')
    expect(text).toContain('12 hours')
    expect(text).toContain('3 seconds')
    expect(text).not.toContain('--no-mount')
    mounted.app.unmount()
  })

  it('names the SMB and Cloud Files drivers apart on Windows, the SMB advice only for SMB', async () => {
    const mounted = await mountApp(Steps, { props: { ...base, system: 'windows', keyOptions: key, keyId: 'AK1' } })
    await flush()
    expect(numbers(mounted.root)).toEqual([1, 2, 3, 4])
    const mount = content(step(mounted.root, 2))
    expect(mount).toContain("aruna-cli mount 'plant-raw/reads' --node 'n2' --driver smb")
    expect(mount).toMatch(/Windows 11 24H2 and later connect the next free drive over SMB\. Its temporary key lasts 12 hours/)
    expect(mount).toContain("aruna-cli mount 'plant-raw/reads' --node 'n2' --driver cloud-files")
    expect(mount).toContain('Any Windows: Cloud Files syncs Aruna\\plant-raw in your user folder, on a session the CLI renews.')
    expect(mount.split('Any Windows')[1]).not.toContain('12 hours')
    expect(step(mounted.root, 3).props['data-needs']).toContain('Windows 11 24H2 or later for SMB on a custom port')
    expect(content(step(mounted.root, 3))).toContain("--driver smb --no-mount")
    expect(content(step(mounted.root, 4))).toContain('If an SMB drive is busy')
    mounted.app.unmount()
  })

  it('marks only SMB read-only on Windows when the file server cannot write but Cloud Files can', async () => {
    const reason = 'The vault locks plant-raw, so the file server only reads it.'
    const mounted = await mountApp(Steps, {
      props: { ...base, system: 'windows', keyOptions: key, keyId: 'AK1', smbReadOnly: true, smbReadOnlyReason: reason },
    })
    await flush()
    const mount = content(step(mounted.root, 2))
    expect(mount).toContain("aruna-cli mount 'plant-raw/reads' --node 'n2' --read-only --driver smb")
    expect(mount).toContain(reason)
    expect(mount).toContain("aruna-cli mount 'plant-raw/reads' --node 'n2' --driver cloud-files")
    expect(mount).not.toContain('--read-only --driver cloud-files')
    expect(content(step(mounted.root, 3))).toContain('--read-only --driver smb --no-mount')
    mounted.app.unmount()
  })

  it('keeps Cloud Files on Windows when the temporary SMB key is blocked', async () => {
    const blocked = 'S3 keys are off for Lab on Node B, so aruna-cli cannot make its temporary key.'
    const mounted = await mountApp(Steps, { props: { ...base, system: 'windows', blocked, keyOptions: [] } })
    await flush()
    expect(numbers(mounted.root)).toEqual([1, 2, 3])
    expect(content(mounted.root)).toContain(`${blocked} Cloud Files still works.`)
    expect(content(step(mounted.root, 2))).toContain('Mount with Cloud Files')
    expect(content(step(mounted.root, 2))).toContain('--driver cloud-files')
    expect(content(mounted.root)).not.toContain('--driver smb')
    mounted.app.unmount()

    const unreadable = await mountApp(Steps, { props: { ...base, system: 'windows', blocked: 'You may not read this folder of Lab.', readable: false, keyOptions: [] } })
    await flush()
    expect(numbers(unreadable.root)).toEqual([])
    expect(content(unreadable.root)).not.toContain('cloud-files')
    unreadable.app.unmount()
  })

  it('offers only Cloud Files on Windows when the node does not take the SMB tunnel', async () => {
    const mounted = await mountApp(Steps, { props: { ...base, system: 'windows', smb: false, keyOptions: key, keyId: 'AK1' } })
    await flush()
    expect(numbers(mounted.root)).toEqual([1, 2, 3])
    expect(content(mounted.root)).toContain('SMB over HTTPS is not on or not confirmed for this node. Cloud Files works without it.')
    expect(content(step(mounted.root, 2))).toContain('Mount with Cloud Files')
    expect(content(mounted.root)).toContain('--driver cloud-files')
    expect(content(mounted.root)).not.toContain('--driver smb')
    expect(content(step(mounted.root, 3))).toBe('Unmount when you are donePress Ctrl+C where the command runs.')
    mounted.app.unmount()
  })

  it('says SMB is still being checked while it shows Cloud Files on Windows', async () => {
    const mounted = await mountApp(Steps, { props: { ...base, system: 'windows', smb: false, smbPending: true, keyOptions: [] } })
    await flush()
    expect(content(mounted.root)).toContain('Checking SMB over HTTPS on this node. Cloud Files works without it.')
    expect(content(mounted.root)).not.toContain('is not on or not confirmed')
    expect(content(mounted.root)).toContain('--driver cloud-files')
    mounted.app.unmount()
  })

  it('starts only the tunnel with the picked long-lived key, the secret asked for and never written', async () => {
    const picked: string[] = []
    const mounted = await mountApp(Steps, { props: { ...base, readOnly: true, keyOptions: key, keyId: '', 'onUpdate:keyId': (value: string) => picked.push(value) } })
    await flush()
    expect(numbers(mounted.root)).toEqual([1, 2, 3, 4])
    expect(content(step(mounted.root, 3))).toContain('Or start only the tunnel')
    expect(content(mounted.root)).not.toContain('--no-mount')
    const select = nodes(mounted.root).find((node) => node.tag === 'select')!
    ;(select.props['onUpdate:modelValue'] as (value: string) => void)('AK1')
    expect(picked).toEqual(['AK1'])
    mounted.app.unmount()
  })

  it('offers only the long-lived key way on macOS and Linux when the CLI cannot make its own key', async () => {
    const blocked = 'aruna-cli cannot make a temporary key for a folder name with ?, *, [, ], { or }.'
    const withKey = await mountApp(Steps, { props: { ...base, prefix: 'QC [reviewed]', blocked, keyOptions: key, keyId: 'AK1' } })
    await flush()
    expect(numbers(withKey.root)).toEqual([1, 2, 3])
    expect(content(withKey.root)).toContain(`${blocked} Start the tunnel with a long-lived S3 key instead.`)
    expect(content(withKey.root)).not.toContain('Copy the mount command')
    expect(content(step(withKey.root, 2))).toContain('Start the tunnel with a long-lived key')
    expect(content(step(withKey.root, 2))).toContain("aruna-cli mount 'plant-raw/QC [reviewed]' --node n2 --no-mount")
    withKey.app.unmount()

    const asked: string[] = []
    const without = await mountApp(Steps, { props: { ...base, blocked, keyOptions: [], offerKey: true, onCreateKey: () => asked.push('key') } })
    await flush()
    expect(numbers(without.root)).toEqual([])
    expect(content(without.root)).toContain('Only a long-lived S3 key of yours on this node works here.')
    ;(nodes(without.root).find((node) => node.tag === 'button')!.props.onClick as () => void)()
    expect(asked).toEqual(['key'])
    without.app.unmount()
  })
})
