import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { button, click, compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Uri from '@/lib/profiles/uri'
import * as EntityTypes from '@/lib/profiles/entityTypes'
import * as Sources from '@/lib/profiles/sources'
import type { ProfileControl, ProfileViolation } from '@/lib/profiles/types'

const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const field = (tag: string) => defineComponent({
  inheritAttrs: false,
  props: { modelValue: [String, Number], options: Array, invalid: String, disabled: Boolean, placeholder: String },
  emits: ['update:modelValue'],
  setup: (props, { attrs, emit }) => () => h(tag, {
    ...attrs,
    value: props.modelValue,
    options: props.options,
    invalid: props.invalid,
    disabled: props.disabled,
    placeholder: props.placeholder,
    onInput: (value: string) => emit('update:modelValue', value),
  }),
})
const SwitchStub = defineComponent({
  props: { checked: Boolean, disabled: Boolean },
  emits: ['update:checked'],
  setup: (props, { emit }) => () => h('button', { role: 'switch', checked: props.checked, onClick: () => emit('update:checked', !props.checked) }),
})

const ProfileControlField = compileClientComponent(new URL('./ProfileControlField.vue', import.meta.url), {
  '@/components/ui/DateField.vue': moduleDefault(defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
  '@/components/ui/Input.vue': moduleDefault(field('input')),
  '@/components/ui/Textarea.vue': moduleDefault(field('textarea')),
  '@/components/ui/Select.vue': moduleDefault(field('select')),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/lib/profiles/uri': Uri,
  '@/lib/profiles/entityTypes': EntityTypes,
  '@/lib/profiles/sources': Sources,
})

function control(extra: Partial<ProfileControl>): ProfileControl {
  return { id: 'f', label: 'Field', control: 'text', required: false, multiple: false, schema: {}, ...extra } as ProfileControl
}

// The field bound to a value the way the dialog binds it with v-model.
async function bound(start: unknown, props: Record<string, unknown>) {
  const value = ref<unknown>(start)
  const Host = defineComponent(() => () => h(ProfileControlField, { ...props, modelValue: value.value, 'onUpdate:modelValue': (next: unknown) => (value.value = next) }))
  return { value, ...(await mountApp(Host)) }
}

function typeInto(node: HostNode, text: string) {
  ;(node.props.onInput as (value: string) => void)(text)
}

describe('one profile control', () => {
  it('names its constraints, places them on the input and marks an error', async () => {
    const violations: ProfileViolation[] = [{ ruleId: 'r1', pointer: '/name', severity: 'error', message: 'Name required', hint: 'Add the name of the survey.' } as ProfileViolation]
    const { root, app } = await bound('', { control: control({ label: 'Name', required: true, description: 'What the dataset is called.', schema: { type: 'string', minLength: 3, maxLength: 80, pattern: '^[A-Z]', examples: ['Reef survey'] } }), violations })
    const input = element(root, (node) => node.tag === 'input')
    expect(input.props).toMatchObject({ minlength: 3, maxlength: 80, pattern: '^[A-Z]', placeholder: 'e.g. Reef survey', invalid: 'error' })
    const text = content(root)
    expect(text).toContain('Name Required')
    expect(text).toContain('3–80 characters · must match ^[A-Z].')
    expect(text).toContain('Name required')
    expect(text).toContain('Add the name of the survey.')
    app.unmount()
  })

  it('edits a multi-valued text control as rows over an array and splits a legacy comma value', async () => {
    const { value, root, app } = await bound('alpha, beta', { control: control({ label: 'Keyword', multiple: true }) })
    expect(nodes(root).filter((node) => node.tag === 'input').map((node) => node.props.value)).toEqual(['alpha', 'beta'])
    typeInto(nodes(root).filter((node) => node.tag === 'input')[1]!, 'gamma')
    await flush()
    expect(value.value).toEqual(['alpha', 'gamma'])
    await click(button(root, 'Add value'))
    expect(value.value).toEqual(['alpha', 'gamma', ''])
    await click(element(root, (node) => node.tag === 'button' && node.props['aria-label'] === 'Remove Keyword value'))
    expect(value.value).toEqual(['gamma', ''])
    app.unmount()
  })

  it('offers object options by name, drops ones without an id, and checks a multi choice as a list', async () => {
    const options = [{ '@id': 'https://spdx.org/licenses/MIT', name: 'MIT' }, { name: 'No id' }, { '@id': 'https://spdx.org/licenses/CC0-1.0' }]
    const single = await bound('', { control: control({ control: 'select-object', valueOptions: options }) })
    expect(element(single.root, (node) => node.tag === 'select').props.options).toEqual([
      { value: 'https://spdx.org/licenses/MIT', label: 'MIT' },
      { value: 'https://spdx.org/licenses/CC0-1.0', label: 'https://spdx.org/licenses/CC0-1.0' },
    ])
    single.app.unmount()

    const many = await bound(['red'], { control: control({ control: 'select', multiple: true, enumOptions: ['red', 'green'] }) })
    const green = nodes(many.root).filter((node) => node.tag === 'input' && node.props.type === 'checkbox')[1]!
    ;(green.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: true } })
    await flush()
    expect(many.value.value).toEqual(['red', 'green'])
    many.app.unmount()
  })

  it('checks reference URIs of an external entity list one by one', async () => {
    const { value, root, app } = await bound(['https://orcid.org/0000-0002-1825-0097', 'not a uri'], {
      control: control({ label: 'Author', control: 'entity', multiple: true, entityTypes: ['http://schema.org/Person'], entitySources: ['existing-external'] }),
    })
    const inputs = nodes(root).filter((node) => node.tag === 'input')
    expect(inputs.map((node) => node.props.invalid)).toEqual([undefined, 'error'])
    expect(inputs[0]!.props.placeholder).toBe('Reference URI, e.g. https://orcid.org/0000-0002-1825-0097')
    expect(content(root)).toContain(Uri.REFERENCE_URI_MESSAGE)
    await click(button(root, 'Add reference'))
    expect(value.value).toEqual(['https://orcid.org/0000-0002-1825-0097', 'not a uri', ''])
    app.unmount()
  })

  it('picks a data reference of the dataset, or asks to add one first', async () => {
    const empty = await bound('', { control: control({ control: 'entity', entitySources: ['existing-crate'] }), crateOptions: [] })
    expect(content(empty.root)).toContain('Add a data reference below, then pick it here.')
    empty.app.unmount()

    const picks = await bound('', { control: control({ control: 'entity', entitySources: ['existing-crate'] }), crateOptions: [{ value: '#a', label: 'a.csv' }] })
    typeInto(element(picks.root, (node) => node.tag === 'select'), '#a')
    await flush()
    expect(picks.value.value).toBe('#a')
    picks.app.unmount()
  })

  it('changes nothing in a read-only preview', async () => {
    const { value, root, app } = await bound(false, { control: control({ control: 'checkbox', description: 'Contains personal data' }), disabled: true, violations: [{ ruleId: 'r', pointer: '', severity: 'error', message: 'Must be set.' }] })
    expect(content(root)).toContain('Contains personal data')
    await click(element(root, (node) => node.props.role === 'switch'))
    expect(value.value).toBe(false)
    app.unmount()
  })
})
