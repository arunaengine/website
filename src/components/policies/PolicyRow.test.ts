import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Policies from '@/lib/policies'
import type { Policy, ValidatePolicyResponse } from '@/lib/policies'
import * as Utils from '@/lib/utils'

const validatePolicy = vi.fn<(request: { kind: string; when: string | null; expression: string }) => Promise<ValidatePolicyResponse>>()

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const field = (tag: string) => defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, placeholder: String, disabled: Boolean, ariaLabel: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h(tag, {
    placeholder: props.placeholder,
    disabled: props.disabled,
    'aria-label': props.ariaLabel,
    value: props.modelValue,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})
const SwitchStub = defineComponent({
  props: { checked: Boolean, disabled: Boolean, ariaLabel: String },
  emits: ['update:checked'],
  setup: (props, { emit }) => () => h('input', {
    type: 'checkbox',
    checked: props.checked,
    disabled: props.disabled,
    'aria-label': props.ariaLabel,
    onChange: () => emit('update:checked', !props.checked),
  }),
})

// READ on the configuration of the realm, which the node asks for a check.
const configReader = ref(true)
const PolicyRow = compileClientComponent(new URL('./PolicyRow.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(field('input')),
  '@/components/ui/Select.vue': moduleDefault(field('select')),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/ui/Textarea.vue': moduleDefault(field('textarea')),
  '@/composables/aruna/identity': { hasRealmGrant: (suffix: string, need: string) => suffix === 'admin/config' && need === 'Read' && configReader.value },
  '@/composables/usePolicies': { usePolicies: () => ({ validatePolicy }) },
  '@/lib/utils': Utils,
  '@/lib/policies': Policies,
})

const STORED: Policy = { policy_id: 'p1', name: 'no-public', kind: 'deny', when: '', expression: 'anonymous', enabled: true }

const policy = ref<Policy>(STORED)
const updates: Policy[] = []
const removed = vi.fn()
// Applies each update as the editor would, so the row sees its own edits.
function host(canAdmin: boolean, startOpen = false) {
  return defineComponent(() => () => h(PolicyRow, {
    policy: policy.value,
    canAdmin,
    startOpen,
    onUpdate: (next: Policy) => {
      updates.push(next)
      policy.value = next
    },
    onRemove: removed,
  }))
}

function byLabel(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === label)
}

function byPlaceholder(root: HostNode, placeholder: string): HostNode {
  return element(root, (node) => node.props.placeholder === placeholder)
}

async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (event: { target: { value: string } }) => void)({ target: { value } })
  await flush()
}

beforeEach(() => {
  validatePolicy.mockReset()
  removed.mockReset()
  configReader.value = true
  updates.length = 0
  policy.value = { ...STORED }
})

describe('a policy row', () => {
  it('shows the effect collapsed and edits the fields once opened', async () => {
    const { root, app } = await mountApp(host(true))
    expect(content(root)).toContain('no-public')
    expect(content(root)).toContain('Deny')
    expect(content(root)).not.toContain('anonymous')
    expect(nodes(root).some((node) => node.props.placeholder === 'no-public-writes')).toBe(false)

    await click(byLabel(root, 'Expand policy'))
    await type(byPlaceholder(root, 'no-public-writes'), 'no-anonymous')
    await type(byLabel(root, 'Policy kind'), 'require')
    expect(updates.at(-1)).toEqual({ ...STORED, name: 'no-anonymous', kind: 'require' })
    expect(content(root)).toContain('Require')
    app.unmount()
  })

  it('turns a policy off and removes it', async () => {
    const { root, app } = await mountApp(host(true))
    ;(byLabel(root, 'Enable no-public').props.onChange as () => void)()
    await flush()
    expect(updates.at(-1)).toMatchObject({ enabled: false })
    await click(byLabel(root, 'Expand policy'))
    await click(byLabel(root, 'Remove no-public'))
    expect(removed).toHaveBeenCalledOnce()
    app.unmount()
  })

  it('names the missing fields of a new policy', async () => {
    policy.value = Policies.emptyPolicy()
    const { root, app } = await mountApp(host(true, true))
    const text = content(root)
    expect(text).toContain('Unnamed policy')
    expect(text).toContain('Incomplete')
    expect(text).toContain('A policy needs a name; denials quote it.')
    expect(text).toContain('An expression is required.')
    expect(button(root, 'Check syntax').props.disabled).toBe(true)
    app.unmount()
  })

  it('checks the syntax and forgets the verdict once the expression changes', async () => {
    validatePolicy.mockResolvedValue({ valid: true, errors: [], referenced_variables: ['anonymous'], unknown_variables: [], unknown_functions: [] })
    policy.value = { ...STORED, when: '  ' }
    const { root, app } = await mountApp(host(true, true))
    await click(button(root, 'Check syntax'))
    expect(validatePolicy).toHaveBeenCalledWith({ kind: 'deny', when: null, expression: 'anonymous' })
    expect(content(root)).toContain('Compiles')
    expect(content(root)).toContain('Reads: anonymous')

    await type(byPlaceholder(root, 'anonymous && permission == "write"'), 'anonymous && caller.x')
    expect(content(root)).not.toContain('Compiles')

    validatePolicy.mockResolvedValue({ valid: true, errors: [], referenced_variables: [], unknown_variables: ['caller.x'], unknown_functions: [] })
    await click(button(root, 'Check syntax'))
    expect(content(root)).toContain('Unknown variables: caller.x')
    validatePolicy.mockRejectedValue(new Error('The node is busy'))
    await click(button(root, 'Check syntax'))
    expect(content(root)).toContain('The node is busy')
    expect(content(root)).not.toContain('Compiles')
    app.unmount()
  })

  it('offers no check of the syntax to a group admin the node would refuse it', async () => {
    configReader.value = false
    const { root, app } = await mountApp(host(true, true))
    expect(content(root)).not.toContain('Check syntax')
    expect(byPlaceholder(root, 'no-public-writes').props.disabled).toBe(false)
    expect(content(root)).toContain('Remove policy')
    app.unmount()
  })

  it('leaves a reader without edits', async () => {
    const { root, app } = await mountApp(host(false, true))
    expect(byPlaceholder(root, 'no-public-writes').props.disabled).toBe(true)
    expect(byLabel(root, 'Enable no-public').props.disabled).toBe(true)
    expect(nodes(root).some((node) => node.props['aria-label'] === 'Remove no-public')).toBe(false)
    app.unmount()
  })
})
