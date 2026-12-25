import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  moduleDefault,
  mountApp,
} from '@/test/clientRender'
import * as Editor from '@/lib/crate/editor'
import * as Pickers from '@/lib/crate/pickers'
import * as ProfileSeed from '@/lib/crate/profileSeed'

const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const EmptyStub = defineComponent(() => () => null)
const IssueStub = defineComponent({
  props: { issues: { type: Array, default: () => [] } },
  setup: (props) => () => h('ul', (props.issues as Editor.LiveIssue[]).map((issue) => h('li', issue.key))),
})
// The data picker, reduced to the target it is bound to.
const FilesStub = defineComponent({
  props: { target: { type: Object, required: true } },
  setup: (props) => () => h('p', `Picker ${(props.target as { entityId: string }).entityId} ${(props.target as { property: string }).property}`),
})
// The property dialog, reduced to the two picks this test needs and to what
// the profile hands it to suggest.
const PropertyStub = defineComponent({
  props: { suggestions: { type: Array, default: () => [] }, profileName: { type: String, default: '' } },
  emits: ['pick'],
  setup: (props, { emit }) => () => h('span', [
    h('button', { onClick: () => emit('pick', { key: 'hasPart', kind: 'reference' }) }, 'Pick parts'),
    h('button', { onClick: () => emit('pick', { key: 'publisher', kind: 'text' }) }, 'Pick publisher'),
    h('button', {
      onClick: () => emit('pick', {
        key: (props.suggestions as Array<{ valueName: string }>)[0]?.valueName ?? '',
        kind: 'reference',
      }),
    }, 'Pick suggestion'),
    h('p', `Suggests ${(props.suggestions as Array<{ valueName: string }>)
      .map((rule) => rule.valueName).join(', ') || 'nothing'} from ${props.profileName || 'no profile'}`),
  ]),
})

function entityRule(valueName: string, type: string) {
  return { ...rule(valueName, 'MAY'), kind: 'entity' as const, entityTypes: [type] }
}

/** A profile whose optional spatial coverage describes a place and its point. */
function placeRules(): Editor.ProfileExpectation {
  return {
    name: 'Workshop study',
    root: {
      label: 'Root dataset',
      required: [],
      recommended: [],
      optional: [entityRule('spatialCoverage', 'http://schema.org/Place'), rule('inLanguage', 'MAY')],
    },
    shapes: {
      Place: {
        label: 'Place',
        required: [],
        recommended: [rule('name', 'SHOULD')],
        optional: [entityRule('geo', 'http://schema.org/GeoCoordinates')],
      },
      GeoCoordinates: {
        label: 'Geo coordinates',
        required: [],
        recommended: [],
        optional: [rule('latitude', 'MAY'), rule('longitude', 'MAY')],
      },
    },
    types: [],
    contents: [],
  }
}

/** The entity one reference row points at. */
function linked(draft: Editor.CrateDraft, entityId: string, property: string) {
  const target = Editor.findEntity(draft, entityId)?.properties[property]?.[0]?.value ?? ''
  return Editor.findEntity(draft, target)
}

function rule(valueName: string, obligation: string) {
  return {
    id: valueName,
    label: valueName,
    description: '',
    kind: 'text' as const,
    propertyUri: `http://schema.org/${valueName}`,
    valueName,
    obligation: obligation as 'MUST' | 'SHOULD' | 'MAY',
  }
}

const EntityEditor = compileClientComponent(new URL('./EntityEditor.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/EmptyState.vue': moduleDefault(EmptyStub),
  './RootForm.vue': moduleDefault(defineComponent({ emits: ['more'], setup: (_, { emit }) => () => h('button', { onClick: () => emit('more', true) }, 'More fields') })),
  './EntityHeader.vue': moduleDefault(EmptyStub),
  './IssueMark.vue': moduleDefault(IssueStub),
  './PropertyEditor.vue': moduleDefault(EmptyStub),
  './AddPropertyDialog.vue': moduleDefault(PropertyStub),
  './AddFilesDialog.vue': moduleDefault(FilesStub),
  '@/lib/crate/editor': Editor,
  '@/lib/crate/pickers': Pickers,
  '@/lib/crate/profileSeed': ProfileSeed,
})

function mount(
  updates: Editor.CrateDraft[],
  draft = Editor.newDraft(),
  selected = './',
  profileRules: Editor.ProfileExpectation | null = null,
  issues: Editor.LiveIssue[] = [],
) {
  return mountApp(EntityEditor, {
    props: {
      draft,
      selected,
      vocab: null,
      issues,
      profiles: [],
      profileId: '',
      profileRules,
      onUpdate: (next: Editor.CrateDraft) => updates.push(next),
    },
  })
}

describe('EntityEditor', () => {
  it('writes the issues no row shows under the header', async () => {
    const at = (key: string, property?: string): Editor.LiveIssue =>
      ({ key, severity: 'warning', message: key, entityId: './', property })
    const issues = [at('profileType:Person'), at('rule:author', 'author'), at('root:name', 'name'), at('orphan:x')]
    const mounted = await mount([], Editor.newDraft(), './', null, issues)

    const text = content(mounted.root)
    expect(text).toContain('profileType:Person')
    expect(text).toContain('rule:author')
    expect(text).not.toContain('root:name')
    expect(text).not.toContain('orphan:x')
    mounted.app.unmount()
  })

  it('shows Add property with More fields until the dataset has rows of its own', async () => {
    const hidden = (root: Parameters<typeof content>[0]) =>
      String(element(root, (node) => 'data-property-actions' in node.props).props.class).split(' ').includes('hidden')
    const fresh = await mount([])
    expect(hidden(fresh.root)).toBe(true)
    await click(button(fresh.root, 'More fields'))
    expect(hidden(fresh.root)).toBe(false)
    fresh.app.unmount()

    const filled = await mount([], Editor.addValue(Editor.newDraft(), './', 'publisher', { kind: 'text', value: '' }))
    expect(hidden(filled.root)).toBe(false)
    filled.app.unmount()
  })

  it('opens the picker instead of adding an empty parts row', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Add property'))
    await click(button(mounted.root, 'Pick parts'))

    expect(updates).toHaveLength(0)
    expect(content(mounted.root)).toContain('Picker ./ hasPart')
    mounted.app.unmount()
  })

  it('binds the picker to the entity that is being edited', async () => {
    const draft = Editor.addEntity(Editor.newDraft(), { type: 'Dataset', id: '#folder', name: 'raw' }).draft
    const mounted = await mount([], draft, '#folder')

    await click(button(mounted.root, 'Add property'))
    await click(button(mounted.root, 'Pick parts'))

    expect(content(mounted.root)).toContain('Picker #folder hasPart')
    mounted.app.unmount()
  })

  it('offers what the profile still allows on the open entity', async () => {
    // The rules follow the selected entity's type, not the dataset's.
    const action = Editor.addEntity(Editor.newDraft(), { type: 'http://schema.org/CreateAction', id: '#run' })
    const draft = Editor.setProperty(action.draft, '#run', 'endTime', [{ kind: 'datetime', value: '' }])
    const mounted = await mount([], draft, '#run', {
      name: 'Process Run Crate',
      root: { label: 'Root dataset', required: [], recommended: [], optional: [rule('funder', 'MAY')] },
      shapes: {
        CreateAction: {
          label: 'Run action',
          required: [],
          recommended: [rule('endTime', 'SHOULD')],
          optional: [rule('startTime', 'MAY'), rule('error', 'MAY')],
        },
      },
      types: [],
      contents: [],
    })

    await click(button(mounted.root, 'Add property'))

    expect(content(mounted.root)).toContain('Suggests startTime, error from Process Run Crate')
    mounted.app.unmount()
  })

  it('offers missing required and recommended profile fields in Add property without adding them under Add all optional fields', async () => {
    const updates: Editor.CrateDraft[] = []
    const action = Editor.addEntity(Editor.newDraft(), { type: 'http://schema.org/CreateAction', id: '#run' })
    const mounted = await mount(updates, action.draft, '#run', {
      name: 'Process Run Crate',
      root: { label: 'Root dataset', required: [], recommended: [], optional: [] },
      shapes: {
        CreateAction: {
          label: 'Run action',
          required: [rule('customAccession', 'MUST')],
          recommended: [rule('endTime', 'SHOULD')],
          optional: [rule('startTime', 'MAY')],
        },
      },
      types: [],
      contents: [],
    })

    await click(button(mounted.root, 'Add property'))
    expect(content(mounted.root)).toContain('Suggests customAccession, endTime, startTime from Process Run Crate')

    await click(button(mounted.root, 'Add all optional fields'))
    const added = Editor.findEntity(updates[0], '#run')?.properties ?? {}
    expect(added).toHaveProperty('startTime')
    expect(added).not.toHaveProperty('customAccession')
    expect(added).not.toHaveProperty('endTime')
    mounted.app.unmount()
  })

  it('seeds a picked profile field with the fields it describes', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates, Editor.newDraft(), './', placeRules())

    await click(button(mounted.root, 'Add property'))
    await click(button(mounted.root, 'Pick suggestion'))
    const place = linked(updates[0], './', 'spatialCoverage')
    const point = linked(updates[0], place?.id ?? '', 'geo')

    expect(place?.properties.name).toEqual([{ kind: 'text', value: '' }])
    expect(point?.properties.latitude).toEqual([{ kind: 'text', value: '' }])
    expect(point?.properties.longitude).toEqual([{ kind: 'text', value: '' }])
    mounted.app.unmount()
  })

  it('adds every optional field the profile still offers at once', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates, Editor.newDraft(), './', placeRules())

    await click(button(mounted.root, 'Add all optional fields'))

    expect(Editor.findEntity(updates[0], './')?.properties.inLanguage).toEqual([{ kind: 'text', value: '' }])
    expect(linked(updates[0], './', 'spatialCoverage')?.types).toEqual(['http://schema.org/Place'])
    mounted.app.unmount()
  })

  it('adds an ordinary property as an empty row', async () => {
    const updates: Editor.CrateDraft[] = []
    const mounted = await mount(updates)

    await click(button(mounted.root, 'Add property'))
    await click(button(mounted.root, 'Pick publisher'))

    expect(updates[0].entities[0].properties.publisher).toEqual([{ kind: 'text', value: '' }])
    mounted.app.unmount()
  })
})
