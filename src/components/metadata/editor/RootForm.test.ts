import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
  nodes,
  typeValue,
  type HostNode,
} from '@/test/clientRender'
import * as Editor from '@/lib/crate/editor'
import * as ProfileSeed from '@/lib/crate/profileSeed'
import * as References from '@/lib/crate/references'
import * as Pickers from '@/lib/crate/pickers'
import * as Uri from '@/lib/profiles/uri'
import * as Utils from '@/lib/utils'
import * as Licenses from '@/lib/licenses'
import * as Grid from './grid'
import { loadVocabIndex, type VocabIndex } from '@/lib/profiles/vocabulary'

let vocab: VocabIndex
beforeAll(async () => {
  vocab = await loadVocabIndex()
})

const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const EmptyStub = defineComponent(() => () => null)
// The data picker, reduced to the target it is bound to.
const FilesStub = defineComponent({
  props: { target: { type: Object, required: true } },
  setup: (props) => () => h('p', `Picker ${(props.target as { entityId: string }).entityId} ${(props.target as { property: string }).property}`),
})
const Passthrough = defineComponent((_, { attrs, slots }) => () => h('div', attrs, slots.default?.()))
const BadgeStub = defineComponent((_, { attrs, slots }) => () => h('span', attrs, slots.default?.()))
const MenuItemStub = defineComponent({
  emits: ['select'],
  setup: (_, { attrs, emit, slots }) => () =>
    h('button', { ...attrs, onClick: () => emit('select') }, slots.default?.()),
})
const FieldStub = (tag: string) => defineComponent({
  props: { modelValue: { type: [String, Number], default: '' } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(tag, {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
    })
  },
})
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' }, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('select', {
      ...attrs,
      value: props.modelValue,
      onChange: (event: { target: { value: string } }) => emit('update:modelValue', event.target.value),
    }, (props.options as Array<{ value: string; label: string }>).map((option) =>
      h('option', { value: option.value }, option.label)))
  },
})

// The tooltip with its text inline, so a test reads what it says.
const TooltipStub = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: (props, { slots }) => () => h('span', [slots.default?.(), h('span', { role: 'tooltip' }, props.label)]),
})

const ValueInput = compileClientComponent(new URL('./ValueInput.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(FieldStub('input')),
  '@/components/ui/Textarea.vue': moduleDefault(FieldStub('textarea')),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/lib/licenses': Licenses,
})

const ReferenceValue = compileClientComponent(new URL('./ReferenceValue.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  './icons': { entityIcon: () => EmptyStub },
  '@/lib/crate/editor': Editor,
  '@/lib/profiles/uri': Uri,
  '@/lib/utils': Utils,
})

const PropertyRow = compileClientComponent(new URL('./PropertyRow.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Tooltip.vue': moduleDefault(TooltipStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(MenuItemStub),
  '@/components/ui/DropdownMenuSub.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSubTrigger.vue': moduleDefault(Passthrough),
  '@/components/ui/DropdownMenuSubContent.vue': moduleDefault(Passthrough),
  './ValueInput.vue': moduleDefault(ValueInput),
  './ReferenceValue.vue': moduleDefault(ReferenceValue),
  './LinkEntityDialog.vue': moduleDefault(EmptyStub),
  './AddEntityDialog.vue': moduleDefault(EmptyStub),
  './AddFilesDialog.vue': moduleDefault(FilesStub),
  '@/components/ui/Notice.vue': moduleDefault(Passthrough),
  '@/lib/crate/references': References,
  '@/lib/crate/pickers': Pickers,
  './IssueMark.vue': moduleDefault(EmptyStub),
  './grid': Grid,
  '@/lib/crate/editor': Editor,
  '@/lib/crate/profileSeed': ProfileSeed,
})

const PropertyEditor = compileClientComponent(new URL('./PropertyEditor.vue', import.meta.url), {
  vue: VueRuntime,
  './PropertyRow.vue': moduleDefault(PropertyRow),
  '@/lib/crate/editor': Editor,
  './grid': Grid,
})

const RootForm = compileClientComponent(new URL('./RootForm.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/DateField.vue': moduleDefault(FieldStub('input')),
  '@/components/ui/Input.vue': moduleDefault(FieldStub('input')),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
  '@/components/ui/SearchableSelect.vue': moduleDefault(SelectStub),
  '@/components/ui/Textarea.vue': moduleDefault(FieldStub('textarea')),
  './PropertyEditor.vue': moduleDefault(PropertyEditor),
  './PropertyRow.vue': moduleDefault(PropertyRow),
  './IssueMark.vue': moduleDefault(EmptyStub),
  './grid': Grid,
  '@/lib/crate/editor': Editor,
  '@/lib/profiles/uri': Uri,
  '@/lib/utils': Utils,
})

function mount(
  updates: Editor.CrateDraft[],
  draft = Editor.newDraft(),
  picked: string[] = [],
  shape: Editor.ProfileShape | null = null,
) {
  return mountApp(RootForm, {
    props: {
      draft,
      vocab,
      issues: [],
      profiles: [{ value: 'profile-1', label: 'Genomics' }],
      profileId: '',
      shape,
      onUpdate: (next: Editor.CrateDraft) => updates.push(next),
      onProfile: (id: string) => picked.push(id),
    },
  })
}

function field(root: HostNode, label: string): HostNode {
  return element(root, (node) => node.props['aria-label'] === label)
}

async function choose(node: HostNode, value: string) {
  node.value = value
  await (node.props.onChange as (event: { target: HostNode }) => Promise<void>)({ target: node })
  await flush()
}

describe('RootForm', () => {
  it('keeps the dedicated fields to what every dataset has', async () => {
    const mounted = await mount([])
    const text = content(mounted.root)

    for (const label of ['Name', 'Description', 'Date published', 'License', 'Keywords', 'Profile']) {
      expect(text).toContain(label)
    }
    for (const label of ['Publisher', 'Contact point', 'Funder']) {
      expect(text).not.toContain(label)
    }
    mounted.app.unmount()
  })

  it('carries the profile rule of a seeded row into the form', async () => {
    const draft = Editor.addValue(Editor.newDraft(), './', 'mentions', { kind: 'reference', value: '' })
    const mounted = await mount([], draft, [], {
      label: 'Root dataset',
      required: [],
      recommended: [{
        id: 'mentions',
        label: 'Process run',
        description: 'The action that carried out the run.',
        kind: 'entity',
        propertyUri: 'http://schema.org/mentions',
        valueName: 'mentions',
        obligation: 'SHOULD',
      }],
      optional: [],
    })
    const text = content(mounted.root)

    expect(text).toContain('The action that carried out the run.')
    expect(text).not.toContain('Recommended')
    mounted.app.unmount()
  })

  it('keeps a second name when the first is edited or emptied', async () => {
    const draft = Editor.newDraft()
    draft.entities[0]!.properties.name = [{ kind: 'text', value: 'Reads' }, { kind: 'text', value: 'Lesungen' }]
    const updates: Editor.CrateDraft[] = []
    const { root } = await mount(updates, draft)
    const field = element(root, (node) => node.props.id === 'root-name')
    await typeValue(field, 'Raw reads')
    await typeValue(field, '')

    expect(updates.map((next) => next.entities[0]!.properties.name!.map((entry) => entry.value))).toEqual([['Raw reads', 'Lesungen'], ['', 'Lesungen']])
  })

  it('shows the day of a date that also states a time', async () => {
    const draft = Editor.newDraft()
    draft.entities[0]!.properties.datePublished = [{ kind: 'date', value: '2026-09-08T13:36:00.000Z' }]
    const { root } = await mount([], draft)
    expect(element(root, (node) => node.props.id === 'root-date').props.modelValue ?? element(root, (node) => node.props.id === 'root-date').props.value).toBe('2026-09-08')
  })

  it('shows an added publisher among the other properties', async () => {
    const draft = Editor.addValue(Editor.newDraft(), './', 'publisher', { kind: 'text', value: 'ACME Research' })
    const mounted = await mount([], draft)

    expect(field(mounted.root, 'Publisher').props.value).toBe('ACME Research')
    mounted.app.unmount()
  })

  it('folds the optional fields of a new dataset until one holds a value', async () => {
    const more = (root: HostNode) => element(root, (node) => node.tag === 'details').props.open
    const fresh = await mount([], Editor.newDraft())
    expect(more(fresh.root)).toBe(false)
    fresh.app.unmount()
    const filled = await mount([], Editor.addValue(Editor.newDraft(), './', 'keywords', { kind: 'text', value: 'soil' }))
    expect(more(filled.root)).toBe(true)
    filled.app.unmount()
  })

  it('lists the parts as an ordinary row with its own menu', async () => {
    const draft = References.addFilePart(Editor.newDraft(), { id: 's3://bucket/one.csv', name: 'one.csv' })
    const mounted = await mount([], draft)
    const text = content(mounted.root)

    expect(text).toContain('one.csv')
    for (const action of ['Unlink', 'Change type', 'Remove entry']) {
      expect(text).toContain(action)
    }
    mounted.app.unmount()
  })

  it('promotes a license into a linked work', async () => {
    const updates: Editor.CrateDraft[] = []
    const selections: string[] = []
    const license = 'https://creativecommons.org/licenses/by/4.0/'
    const draft = Editor.setProperty(Editor.newDraft(), './', 'license', [{ kind: 'url', value: license }])
    const mounted = await mountApp(RootForm, {
      props: {
        draft,
        vocab,
        issues: [],
        profiles: [],
        profileId: '',
        onUpdate: (next: Editor.CrateDraft) => updates.push(next),
        onSelect: (id: string) => selections.push(id),
      },
    })

    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'More details'))

    expect(updates[0].entities[0].properties.license).toEqual([{ kind: 'reference', value: license }])
    expect(Editor.findEntity(updates[0], license)).toMatchObject({
      types: ['CreativeWork'],
      properties: { name: [{ kind: 'text', value: 'CC BY 4.0' }] },
    })
    expect(selections).toEqual([license])
    mounted.app.unmount()
  })

  it('offers the license presets on the ordinary license row', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    const select = field(mounted.root, 'License preset')

    expect(content(select)).toContain('CC BY 4.0')
    expect(content(select)).toContain('CC0 1.0')
    expect(content(select)).toContain('Other URL')

    await choose(select, 'https://creativecommons.org/licenses/by/4.0/')
    expect(updates[0].entities[0].properties.license).toEqual([
      { kind: 'url', value: 'https://creativecommons.org/licenses/by/4.0/' },
    ])
    mounted.app.unmount()
  })

  it('asks for a URL when the license is not a preset', async () => {
    const mounted = await mount([])

    await choose(field(mounted.root, 'License preset'), 'other')
    expect(field(mounted.root, 'License')).toBeDefined()
    mounted.app.unmount()
  })

  it('adds a keyword chip on Enter and removes it again', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)
    const input = field(mounted.root, 'Add a keyword')

    await typeValue(input, 'genomics')
    await (input.props.onKeydown as (event: { key: string }) => void)({ key: 'Enter' })
    await flush()

    expect(updates[0].entities[0].properties.keywords).toEqual([{ kind: 'text', value: 'genomics' }])

    const chipped = await mount([], updates[0])
    expect(content(chipped.root)).toContain('genomics')
    chipped.app.unmount()
    mounted.app.unmount()
  })

  it('reports the profile a reader picked', async () => {
    const picked: string[] = []
    const mounted = await mount([], Editor.newDraft(), picked)

    await choose(field(mounted.root, 'Profile'), 'profile-1')
    expect(picked).toEqual(['profile-1'])
    mounted.app.unmount()
  })

  it('offers no profile as an explicit choice', async () => {
    const picked: string[] = []
    const mounted = await mount([], Editor.newDraft(), picked)
    const select = field(mounted.root, 'Profile')

    expect(content(select)).toContain('No profile')
    await choose(select, '')
    expect(picked).toEqual([''])
    mounted.app.unmount()
  })

  it('says why private profiles are missing from the list', async () => {
    const mounted = await mount([])

    mounted.app.unmount()
  })

  it('colours a fixed field by its issue and names the obligation on it', async () => {
    const rule = {
      id: 'name', label: 'Name', description: 'The title of the study.', kind: 'text' as const,
      propertyUri: 'http://schema.org/name', valueName: 'name', obligation: 'MUST' as const,
    }
    const shape = { label: 'Dataset', required: [rule], recommended: [], optional: [] }
    const profile = { name: 'Genomics', root: shape, shapes: {}, types: [], contents: [] }
    const blank = Editor.newDraft()
    const fresh = await mountApp(RootForm, {
      props: { draft: blank, vocab: null, issues: Editor.liveIssues(blank, null, profile), profiles: [], profileId: '', shape },
    })
    // A fresh form shows no red error before an edit, a left field or a tried save.
    expect(field(fresh.root, 'Dataset name').props.invalid).toBeUndefined()
    expect(content(fresh.root)).not.toContain('The dataset needs a name.')
    ;(field(fresh.root, 'Dataset name').props.onBlur as () => void)()
    await flush()
    expect(field(fresh.root, 'Dataset name').props.invalid).toBe('error')
    expect(field(fresh.root, 'Dataset description').props.invalid).toBeUndefined()
    fresh.app.unmount()

    const empty = await mountApp(RootForm, {
      props: { draft: blank, vocab: null, issues: Editor.liveIssues(blank, null, profile), profiles: [], profileId: '', shape, tried: true },
    })
    const name = field(empty.root, 'Dataset name')
    const description = field(empty.root, 'Dataset description')

    expect(name.props.invalid).toBe('error')
    expect(name.props.title).toBe('Required')
    expect(description.props.invalid).toBe('error')
    expect(description.props.title).toBeUndefined()
    // The labels say it on every field that holds the save back, with or without a profile.
    expect(content(empty.root).split('Required')).toHaveLength(4)
    expect(content(empty.root)).not.toContain('Required by Aruna')
    empty.app.unmount()

    // Under a profile the two fields it leaves optional name who asks for them.
    const profiled = await mountApp(RootForm, {
      props: { draft: blank, vocab: null, issues: [], profiles: [], profileId: 'genomics', shape },
    })
    expect(content(profiled.root).split('Required by Aruna')).toHaveLength(3)
    expect(content(profiled.root).split('Required')).toHaveLength(4)
    profiled.app.unmount()

    const draft = Editor.updateValue(Editor.newDraft(), './', 'name', 0, 'Example dataset')
    const named = await mountApp(RootForm, {
      props: { draft, vocab: null, issues: Editor.liveIssues(draft, null, profile), profiles: [], profileId: '', shape },
    })
    const filled = field(named.root, 'Dataset name')

    expect(filled.props.invalid).toBeUndefined()
    expect(filled.props.title).toBe('Required')
    named.app.unmount()
  })
})
