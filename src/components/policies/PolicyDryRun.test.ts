import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import * as Policies from '@/lib/policies'
import * as Utils from '@/lib/utils'

const dryRun = vi.fn()

const Empty = defineComponent(() => () => null)
const Passthrough = defineComponent((_, { slots }) => () => h('span', slots.default?.()))
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const field = (tag: string) => defineComponent({
  inheritAttrs: false,
  props: { modelValue: String, placeholder: String, options: Array, ariaLabel: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h(tag, {
    placeholder: props.placeholder,
    'aria-label': props.ariaLabel,
    value: props.modelValue,
    options: props.options,
    onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
  }),
})

const PolicyDryRun = compileClientComponent(new URL('./PolicyDryRun.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(Passthrough),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Input.vue': moduleDefault(field('input')),
  '@/components/ui/Select.vue': moduleDefault(field('select')),
  '@/components/ui/Textarea.vue': moduleDefault(field('textarea')),
  '@/composables/usePolicies': { usePolicies: () => ({ dryRun }) },
  '@/lib/utils': Utils,
  '@/lib/policies': Policies,
})

const DRAFT = [{ id: 'p1', name: 'no-public', expression: 'false' }]

function byPlaceholder(root: HostNode, placeholder: string): HostNode {
  return element(root, (node) => node.props.placeholder === placeholder)
}

function byLabel(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === label)
}

async function type(node: HostNode, value: string) {
  ;(node.props.onInput as (event: { target: { value: string } }) => void)({ target: { value } })
  await VueRuntime.nextTick()
}

beforeEach(() => {
  dryRun.mockReset()
  dryRun.mockResolvedValue({ denied: false, trace: [] })
})

describe('the policy test console', () => {
  it('offers the effective set only in a group, and runs only with a path', async () => {
    const realm = await mountApp(PolicyDryRun, { props: { scope: 'realm', draft: DRAFT, dirty: false } })
    expect((byLabel(realm.root, 'Policies to evaluate').props.options as Array<{ value: string }>).map((option) => option.value)).toEqual(['saved', 'draft'])
    expect(button(realm.root, 'Run test').props.disabled).toBe(true)
    realm.app.unmount()

    const group = await mountApp(PolicyDryRun, { props: { scope: 'group', groupId: 'g1', draft: DRAFT, dirty: true } })
    expect((byLabel(group.root, 'Policies to evaluate').props.options as Array<{ label: string }>).map((option) => option.label)).toEqual(['Saved group policies', 'Effective (realm + group)', 'Unsaved draft (1)'])
    group.app.unmount()
  })

  it('asks the saved group set with the sample request and shows the denial trace', async () => {
    dryRun.mockResolvedValue({
      denied: true,
      policy_name: 'no-public',
      matched_scope: 'group(01JABCDEFGHIJ)',
      reason: 'Public datasets need review.',
      trace: [{ policy_id: 'p1', name: 'no-public', scope: 'group(01JABCDEFGHIJ)', result: 'denied', applicable: true }],
    })
    const { root, app } = await mountApp(PolicyDryRun, { props: { scope: 'group', groupId: 'g1', draft: DRAFT, dirty: false } })
    await type(byPlaceholder(root, '/{realm}/g/{group}/objects/bucket/key'), ' /r/g/g1/meta/a ')
    await type(byPlaceholder(root, '{"visibility": "public"}'), '{"visibility":"public"}')
    await click(button(root, 'Run test'))
    expect(dryRun).toHaveBeenCalledWith({ path: '/r/g/g1/meta/a', permission: 'write', operation: 'rest', user: undefined, body: { visibility: 'public' }, params: undefined, headers: undefined, group_id: 'g1', scope: 'group' })
    const text = content(root)
    expect(text).toContain('Denied')
    expect(text).toContain('by no-public in group 01JABCDE…')
    expect(text).toContain('Public datasets need review.')
    app.unmount()
  })

  it('tests the unsaved draft as candidates and says so', async () => {
    const { root, app } = await mountApp(PolicyDryRun, { props: { scope: 'group', groupId: 'g1', draft: DRAFT, dirty: true } })
    await type(byLabel(root, 'Policies to evaluate'), 'draft')
    expect(content(root)).toContain('Testing unsaved edits.')
    await type(byPlaceholder(root, '/{realm}/g/{group}/objects/bucket/key'), '/r/g/g1/meta/a')
    await click(button(root, 'Run test'))
    expect(dryRun.mock.calls[0][0]).toMatchObject({ candidate_policies: DRAFT, group_id: 'g1' })
    expect(dryRun.mock.calls[0][0].scope).toBeUndefined()
    expect(content(root)).toContain('No policy denied this request.')
    app.unmount()
  })

  it('refuses parameters that are not a JSON object before asking the node', async () => {
    const { root, app } = await mountApp(PolicyDryRun, { props: { scope: 'realm', draft: [], dirty: false } })
    await type(byPlaceholder(root, '/{realm}/g/{group}/objects/bucket/key'), '/r/meta')
    await click(button(root, 'Show parameters and headers'))
    await type(byPlaceholder(root, '{"prefix": "raw/"}'), '["raw/"]')
    await click(button(root, 'Run test'))
    expect(dryRun).not.toHaveBeenCalled()
    expect(content(root)).toContain('Parameters must be a JSON object.')
    await type(byPlaceholder(root, '{"prefix": "raw/"}'), '{"prefix": 3}')
    await type(byPlaceholder(root, '{"content-type": "text/csv"}'), '{not json')
    await click(button(root, 'Run test'))
    expect(content(root)).toContain('Headers is not valid JSON.')
    expect(nodes(root).some((node) => content(node) === 'Allowed')).toBe(false)
    app.unmount()
  })
})

describe('a session in the policy test console', () => {
  it('sends the chosen session, so an assistant session and a portal session get their own verdicts', async () => {
    dryRun.mockImplementation(async (request: Policies.DryRunRequest) => request.session?.kind === 'assistant'
      ? { denied: true, policy_name: 'no-assistant-writes', matched_scope: 'realm', trace: [] }
      : { denied: false, trace: [] })
    const { root, app } = await mountApp(PolicyDryRun, { props: { scope: 'realm', draft: [], dirty: false } })
    await type(byPlaceholder(root, '/{realm}/g/{group}/objects/bucket/key'), '/r/meta')
    await click(button(root, 'Run test'))
    expect(dryRun.mock.calls[0][0].session).toBeUndefined()
    expect(content(root)).toContain('No policy denied this request.')

    await type(byLabel(root, 'Session kind'), 'assistant')
    await type(byPlaceholder(root, 'sid'), ' s-1 ')
    await type(byPlaceholder(root, 'Laptop'), 'Chat')
    await click(button(root, 'Run test'))
    expect(dryRun.mock.calls[1][0].session).toEqual({ sid: 's-1', kind: 'assistant', label: 'Chat' })
    expect(content(root)).toContain('Denied')
    expect(content(root)).toContain('by no-assistant-writes')

    await type(byLabel(root, 'Session kind'), 'portal')
    await click(button(root, 'Run test'))
    expect(dryRun.mock.calls[2][0].session).toEqual({ sid: 's-1', kind: 'portal', label: 'Chat' })
    expect(content(root)).toContain('No policy denied this request.')
    app.unmount()
  })
})
