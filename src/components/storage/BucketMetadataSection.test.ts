import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import * as Databases from '@/lib/databases'
import * as Licenses from '@/lib/licenses'
import { button, click, compileClientComponent, content, element, flush, mountApp, moduleDefault } from '@/test/clientRender'

const DATASET = '01M63099Q2000108CB51QQDB2P'
const doi = { name: 'DOI', value: '10.5281/zenodo.14916843', url: 'https://doi.org/10.5281/zenodo.14916843' }
const ena = { name: 'ENA', value: 'PRJEB1234', url: 'https://www.ebi.ac.uk/ena/browser/view/PRJEB1234' }
const described = { title: 'Bakta database', description: 'Annotation database', version: '6.0', license: 'CC-BY-4.0', identifiers: [doi, ena] }
const linkedAnswer = { metadata: { database: false, dataset: DATASET }, description: described, description_unavailable: null }
const aruna = vi.hoisted(() => ({
  getBucketMetadata: vi.fn(),
  putBucketMetadata: vi.fn(),
  sessionEpoch: { value: 1 },
}))

const epoch = ref(1)

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const RULES = { rules: [{ name: 'BioSample', pattern: 'SAMN\\d+', url: 'https://example.org/{0}' }] }
const EditorStub = defineComponent({
  emits: ['save'],
  setup: (_, { emit }) => () => h('button', { onClick: () => emit('save', RULES) }, 'Use these rules'),
})
// The form hands back what the node answered for the new or linked dataset.
const FormStub = defineComponent({
  props: { mode: String },
  emits: ['linked', 'refused'],
  setup: (props, { emit }) => () => [
    h('button', { 'data-mode': props.mode, onClick: () => emit('linked', linkedAnswer) }, 'Finish the form'),
    h('button', { onClick: () => emit('refused', new ApiError(409, 'the metadata changed')) }, 'Refuse the form'),
  ],
})
const SwitchStub = defineComponent({
  inheritAttrs: false,
  props: { checked: Boolean, disabled: Boolean },
  emits: ['update:checked'],
  setup: (props, { emit }) => () => h('input', { type: 'checkbox', checked: props.checked, disabled: props.disabled, onClick: () => emit('update:checked', !props.checked) }),
})

const component = compileClientComponent(new URL('./BucketMetadataSection.vue', import.meta.url), {
  '@/components/storage/SettingRow.vue': moduleDefault(defineComponent({ props: { label: String }, setup: (props, { slots }) => () => h('div', [props.label, slots.hint?.(), slots.default?.(), slots.action?.()]) })),
  vue: VueRuntime,
  '@/components/ui/EmptyState.vue': moduleDefault({ props: ['title'], render() { return [this.title, this.$slots.default?.(), this.$slots.actions?.()] } }),
  'vue-router': { RouterLink: defineComponent({ props: { to: Object }, setup: (props, { slots }) => () => h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()) }) },
  '@/components/settings/IdentifierLinksEditor.vue': moduleDefault(EditorStub),
  '@/components/storage/BucketDatasetForm.vue': moduleDefault(FormStub),
  '@/components/storage/BucketReleases.vue': moduleDefault(Slotted('div')),
  '@/components/ui/ExternalLink.vue': moduleDefault(defineComponent({
    inheritAttrs: false,
    props: { href: String, label: String },
    setup: (props) => () => h('a', { href: props.href, target: '_blank' }, props.label),
  })),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('span')),
  '@/components/ui/SectionHeading.vue': moduleDefault(defineComponent({
    props: { title: String },
    setup: (props, { slots }) => () => h('div', [h('h2', props.title), slots.actions?.()]),
  })),
  '@/components/ui/Switch.vue': moduleDefault(SwitchStub),
  '@/lib/licenses': Licenses,
  '@lucide/vue': { FileJson2: Slotted('i'), FilePlus2: Slotted('i'), FileText: Slotted('i'), Link2: Slotted('i'), Pencil: Slotted('i') },
  '@/composables/useAruna': { useAruna: () => ({ ...aruna, sessionEpoch: epoch }) },
  '@/composables/useDatabases': { useDatabases: () => ({ reload: vi.fn() }) },
  '@/lib/api': { ApiError, apiErrorMessage: (cause: unknown) => (cause as Error).message },
  '@/lib/databases': Databases,
})

const anchors = (root: Parameters<typeof content>[0]) =>
  (function walk(node: { tag?: string; props: Record<string, unknown>; children: unknown[] }): { href: unknown; text: string; to: unknown }[] {
    const own = node.tag === 'a' ? [{ href: node.props.href, text: content(node as never), to: node.props['data-to'] }] : []
    return [...own, ...(node.children as typeof node[]).flatMap(walk)]
  })(root as never)

describe('bucket description from its dataset', () => {
  it('shows the dataset: title, description, version, license with its SPDX id and identifiers as links', async () => {
    aruna.getBucketMetadata.mockResolvedValue(linkedAnswer)
    const { root } = await mountApp(component, { props: { bucket: 'bakta-database', nodeId: null, canAdmin: false } })
    await flush()
    const text = content(root)

    expect(text).toContain('Bakta database')
    expect(text).toContain('Annotation database')
    expect(text).toContain('6.0')
    expect(anchors(root)).toContainEqual(expect.objectContaining({ href: 'https://creativecommons.org/licenses/by/4.0/', text: 'CC BY 4.0' }))
    expect(text).toContain('CC-BY-4.0')
    expect(anchors(root)).toContainEqual(expect.objectContaining({ href: doi.url, text: doi.value }))
    expect(anchors(root)).toContainEqual(expect.objectContaining({ href: ena.url, text: ena.value }))
    const open = anchors(root).find((anchor) => anchor.text.includes('Open the dataset'))
    expect(JSON.parse(String(open?.to))).toEqual({ name: 'dataset', params: { id: DATASET } })
    expect(text).not.toContain('Edit the dataset')
  })

  it('edits through the dataset editor and says when the dataset cannot be read', async () => {
    aruna.getBucketMetadata.mockResolvedValue({ metadata: { database: true, dataset: DATASET }, description: null, description_unavailable: 'the dataset could not be read now' })
    const { root } = await mountApp(component, { props: { bucket: 'bakta-database', nodeId: null, canAdmin: true } })
    await flush()

    expect(content(root)).toContain('Linked dataset unavailable')
    const edit = anchors(root).find((anchor) => anchor.text.includes('Edit the dataset'))
    expect(JSON.parse(String(edit?.to))).toEqual({ name: 'dataset-edit', params: { id: DATASET } })
  })

  it('offers to describe or link a dataset, and offers "Show as database" only with one', async () => {
    aruna.getBucketMetadata.mockResolvedValue({ metadata: null, description: null })
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: null, canAdmin: true } })
    await flush()
    const toggle = () => element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox')

    expect(content(root)).toContain('Linked dataset None')
    expect(() => toggle()).toThrow()
    expect(content(root)).toContain('Link dataset')
    await click(button(root, 'New dataset'))
    expect(element(root, (node) => node.props['data-mode'] === 'describe')).toBeTruthy()

    await click(button(root, 'Finish the form'))
    await flush()
    expect(content(root)).toContain('Annotation database')
    expect(toggle()).toBeTruthy()
  })

  it('saves the database flag and the rules with one Save and sends no description fields', async () => {
    aruna.getBucketMetadata.mockResolvedValue(linkedAnswer)
    aruna.putBucketMetadata.mockReset().mockImplementation(async (_bucket: string, metadata: unknown) => ({ metadata, description: described }))
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: null, canAdmin: true } })
    await flush()

    await click(element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox'))
    await click(button(root, 'Add rule'))
    await click(button(root, 'Use these rules'))
    await flush()
    expect(aruna.putBucketMetadata).not.toHaveBeenCalled()

    await click(button(root, 'Save'))
    await flush()
    expect(aruna.putBucketMetadata).toHaveBeenCalledOnce()
    expect(aruna.putBucketMetadata.mock.calls[0][1]).toEqual({ database: true, dataset: DATASET, parser: RULES })
    expect(content(root)).toContain('Saved.')
  })

  it('keeps link rules and a database mark that wait for Save when a dataset is linked', async () => {
    aruna.getBucketMetadata.mockResolvedValue({ metadata: { database: true }, description: null })
    aruna.putBucketMetadata.mockReset().mockImplementation(async (_bucket: string, metadata: unknown) => ({ metadata, description: described }))
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: null, canAdmin: true } })
    await flush()
    const toggle = () => element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox')
    await click(button(root, 'Add rule'))
    await click(button(root, 'Use these rules'))
    linkedAnswer.metadata.database = true
    try {
      await click(toggle())
      await click(button(root, 'Link dataset'))
      await click(button(root, 'Finish the form'))
      await flush()
    } finally {
      linkedAnswer.metadata.database = false
    }

    expect(content(root)).toContain('Annotation database')
    expect(content(root)).toContain('1 rule')
    expect(toggle().props.checked).toBe(false)
    await click(button(root, 'Save'))
    expect(aruna.putBucketMetadata.mock.calls[0][1]).toEqual({ database: false, dataset: DATASET, parser: RULES })
  })

  it('keeps the settings somebody else saved since, and the switch and rules that wait here', async () => {
    const theirs = { database: false, parser: { rules: [] }, dataset: '01M63099Q2000108CB51QQDB2Q' }
    aruna.getBucketMetadata.mockReset().mockResolvedValueOnce(linkedAnswer).mockResolvedValue({ metadata: theirs, description: { ...described, title: 'Their dataset' } })
    aruna.putBucketMetadata.mockReset()
      .mockRejectedValueOnce(new ApiError(409, 'the metadata changed'))
      .mockImplementation(async (_bucket: string, metadata: unknown) => ({ metadata, description: described }))
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: 'n2', canAdmin: true } })
    await flush()
    const toggle = () => element(root, (node) => node.tag === 'input' && node.props.type === 'checkbox')
    await click(toggle())
    await click(button(root, 'Add rule'))
    await click(button(root, 'Use these rules'))
    await click(button(root, 'Save'))
    await flush()

    expect(aruna.putBucketMetadata.mock.calls[0].slice(2)).toEqual(['n2', linkedAnswer.metadata])
    expect(content(root)).toContain('Somebody else changed the settings, so nothing was saved.')
    expect(content(root)).toContain('Their dataset')
    expect(content(root)).toContain('1 rule')
    expect(toggle().props.checked).toBe(true)

    await click(button(root, 'Save'))
    await flush()
    expect(aruna.putBucketMetadata.mock.calls[1].slice(1)).toEqual([{ database: true, dataset: theirs.dataset, parser: RULES }, 'n2', theirs])
    expect(content(root)).toContain('Saved.')
  })

  it('expects no settings for a bucket without any and keeps the words of another refusal', async () => {
    aruna.getBucketMetadata.mockReset().mockResolvedValue({ metadata: null, description: null })
    aruna.putBucketMetadata.mockReset().mockRejectedValue(new ApiError(409, 'the publisher refused the change'))
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: null, canAdmin: true } })
    await flush()
    await click(button(root, 'Add rule'))
    await click(button(root, 'Use these rules'))
    await click(button(root, 'Save'))
    await flush()

    expect(aruna.putBucketMetadata.mock.calls[0][3]).toEqual({ database: false })
    expect(content(root)).toContain('the publisher refused the change')
    expect(content(root)).not.toContain('Somebody else')
    expect(content(root)).toContain('1 rule')
  })

  it('reads the settings again when a link is refused because they changed', async () => {
    aruna.getBucketMetadata.mockReset().mockResolvedValueOnce({ metadata: null, description: null }).mockResolvedValue({ metadata: { database: false, parser: RULES }, description: null })
    const { root } = await mountApp(component, { props: { bucket: 'reads', nodeId: null, canAdmin: true } })
    await flush()
    await click(button(root, 'Link dataset'))
    await click(button(root, 'Refuse the form'))
    await flush()

    expect(content(root)).toContain('Somebody else changed the settings, so nothing was saved.')
    expect(content(root)).toContain('1 rule')

    await click(button(root, 'Finish the form'))
    await flush()
    expect(content(root)).toContain('Bakta database')
    expect(content(root)).not.toContain('Somebody else')
  })

  it('shows nothing of the previous account and drops its answers after a session change', async () => {
    // Other tests' sections still watch the shared epoch, so only this bucket's reads are queued.
    const answers: Promise<unknown>[] = [Promise.resolve(linkedAnswer)]
    aruna.getBucketMetadata.mockReset().mockImplementation((bucket: string) =>
      bucket === 'session-reads' ? answers.shift() : new Promise(() => {}))
    let earlier: (value: unknown) => void = () => {}
    let later: (value: unknown) => void = () => {}
    answers.push(new Promise((resolve) => { earlier = resolve }), new Promise((resolve) => { later = resolve }))
    const { root } = await mountApp(component, { props: { bucket: 'session-reads', nodeId: null, canAdmin: true } })
    await flush()
    expect(content(root)).toContain('Annotation database')

    epoch.value += 1
    await flush()
    expect(content(root)).not.toContain('Annotation database')
    expect(element(root, (node) => String(node.props.label).startsWith('Loading description'))).toBeTruthy()

    epoch.value += 1
    await flush()
    later({ metadata: null, description: null })
    await flush()
    earlier(linkedAnswer)
    await flush()
    expect(content(root)).toContain('Linked dataset None')
    expect(content(root)).not.toContain('Annotation database')
  })
})
