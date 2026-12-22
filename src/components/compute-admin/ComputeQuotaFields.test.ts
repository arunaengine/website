import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as ComputeAdmin from '@/lib/computeAdmin'
import * as Utils from '@/lib/utils'
import type { ComputeQuotaDraft } from '@/lib/computeAdmin'

// Each control renders its value and hands a typed value back up.
const InputStub = defineComponent({
  props: { modelValue: [String, Number], ariaLabel: String, disabled: Boolean },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { 'aria-label': props.ariaLabel, value: props.modelValue, disabled: props.disabled, onInput: (value: string) => emit('update:modelValue', value) }),
})
const SelectStub = defineComponent({
  props: { modelValue: String, ariaLabel: String, disabled: Boolean },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('select', { 'aria-label': props.ariaLabel, value: props.modelValue, disabled: props.disabled, onChange: (value: string) => emit('update:modelValue', value) }),
})

const ComputeQuotaFields = compileClientComponent(new URL('./ComputeQuotaFields.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/compute-admin/AmountField.vue': moduleDefault(compileClientComponent(new URL('./AmountField.vue', import.meta.url), {
    vue: VueRuntime,
    '@/components/ui/Input.vue': moduleDefault(InputStub),
    '@/components/ui/Select.vue': moduleDefault(SelectStub),
    '@/lib/utils': Utils,
  })),
  '@/lib/computeAdmin': ComputeAdmin,
})

// The fields bound to a draft the way a parent binds them with v-model.
async function bound(start: ComputeQuotaDraft, disabled = false) {
  const draft = ref(start)
  const Host = defineComponent(() => () => h(ComputeQuotaFields, { modelValue: draft.value, disabled, 'onUpdate:modelValue': (next: ComputeQuotaDraft) => (draft.value = next) }))
  const mounted = await mountApp(Host)
  return { draft, ...mounted }
}

function input(root: HostNode, label: string): HostNode {
  return nodes(root).find((node) => node.tag === 'input' && node.props['aria-label'] === label)!
}

function unit(root: HostNode, label: string): HostNode {
  return nodes(root).find((node) => node.tag === 'select' && node.props['aria-label'] === label)!
}

describe('the compute quota fields', () => {
  it('shows a stored quota in whole units and leaves unset limits empty', async () => {
    const { root, app } = await bound(ComputeAdmin.quotaDraftFromBody({ max_jobs: 4, max_ram_bytes: 8 * 1024 ** 3, max_job_disk_bytes: 512 * 1024 ** 2, max_job_walltime_ms: 5_400_000 }))
    const shown = ['Max runs', 'Max CPU cores', 'Max RAM', 'Max disk', 'Max run time', 'Max run CPU cores', 'Max run RAM', 'Max run disk'].map((label) => input(root, label).props.value)
    expect(shown).toEqual(['4', '', '8', '', '90', '', '', '512'])
    expect(unit(root, 'Max run time unit').props.value).toBe('min')
    expect(unit(root, 'Max RAM unit').props.value).toBe('GiB')
    expect(unit(root, 'Max run disk unit').props.value).toBe('MiB')
    app.unmount()
  })

  it('changes one limit and keeps every other one', async () => {
    const { draft, root, app } = await bound(ComputeAdmin.quotaDraftFromBody({ max_jobs: 4, max_ram_bytes: 8 * 1024 ** 3 }))
    ;(input(root, 'Max CPU cores').props.onInput as (value: string) => void)('16')
    await nextTick()
    ;(unit(root, 'Max RAM unit').props.onChange as (value: string) => void)('TiB')
    await nextTick()
    expect(draft.value.max_cpu_cores).toBe('16')
    expect(draft.value.max_ram_bytes).toEqual({ value: '8', unit: 'TiB' })
    expect(ComputeAdmin.serializeQuotaDraft(draft.value)).toEqual({ max_jobs: 4, max_cpu_cores: 16, max_ram_bytes: 8 * 1024 ** 4 })
    app.unmount()
  })

  it('locks every control while disabled', async () => {
    const { root, app } = await bound(ComputeAdmin.emptyQuotaDraft(), true)
    const controls = nodes(root).filter((node) => node.tag === 'input' || node.tag === 'select')
    expect(controls).toHaveLength(13)
    expect(controls.every((node) => node.props.disabled === true)).toBe(true)
    app.unmount()
  })
})
