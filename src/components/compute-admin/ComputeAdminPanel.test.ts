import * as VueRuntime from 'vue'
import { defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, type HostNode } from '@/test/clientRender'
import { ApiError } from '@/lib/api'
import * as ComputeAdmin from '@/lib/computeAdmin'
import type { ComputeConfigBody } from '@/lib/computeAdmin'
import * as Utils from '@/lib/utils'

const api = {
  getComputeConfig: vi.fn(),
  getComputeSnapshots: vi.fn(),
  putComputeConfig: vi.fn(),
  setComputeDrain: vi.fn(),
}
const bootstrapped = ref(true)
const isRealmAdmin = ref(true)

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const titled = (tag: string) => defineComponent({ props: { title: String, message: String }, setup: (props, { slots }) => () => h(tag, [props.title, props.message, slots.default?.(), slots.actions?.()].filter(Boolean)) })
const field = (tag: string) => defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number] },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h(tag, { 'aria-label': attrs['aria-label'], value: props.modelValue, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SwitchStub = defineComponent({
  inheritAttrs: false,
  props: { checked: Boolean, disabled: Boolean },
  emits: ['update:checked'],
  setup: (props, { attrs, emit }) => () => h('button', { role: 'switch', 'aria-label': attrs['aria-label'], checked: props.checked, disabled: props.disabled, onClick: () => emit('update:checked', !props.checked) }),
})

const AmountField = compileClientComponent(new URL('./AmountField.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(field('input')),
  '@/components/ui/Select.vue': moduleDefault(field('select')),
  '@/lib/utils': Utils,
})
const ComputeAdminPanel = compileClientComponent(new URL('./ComputeAdminPanel.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({ props: ['title', 'count'], setup: (props, { slots }) => () => h('h3', [props.title, props.count, slots.actions?.()]) })),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Notice.vue': moduleDefault(titled('div')),
  '@/components/settings/SettingsFold.vue': moduleDefault(defineComponent({ props: { title: String, summary: String }, setup: (props, { slots }) => () => h('section', { 'data-fold': props.summary }, [props.title, slots.default?.()]) })),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/IconButton.vue': moduleDefault(defineComponent({ inheritAttrs: false, props: ['label'], setup: (props, { attrs }) => () => h('button', { ...attrs, 'aria-label': props.label }) })),
  '@/components/ui/EmptyState.vue': moduleDefault(titled('div')),
  '@/components/ui/ErrorPanel.vue': moduleDefault(titled('p')),
  '@/components/ui/Input.vue': moduleDefault(field('input')),
  '@/components/ui/NodeLabel.vue': moduleDefault(defineComponent({ props: ['nodeId'], setup: (props) => () => h('span', props.nodeId) })),
  '@/components/ui/SearchableSelect.vue': moduleDefault(field('select')),
  '@/components/ui/Skeleton.vue': moduleDefault(Empty),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/compute-admin/AmountField.vue': moduleDefault(AmountField),
  '@/components/compute-admin/ComputeQuotaFields.vue': moduleDefault(Empty),
  '@/composables/useAruna': {
    useAruna: () => ({ bootstrapped, currentUser: ref({ id: 'u1' }), discoverableGroups: ref([]), isRealmAdmin, myGroups: ref([{ id: 'g1', name: 'Reef' }]), realmInfo: ref({ nodes: [] }) }),
  },
  '@/composables/useRealmNodes': { useRealmNodes: () => ({ localNodeId: ref('node-1'), displayName: (id: string) => id }) },
  '@/composables/useComputeAdmin': { useComputeAdmin: () => api },
  '@/lib/computeAdmin': ComputeAdmin,
  '@/lib/placement': { knownLocations: () => ['eu-de', 'eu-fr'] },
  '@/lib/utils': Utils,
})

const CONFIG: ComputeConfigBody = {
  links: [{ from: 'eu-de', to: 'eu-fr', bandwidth_bytes_per_sec: 100 * 1024 ** 2 }],
  pessimistic_bandwidth_bytes_per_sec: 10 * 1024 ** 2,
  availability_stale_after_ms: 60_000,
  witness_base_delay_ms: 500,
  session_idle_after_ms: 1_800_000,
  default_group_quota: { max_jobs: 10 },
  group_quotas: [],
}
const SNAPSHOTS = {
  approximate: true,
  operator_draining: false,
  nodes: [{ node_id: 'node-1', membership_generation: 3, publisher_generation: 7, observed_at_ms: 1, compute_draining: false, leaving: false, reserved: { count: 2, cpu_cores: 8, ram_bytes: 1024 ** 3, disk_bytes: 0 }, demand_groups: 1, demand_truncated: false }],
}

function labelled(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === label)
}

async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (value: string) => void)(value)
  await flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  bootstrapped.value = true
  isRealmAdmin.value = true
  api.getComputeConfig.mockResolvedValue(structuredClone(CONFIG))
  api.getComputeSnapshots.mockResolvedValue(structuredClone(SNAPSHOTS))
  api.putComputeConfig.mockImplementation(async (body: ComputeConfigBody) => body)
  api.setComputeDrain.mockResolvedValue({ draining: true, changed: true })
})

describe('the compute administration', () => {
  it('reads nothing for a caller who is not a realm admin', async () => {
    isRealmAdmin.value = false
    const { app } = await mountApp(ComputeAdminPanel)
    expect(api.getComputeConfig).not.toHaveBeenCalled()
    expect(api.getComputeSnapshots).not.toHaveBeenCalled()
    app.unmount()
  })

  it('shows the stored links and node snapshots, and blocks a duplicate link', async () => {
    const { root, app } = await mountApp(ComputeAdminPanel)
    expect(labelled(root, 'From location for link 1').props.value).toBe('eu-de')
    expect(labelled(root, 'Bandwidth for link 1').props.value).toBe('100')
    await click(button(root, 'Add link'))
    await type(labelled(root, 'From location for link 2'), 'eu-de')
    await type(labelled(root, 'To location for link 2'), 'eu-fr')
    await type(labelled(root, 'Bandwidth for link 2'), '50')
    expect(content(root)).toContain('The directed link eu-de to eu-fr appears twice.')
    expect(button(root, 'Save').props.disabled).toBe(true)
    app.unmount()
  })

  it('saves the whole configuration, not a patch', async () => {
    const { root, app } = await mountApp(ComputeAdminPanel)
    await type(labelled(root, 'Bandwidth for link 1'), '200')
    await click(button(root, 'Save'))
    expect(api.putComputeConfig).toHaveBeenCalledWith(expect.objectContaining({
      links: [{ from: 'eu-de', to: 'eu-fr', bandwidth_bytes_per_sec: 200 * 1024 ** 2 }],
      pessimistic_bandwidth_bytes_per_sec: 10 * 1024 ** 2,
      availability_stale_after_ms: 60_000,
      default_group_quota: { max_jobs: 10 },
      group_quotas: [],
    }))
    expect(content(root)).toContain('Compute settings saved')
    app.unmount()
  })

  it('does not undo quotas that somebody else saved since the read', async () => {
    const { root, app } = await mountApp(ComputeAdminPanel)
    await type(labelled(root, 'Bandwidth for link 1'), '200')
    api.getComputeConfig.mockResolvedValue({ ...structuredClone(CONFIG), group_quotas: [{ group_id: 'g1', quota: { max_jobs: 3 } }] })
    await click(button(root, 'Save'))
    expect(api.putComputeConfig).not.toHaveBeenCalled()
    expect(content(root)).toContain('The compute settings changed elsewhere.')
    expect(labelled(root, 'Bandwidth for link 1').props.value).toBe('200')
    app.unmount()
  })

  it('names the settings it read, so the node refuses a save over newer ones', async () => {
    api.getComputeConfig.mockResolvedValue({ ...structuredClone(CONFIG), revision: 'r1' })
    const { root, app } = await mountApp(ComputeAdminPanel)
    await type(labelled(root, 'Bandwidth for link 1'), '200')
    await click(button(root, 'Save'))
    expect(api.putComputeConfig.mock.lastCall![0]).toMatchObject({ expected_revision: 'r1' })
    expect(api.putComputeConfig.mock.lastCall![0]).not.toHaveProperty('revision')
    app.unmount()
  })

  it('shows rates and times in readable units and sends the stored values back', async () => {
    const stored = { ...structuredClone(CONFIG), links: [{ from: 'eu-de', to: 'eu-fr', bandwidth_bytes_per_sec: 125_000_000 }], availability_stale_after_ms: 300_000, catch_up_after_ms: 90_000 }
    api.getComputeConfig.mockResolvedValue(stored)
    const { root, app } = await mountApp(ComputeAdminPanel)
    expect([labelled(root, 'Bandwidth for link 1').props.value, labelled(root, 'Bandwidth for link 1 unit').props.value]).toEqual(['119.2', 'MiB'])
    expect([labelled(root, 'Availability stale after').props.value, labelled(root, 'Availability stale after unit').props.value]).toEqual(['5', 'min'])
    await type(labelled(root, 'Notebook idle timeout'), '45')
    await click(button(root, 'Save'))
    // A setting this page does not know goes back as it came.
    expect(api.putComputeConfig).toHaveBeenCalledWith({ ...stored, session_idle_after_ms: 2_700_000 })
    app.unmount()
  })

  it('reads everything again on a refresh, but keeps unsaved edits', async () => {
    const page = reactive({ revision: 0 })
    const { root, app } = await mountApp(defineComponent(() => () => h(ComputeAdminPanel, page)))
    page.revision++
    await flush()
    expect(api.getComputeConfig).toHaveBeenCalledTimes(2)
    await type(labelled(root, 'Bandwidth for link 1'), '200')
    page.revision++
    await flush()
    expect(api.getComputeConfig).toHaveBeenCalledTimes(2)
    expect(api.getComputeSnapshots).toHaveBeenCalledTimes(3)
    expect(labelled(root, 'Bandwidth for link 1').props.value).toBe('200')
    app.unmount()
  })

  it('names a node without the compute configuration and a failed read', async () => {
    api.getComputeConfig.mockRejectedValueOnce(new ApiError(404, 'missing'))
    const old = await mountApp(ComputeAdminPanel)
    expect(content(old.root)).toContain('Compute configuration is unavailable')
    old.app.unmount()

    api.getComputeConfig.mockRejectedValueOnce(new ApiError(500, 'storage broke'))
    const broken = await mountApp(ComputeAdminPanel)
    expect(content(broken.root)).toContain('storage broke')
    expect(() => button(broken.root, 'Save')).toThrow()
    broken.app.unmount()
  })

  it('shows the demand of the group picked last, not of a slower answer', async () => {
    const { root, app } = await mountApp(ComputeAdminPanel)
    const answers: Array<(value: unknown) => void> = []
    api.getComputeSnapshots.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const group = (group_id: string) => ({ ...structuredClone(SNAPSHOTS), group: { group_id, demand: { count: 1, cpu_cores: 1, ram_bytes: 0, disk_bytes: 0 }, quota: {}, truncated: false } })
    await type(labelled(root, 'Group demand lookup'), 'g-slow')
    await type(labelled(root, 'Group demand lookup'), 'g1')
    answers[1]!(group('g1'))
    await flush()
    answers[0]!(group('g-slow'))
    await flush()
    expect(api.getComputeSnapshots).toHaveBeenLastCalledWith('g1')
    expect(content(root)).toContain('Reef')
    expect(content(root)).not.toContain('g-slow')
    app.unmount()
  })

  it('drains this node and says whether that changed anything', async () => {
    const { root, app } = await mountApp(ComputeAdminPanel)
    const toggle = labelled(root, 'Accept new compute work on this node')
    expect(toggle.props.checked).toBe(true)
    await click(toggle)
    expect(api.setComputeDrain).toHaveBeenCalledWith(true)
    expect(content(root)).toContain('This node is now draining.')
    expect(content(root)).toContain('Draining')

    api.setComputeDrain.mockResolvedValueOnce({ draining: true, changed: false })
    await click(labelled(root, 'Accept new compute work on this node'))
    expect(api.setComputeDrain).toHaveBeenLastCalledWith(false)
    expect(content(root)).toContain('This node was already draining.')
    app.unmount()
  })
})
