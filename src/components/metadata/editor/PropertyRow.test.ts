import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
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
import type { ProfilePropertyRule } from '@/lib/profiles/types'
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
const IssueMarkStub = defineComponent({
  props: { issues: { type: Array, default: () => [] } },
  setup: (props) => () => h('i', `issues:${(props.issues as unknown[]).length}`),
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
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Tooltip.vue': moduleDefault(TooltipStub),
  '@/components/ui/Select.vue': moduleDefault(SelectStub),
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
  './IssueMark.vue': moduleDefault(IssueMarkStub),
  './grid': Grid,
  '@/lib/crate/editor': Editor,
  '@/lib/crate/profileSeed': ProfileSeed,
})

function seeded() {
  return Editor.updateValue(Editor.newDraft(), './', 'name', 0, 'Example dataset')
}

function mount(
  property: string,
  updates: Editor.CrateDraft[],
  draft = seeded(),
  extra: Record<string, unknown> = {},
) {
  return mountApp(PropertyRow, {
    props: {
      draft,
      entity: draft.entities[0],
      property,
      vocab,
      ...extra,
      onUpdate: (next: Editor.CrateDraft) => updates.push(next),
    },
  })
}

function licenseRule(overrides: Partial<ProfilePropertyRule>): ProfilePropertyRule {
  return {
    id: 'license', label: 'License', description: '', kind: 'url',
    propertyUri: 'http://schema.org/license', valueName: 'license', obligation: 'MUST', ...overrides,
  }
}

// The issues the editor raises for one property under a profile with one rule.
function issuesUnder(
  draft: Editor.CrateDraft,
  rule: Editor.ProfileShape['required'][number],
  level: 'required' | 'recommended',
): Editor.LiveIssue[] {
  const root = { label: 'Dataset', required: [], recommended: [], optional: [], [level]: [rule] }
  return Editor.liveIssues(draft, null, { name: 'Genomics', root, shapes: {}, types: [], contents: [] })
    .filter((issue) => issue.property === rule.valueName)
}

function labels(root: HostNode): string[] {
  return nodes(root)
    .filter((node) => node.tag === 'button')
    .map((node) => content(node).trim())
}

describe('PropertyRow', () => {
  it('renders one-of entries as dropdowns and updates only the selected entry', async () => {
    const updates: Editor.CrateDraft[] = []
    let draft = Editor.addValue(seeded(), './', 'measurementTechnique', { kind: 'text', value: 'LC-MS' })
    draft = Editor.addValue(draft, './', 'measurementTechnique', { kind: 'text', value: '' })
    const mounted = await mount('measurementTechnique', updates, draft, {
      rule: {
        id: 'technique', label: 'Technique', description: '', kind: 'enum',
        propertyUri: 'http://schema.org/measurementTechnique', valueName: 'measurementTechnique',
        obligation: 'MUST', enumOptions: ['LC-MS', 'MALDI-TOF'], multipleValues: true,
      },
    })
    const selects = nodes(mounted.root).filter((node) => node.tag === 'select')
    expect(selects).toHaveLength(2)
    expect(nodes(mounted.root).filter((node) => node.tag === 'input')).toHaveLength(0)
    expect(content(selects[1])).toBe('LC-MSMALDI-TOF')
    expect(selects[0].props.value).toBe('LC-MS')
    selects[1].value = 'MALDI-TOF'
    await (selects[1].props.onChange as (event: { target: HostNode }) => Promise<void>)({ target: selects[1] })
    expect(updates[0].entities[0].properties.measurementTechnique).toEqual([
      { kind: 'text', value: 'LC-MS' }, { kind: 'text', value: 'MALDI-TOF' },
    ])
    mounted.app.unmount()
  })

  it('keeps an existing value outside the one-of options visible without changing it', async () => {
    const updates: Editor.CrateDraft[] = []
    const draft = Editor.addValue(seeded(), './', 'measurementTechnique', { kind: 'text', value: 'Existing technique' })
    const mounted = await mount('measurementTechnique', updates, draft, {
      rule: {
        id: 'technique', label: 'Technique', description: '', kind: 'enum',
        propertyUri: 'http://schema.org/measurementTechnique', valueName: 'measurementTechnique',
        obligation: 'MUST', enumOptions: ['LC-MS', 'MALDI-TOF'],
      },
    })
    const select = element(mounted.root, (node) => node.tag === 'select')
    expect(select.props.placeholder).toBe('Existing technique')
    expect(content(select)).not.toContain('Existing technique')
    expect(updates).toEqual([])
    mounted.app.unmount()
  })

  it('says what the profile asks of a seeded row', async () => {
    const draft = Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: '' })
    const mounted = await mount('citation', [], draft, {
      rule: {
        id: 'citation',
        label: 'Citation',
        description: 'The paper this dataset belongs to.',
        kind: 'text',
        propertyUri: 'http://schema.org/citation',
        valueName: 'citation',
        obligation: 'SHOULD',
      },
    })
    const text = content(mounted.root)

    expect(content(element(mounted.root, (node) => node.props.role === 'tooltip'))).toBe('The paper this dataset belongs to.')
    expect(text).not.toContain('Recommended')
    expect(element(mounted.root, (node) => node.tag === 'input').props.title).toBe('Recommended')
    mounted.app.unmount()
  })

  it('marks a row the profile requires', async () => {
    const draft = Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: '' })
    const mounted = await mount('citation', [], draft, {
      rule: {
        id: 'citation',
        label: 'Citation',
        description: '',
        kind: 'text',
        propertyUri: 'http://schema.org/citation',
        valueName: 'citation',
        obligation: 'MUST',
      },
    })

    expect(content(mounted.root)).toContain('Required')
    expect(element(mounted.root, (node) => node.tag === 'input').props.title).toBe('Required')
    mounted.app.unmount()
  })

  it('colours every empty field of a required row red and clears it once filled', async () => {
    const rule = {
      id: 'citation', label: 'Citation', description: '', kind: 'text' as const,
      propertyUri: 'http://schema.org/citation', valueName: 'citation', obligation: 'MUST' as const,
    }
    const blank = Editor.addValue(
      Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: '' }),
      './', 'citation', { kind: 'text', value: '' },
    )
    const empty = await mount('citation', [], blank, { rule, issues: issuesUnder(blank, rule, 'required') })
    const inputs = nodes(empty.root).filter((node) => node.tag === 'input')

    expect(inputs).toHaveLength(2)
    expect(inputs.map((input) => input.props.invalid)).toEqual(['error', 'error'])
    expect(inputs.map((input) => input.props.title)).toEqual(['Required', 'Required'])
    expect(nodes(empty.root).filter((node) => node.props.title === 'Required')).toHaveLength(2)
    expect(content(empty.root)).toContain('issues:1')
    empty.app.unmount()

    const filled = Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: 'doi:10.1000/one' })
    const held = await mount('citation', [], filled, { rule, issues: issuesUnder(filled, rule, 'required') })
    const input = element(held.root, (node) => node.tag === 'input')

    expect(input.props.invalid).toBeUndefined()
    expect(input.props.title).toBe('Required')
    expect(content(held.root)).toContain('issues:0')
    held.app.unmount()
  })

  it('colours an empty recommended one-of select amber', async () => {
    const rule = {
      id: 'technique', label: 'Technique', description: '', kind: 'enum' as const,
      propertyUri: 'http://schema.org/measurementTechnique', valueName: 'measurementTechnique',
      obligation: 'SHOULD' as const, enumOptions: ['LC-MS'],
    }
    const draft = Editor.addValue(seeded(), './', 'measurementTechnique', { kind: 'text', value: '' })
    const mounted = await mount('measurementTechnique', [], draft, { rule, issues: issuesUnder(draft, rule, 'recommended') })

    expect(element(mounted.root, (node) => node.tag === 'select').props.invalid).toBe('warning')
    expect(content(mounted.root)).not.toContain('Recommended')
    mounted.app.unmount()
  })

  it('adds no title or tint to an optional row', async () => {
    const draft = Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: '' })
    const mounted = await mount('citation', [], draft, {
      rule: {
        id: 'citation', label: 'Citation', description: '', kind: 'text',
        propertyUri: 'http://schema.org/citation', valueName: 'citation', obligation: 'MAY',
      },
    })
    const input = element(mounted.root, (node) => node.tag === 'input')

    expect(nodes(mounted.root).some((node) => node.props.title === 'Required')).toBe(false)
    expect(content(mounted.root)).not.toContain('Required')
    expect(input.props.invalid).toBeUndefined()
    expect(input.props.title).toBeUndefined()
    mounted.app.unmount()
  })

  it('names the row by the profile label, then the vocabulary, then the key', async () => {
    const technique = {
      id: 'technique', label: 'Technique', description: '', kind: 'text' as const,
      propertyUri: 'http://schema.org/measurementTechnique', valueName: 'measurementTechnique', obligation: 'MUST' as const,
    }
    const draft = Editor.addValue(
      Editor.addValue(seeded(), './', 'measurementTechnique', { kind: 'text', value: '' }),
      './', 'citation', { kind: 'text', value: '' },
    )
    const nameOf = (root: HostNode) =>
      content(element(root, (node) => node.tag === 'span' && String(node.props.class).includes('truncate')))
    const inputLabel = (root: HostNode) => element(root, (node) => node.tag === 'input').props['aria-label']

    const configured = await mount('measurementTechnique', [], draft, { rule: technique })
    expect(nameOf(configured.root)).toBe('Technique')
    expect(inputLabel(configured.root)).toBe('Technique')
    expect(element(configured.root, (node) => node.tag === 'span' && String(node.props.class).includes('truncate')).props.title)
      .toBe('Technique (measurementTechnique)')

    const bare = await mount('measurementTechnique', [], draft)
    expect(nameOf(bare.root)).toBe('measurementTechnique')
    expect(inputLabel(bare.root)).toBe('measurementTechnique')

    const blank = await mount('citation', [], draft, { rule: { ...technique, label: '   ', valueName: 'citation' } })
    expect(nameOf(blank.root)).toBe('Citation')

    const repeated = await mount('citation', [], draft, { rule: { ...technique, label: 'citation', valueName: 'citation' } })
    expect(nameOf(repeated.root)).toBe('Citation')
    expect(inputLabel(repeated.root)).toBe('Citation')
    for (const mounted of [configured, bare, blank, repeated]) mounted.app.unmount()
  })

  it('keeps a long key on the truncating name line and saves under the key', async () => {
    const key = 'x'.repeat(1000)
    const updates: Editor.CrateDraft[] = []
    const draft = Editor.addValue(seeded(), './', key, { kind: 'text', value: '' })
    const mounted = await mount(key, updates, draft)
    const name = element(mounted.root, (node) => node.tag === 'span' && String(node.props.class).includes('truncate'))
    expect(content(name)).toBe(key)
    expect(element(mounted.root, (node) => node.tag === 'input').props['aria-label']).toBe(key)

    await typeValue(element(mounted.root, (node) => node.tag === 'input'), 'value')

    expect(updates[0].entities[0].properties[key]).toEqual([{ kind: 'text', value: 'value' }])
    mounted.app.unmount()
  })

  it('stays plain without a profile rule', async () => {
    const draft = Editor.addValue(seeded(), './', 'citation', { kind: 'text', value: '' })
    const mounted = await mount('citation', [], draft)
    const text = content(mounted.root)

    expect(text).not.toContain('Recommended')
    expect(text).not.toContain('Required')
    mounted.app.unmount()
  })

  it('lays the row out on the shared grid', async () => {
    const mounted = await mount('name', [])

    expect(element(mounted.root, (node) => node.props.class === Grid.ROW_GRID)).toBeDefined()
    expect(element(mounted.root, (node) => node.props.class === Grid.ROW_VALUE)).toBeDefined()
    mounted.app.unmount()
  })

  it('offers Create and Link while a reference is empty', async () => {
    const draft = Editor.addValue(seeded(), './', 'author', { kind: 'reference', value: '' })
    const mounted = await mount('author', [], draft)

    expect(labels(mounted.root)).toEqual(expect.arrayContaining(['Create', 'Link']))
    expect(nodes(mounted.root).map((node) => node.props['aria-label'])).toEqual(expect.arrayContaining(['Create author', 'Link author']))
    mounted.app.unmount()
  })

  it('offers the license presets on an empty reference row', async () => {
    // A profile that wants the license as an entity seeds a reference row.
    const updates: Editor.CrateDraft[] = []
    const draft = Editor.setProperty(seeded(), './', 'license', [{ kind: 'reference', value: '' }])
    const mounted = await mount('license', updates, draft)
    const select = element(mounted.root, (node) => node.props['aria-label'] === 'License preset')

    select.value = 'https://creativecommons.org/licenses/by/4.0/'
    await (select.props.onChange as (event: { target: HostNode }) => Promise<void>)({ target: select })

    expect(updates[0].entities[0].properties.license).toEqual([
      { kind: 'reference', value: 'https://creativecommons.org/licenses/by/4.0/' },
    ])
    mounted.app.unmount()
  })

  it('offers More details on a license linked by URL only', async () => {
    const updates: Editor.CrateDraft[] = []
    const license = 'https://creativecommons.org/licenses/by/4.0/'
    const draft = Editor.setProperty(seeded(), './', 'license', [{ kind: 'reference', value: license }])
    const mounted = await mount('license', updates, draft, { promoteTo: 'CreativeWork' })

    await click(button(mounted.root, 'More details'))

    expect(Editor.findEntity(updates[0], license)?.types).toEqual(['CreativeWork'])
    mounted.app.unmount()
  })

  it('does not link unsafe absolute reference IRIs', async () => {
    const draft = Editor.addValue(seeded(), './', 'author', { kind: 'reference', value: 'javascript:alert(1)' })
    const mounted = await mount('author', [], draft)

    expect(nodes(mounted.root).some((node) => node.tag === 'a')).toBe(false)
    mounted.app.unmount()
  })

  it('limits the change-type submenu to the kinds the property allows', async () => {
    const narrow = await mount('author', [], Editor.addValue(seeded(), './', 'author', {
      kind: 'reference',
      value: '#someone',
    }))
    // Reference is the only kind, so there is no other type to change to.
    expect(content(narrow.root)).not.toContain('Change type')
    expect(labels(narrow.root)).not.toContain('Text')
    narrow.app.unmount()

    const open = await mount('somethingInvented', [], Editor.addValue(seeded(), './', 'somethingInvented', {
      kind: 'text',
      value: 'anything',
    }))
    // The current kind is left out of the change-type submenu.
    expect(labels(open.root)).toContain('Reference')
    expect(labels(open.root)).not.toContain('Text')
    open.app.unmount()
  })

  it('puts the kind the profile asks for first in the type menus', async () => {
    const draft = Editor.setProperty(seeded(), './', 'license', [{ kind: 'text', value: 'CC-BY-4.0' }])
    const kindsOf = (root: HostNode) => labels(root).filter((label) => label === 'URL' || label === 'Reference')
    const plain = await mount('license', [], draft)
    expect(kindsOf(plain.root)).toEqual(['Reference', 'URL'])
    plain.app.unmount()

    const url = await mount('license', [], draft, { rule: licenseRule({ kind: 'url' }) })
    expect(kindsOf(url.root)).toEqual(['URL', 'Reference'])
    url.app.unmount()

    const reuse = await mount('license', [], draft, {
      rule: licenseRule({ kind: 'entity', entityTypes: ['http://schema.org/CreativeWork'], entitySources: ['existing-external'] }),
    })
    expect(kindsOf(reuse.root)).toEqual(['URL', 'Reference'])
    reuse.app.unmount()
  })

  it('offers the blank field in the kind the profile asks for', async () => {
    const updates: Editor.CrateDraft[] = []
    const rule = { ...licenseRule({ kind: 'url' }), valueName: 'identifier', propertyUri: 'http://schema.org/identifier' }
    const mounted = await mount('identifier', updates, seeded(), { always: true, rule })

    await typeValue(element(mounted.root, (node) => node.props['aria-label'] === 'License'), 'https://doi.org/10.1/x')

    expect(updates[0].entities[0].properties.identifier).toEqual([{ kind: 'url', value: 'https://doi.org/10.1/x' }])
    mounted.app.unmount()
  })

  it('writes what is typed as a link where the profile asks for one outside the dataset', async () => {
    const rule = { ...licenseRule({ kind: 'entity', entitySources: ['existing-external'] }), label: 'Author', valueName: 'author', propertyUri: 'http://schema.org/author' }
    const ror = 'https://ror.org/03yrm5c26'
    const seededRow = Editor.addValue(seeded(), './', 'author', { kind: 'url', value: '' })
    for (const [draft, asked, written] of [[seededRow, rule, { '@id': ror }], [seeded(), rule, { '@id': ror }], [seededRow, null, ror]] as const) {
      const updates: Editor.CrateDraft[] = []
      const mounted = await mount('author', updates, draft, { rule: asked, always: true })
      await typeValue(element(mounted.root, (node) => node.tag === 'input'), ror)
      expect(Editor.toRoCrate(updates[0])['@graph']).toContainEqual(expect.objectContaining({ '@id': './', author: written }))
      mounted.app.unmount()
    }
  })

  it('deletes the property when its last value goes', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount('name', updates)

    await click(button(mounted.root, 'Remove entry'))

    expect(updates[0].entities[0].properties.name).toBeUndefined()
    mounted.app.unmount()
  })

  it('clears a value without dropping the row', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount('name', updates)

    await click(button(mounted.root, 'Clear'))

    expect(updates[0].entities[0].properties.name).toEqual([{ kind: 'text', value: '' }])
    mounted.app.unmount()
  })

  it('offers another entry on a list property', async () => {
    const draft = Editor.setProperty(seeded(), './', 'keywords', [{ kind: 'text', value: 'soil' }])
    const mounted = await mount('keywords', [], draft)

    expect(labels(mounted.root)).toContain('Add')
    mounted.app.unmount()
  })

  it('offers no further entry on a single-valued property', async () => {
    const mounted = await mount('name', [])

    expect(() => button(mounted.root, 'Add')).toThrow()
    mounted.app.unmount()
  })

  it('grows into a textarea past a hundred characters', async () => {
    const long = 'x'.repeat(120)
    const mounted = await mount('name', [], Editor.updateValue(seeded(), './', 'name', 0, long))

    expect(element(mounted.root, (node) => node.tag === 'textarea').props['aria-label']).toBe('Name')
    mounted.app.unmount()
  })

  it('offers the license presets beside the free URL field', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount('license', updates)
    const select = element(mounted.root, (node) => node.props['aria-label'] === 'License preset')

    expect(content(select)).toContain('CC BY 4.0')
    expect(content(select)).toContain('Other URL')

    select.value = 'https://creativecommons.org/publicdomain/zero/1.0/'
    await (select.props.onChange as (event: { target: HostNode }) => Promise<void>)({ target: select })

    expect(updates[0].entities[0].properties.license).toEqual([
      { kind: 'url', value: 'https://creativecommons.org/publicdomain/zero/1.0/' },
    ])
    mounted.app.unmount()
  })

  it('recognises a license given by its SPDX id or link', async () => {
    const preset = async (value: string, kind: Editor.DraftValueKind) => {
      const draft = Editor.setProperty(seeded(), './', 'license', [{ kind, value }])
      const mounted = await mount('license', [], draft)
      const choice = element(mounted.root, (node) => node.props['aria-label'] === 'License preset').props.value
      mounted.app.unmount()
      return choice
    }

    expect(await preset('https://spdx.org/licenses/CC-BY-4.0.html', 'url')).toBe('https://creativecommons.org/licenses/by/4.0/')
    expect(await preset('https://spdx.org/licenses/Apache-2.0', 'reference')).toBe('https://www.apache.org/licenses/LICENSE-2.0')
    expect(await preset('MIT', 'text')).toBe('https://spdx.org/licenses/MIT.html')
    expect(await preset('https://example.org/own', 'url')).toBe('other')
  })

  it('gives the parts row a menu, and the data picker where the list beside the form has none', async () => {
    const draft = References.addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv' })
    const mounted = await mount('hasPart', [], draft)
    expect(labels(mounted.root)).toEqual(expect.arrayContaining(['Unlink', 'Remove entry']))
    expect(labels(mounted.root)).not.toContain('Add files')
    mounted.app.unmount()

    const added = Editor.addEntity(draft, { type: 'Dataset', id: 'folder/' })
    const nested = Editor.addValue(added.draft, 'folder/', 'hasPart', { kind: 'reference', value: 's3://bucket/one.csv' })
    const inner = await mount('hasPart', [], nested, { entity: Editor.findEntity(nested, 'folder/') })
    await click(button(inner.root, 'Add files'))
    expect(content(inner.root)).toContain('Picker folder/ hasPart')
    inner.app.unmount()
  })

  it('offers the picker instead of Create and Link on an empty parts row', async () => {
    const draft = Editor.addValue(seeded(), './', 'hasPart', { kind: 'reference', value: '' })
    const mounted = await mount('hasPart', [], draft)

    expect(labels(mounted.root)).toContain('Add files')
    expect(labels(mounted.root)).not.toContain('Create')
    mounted.app.unmount()
  })

  it('offers to remove the file that unlinking would strand', async () => {
    const updates: Editor.CrateDraft[] = []
    const draft = References.addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv' })
    const mounted = await mount('hasPart', updates, draft)

    await click(button(mounted.root, 'Unlink'))
    expect(updates).toHaveLength(0)
    expect(content(mounted.root)).toContain('Nothing else in this dataset holds one.csv')

    await click(button(mounted.root, 'Remove one.csv too'))
    expect(Editor.findEntity(updates[0], 's3://bucket/one.csv')).toBeUndefined()
    mounted.app.unmount()
  })

  it('keeps the file when only the link is dropped', async () => {
    const updates: Editor.CrateDraft[] = []
    const draft = References.addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv' })
    const mounted = await mount('hasPart', updates, draft)

    await click(button(mounted.root, 'Unlink'))
    await click(button(mounted.root, 'Keep it'))

    expect(Editor.findEntity(updates[0], 's3://bucket/one.csv')).toBeDefined()
    expect(updates[0].entities[0].properties.hasPart).toEqual([{ kind: 'reference', value: '' }])
    mounted.app.unmount()
  })

  it('marks the row that has problems', async () => {
    const draft = Editor.newDraft()
    const issues = Editor.liveIssues(draft).filter((issue) => issue.property === 'name')
    const mounted = await mountApp(PropertyRow, {
      props: { draft, entity: draft.entities[0], property: 'name', vocab, issues },
    })

    expect(content(mounted.root)).toContain('issues:1')
    mounted.app.unmount()
  })
})
