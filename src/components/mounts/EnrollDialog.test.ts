import * as VueRuntime from 'vue'
import { defineComponent, h, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api/client'
import * as Commands from '@/lib/mounts/commands'
import * as Rules from '@/lib/mounts/rules'
import * as Utils from '@/lib/utils'
import type { NfsHost } from '@/lib/api'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Field = (tag: string) => defineComponent({ inheritAttrs: false, props: { modelValue: String }, setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue }) })
const Command = defineComponent({ props: { text: String, label: String }, setup: (props) => () => h('pre', { 'data-command': props.label }, props.text) })

const enrollHost = vi.fn()
const rotateHost = vi.fn()
const FINGERPRINT = 'ab'.repeat(32)

const Dialog = compileClientComponent(new URL('./EnrollDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Dialog.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Plain('p')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Plain('footer')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Plain('div')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Plain('h2')),
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/Notice.vue': moduleDefault(Plain('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/Textarea.vue': moduleDefault(Field('textarea')),
  '@/components/mounts/CommandBox.vue': moduleDefault(Command),
  '@/components/mounts/MountStep.vue': moduleDefault(Plain('li')),
  '@/lib/api': { enrollHost, rotateHost },
  '@/lib/mounts/certificate': {
    readPem: (text: string) => (text.startsWith('-----BEGIN CERTIFICATE-----') ? { kind: 'certificate', spki: new Uint8Array([1]) } : null),
    keyFingerprint: async () => FINGERPRINT,
  },
  '@/lib/mounts/commands': Commands,
  '@/lib/mounts/rules': Rules,
  '@/lib/utils': Utils,
})

const NODE = { nodeId: 'n2', label: 'Node B', local: false, client: { baseUrl: 'https://node-b.test/api/v1', token: 't' } }
const HOST: NfsHost = { host_id: 'H1', fingerprints: [FINGERPRINT], allowed_networks: ['10.0.0.0/8'], created_at_ms: 0, worker_pool: false, revoked_at_ms: null } as unknown as NfsHost
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'

const fill = async (root: HostNode, label: string, value: string) => {
  ;(element(root, (node) => node.props['aria-label'] === label).props['onUpdate:modelValue'] as (text: string) => void)(value)
  await flush()
}
const send = (root: HostNode, text: string) => click(element(root, (node) => node.tag === 'button' && content(node).trim() === text))
const error = (root: HostNode) => content(element(root, (node) => node.tag === 'aside'))

async function render(host: NfsHost | null = null) {
  const state = reactive({ open: false })
  const done: NfsHost[] = []
  const wrapper = defineComponent(() => () => h(Dialog, { open: state.open, node: NODE, userId: 'u-1', host, onDone: (made: NfsHost) => done.push(made) }))
  const { root } = await mountApp(wrapper)
  state.open = true
  await flush()
  return { root, done, state }
}

beforeEach(() => {
  enrollHost.mockReset().mockResolvedValue(HOST)
  rotateHost.mockReset().mockResolvedValue(HOST)
})

describe('enrolling a computer for NFS', () => {
  it('checks the certificate, signature and networks before it sends anything', async () => {
    const { root } = await render()
    await send(root, 'Enroll')
    expect(error(root)).toContain('Paste the certificate from step 1.')
    await fill(root, 'Certificate', PEM)
    await send(root, 'Enroll')
    expect(error(root)).toBe('Paste the signature from step 2.')
    await fill(root, 'Signature', ' c2ln ')
    await send(root, 'Enroll')
    expect(error(root)).toContain('Add at least one network.')
    await fill(root, 'Networks the computer connects from', '10.20.0.0/16, 300.1.1.1/8')
    await send(root, 'Enroll')
    expect(error(root)).toBe('300.1.1.1/8 is no network in CIDR notation, such as 10.20.0.0/16.')
    expect(enrollHost).not.toHaveBeenCalled()
  })

  it('enrolls with the key fingerprint and shows the TLS setup next', async () => {
    const { root, done } = await render()
    await fill(root, 'Certificate', PEM)
    await fill(root, 'Signature', 'c2ln')
    await fill(root, 'Networks the computer connects from', '10.20.0.0/16')

    expect(content(root)).toContain(`Key fingerprint ${Utils.truncateMiddle(FINGERPRINT, 10, 6)}`)
    await send(root, 'Enroll')
    expect(enrollHost).toHaveBeenCalledWith({ fingerprints: [FINGERPRINT], proof: 'c2ln', certificate_pem: PEM, allowed_networks: ['10.20.0.0/16'], worker_pool: false }, NODE.client)
    expect(done).toEqual([HOST])
    expect(content(root)).toContain('Computer enrolled on Node B.')
    expect(content(element(root, (node) => node.props['data-command'] === 'Copy the TLS setup'))).toBe(Commands.TLS_SETUP)
  })

  it('changes the key of a computer without asking for networks and shows how to finish', async () => {
    const { root } = await render(HOST)
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Networks the computer connects from')).toBe(false)
    await fill(root, 'Certificate', PEM)
    await fill(root, 'Signature', 'c2ln')
    await send(root, 'Change key')

    expect(rotateHost).toHaveBeenCalledWith('H1', { fingerprints: [FINGERPRINT], proof: 'c2ln', certificate_pem: PEM }, NODE.client)
    expect(content(root)).toContain('Key changed. Open connections of this computer were closed.')
    expect(content(element(root, (node) => node.props['data-command'] === 'Copy the commands'))).toBe(Commands.ROTATE_FINISH)
  })

  it('says a refused signature in plain words', async () => {
    enrollHost.mockRejectedValueOnce(new ApiError(403, 'bad proof'))
    const { root } = await render()
    await fill(root, 'Certificate', PEM)
    await fill(root, 'Signature', 'c2ln')
    await fill(root, 'Networks the computer connects from', '10.20.0.0/16')
    await send(root, 'Enroll')

    expect(error(root)).toBe('The signature does not match this certificate. Run step 2 again with the same certificate.')
  })

  it('drops the answer of a dialog that was closed and opened again', async () => {
    let answer!: (host: NfsHost) => void
    enrollHost.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { root, done, state } = await render()
    await fill(root, 'Certificate', PEM)
    await fill(root, 'Signature', 'c2ln')
    await fill(root, 'Networks the computer connects from', '10.20.0.0/16')
    const sent = send(root, 'Enroll')
    await flush()
    expect(enrollHost).toHaveBeenCalledTimes(1)
    state.open = false
    await flush()
    state.open = true
    await flush()
    answer(HOST)
    await sent

    expect(done).toEqual([])
    expect(content(root)).not.toContain('Computer enrolled')
  })
})
