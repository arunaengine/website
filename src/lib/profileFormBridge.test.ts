import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({
    groups: ref([{ id: 'g-1', name: 'Genomics lab' }]),
    currentUser: ref({ id: 'u-1', name: 'Ada' }),
  }),
}))

const { useProfileBuilder } = await import('@/components/metadata/profile-builder/useProfileBuilder')
const { createProfileFormBridge } = await import('./profileFormBridge')

let builder: ReturnType<typeof useProfileBuilder>
let bridge: ReturnType<typeof createProfileFormBridge>

beforeEach(() => {
  builder = useProfileBuilder()
  builder.reset()
  bridge = createProfileFormBridge(builder)
})

describe('createProfileFormBridge', () => {
  it('reads the basics, the group and the baseline rules', async () => {
    bridge.setBasics({ name: 'Sequencing runs', group: 'genomics lab', visibility: 'group' })
    // The slug follows the name through a watcher, so it lands a tick later.
    await nextTick()

    const form = bridge.summary()
    expect(form.name).toBe('Sequencing runs')
    expect(form.slug).toBe('sequencing-runs')
    expect(form.group).toBe('Genomics lab')
    expect(form.visibility).toBe('group')
    expect(form.entities.some((entity) => entity.locked)).toBe(true)
  })

  it('refuses a group the user is not in and a made-up visibility', () => {
    expect(bridge.setBasics({ group: 'Other lab' })).toContain('No group named')
    expect(bridge.setBasics({ visibility: 'secret' })).toBe('Visibility is "public" or "group".')
  })

  it('applies the fields it can when the group does not match', () => {
    // A wrong group must not cost the name; the problems list still asks for one.
    expect(bridge.setBasics({ name: 'RNA-seq runs', group: 'Other lab' })).toBeNull()
    expect(bridge.summary().name).toBe('RNA-seq runs')
  })

  it('adds an entity rule and a property rule on it', () => {
    expect(bridge.addEntity({ type: 'Person' })).toBeNull()
    expect(bridge.addProperty({ entity: 'Person', name: 'ORCID', obligation: 'SHOULD', kind: 'url' })).toBeNull()

    const person = bridge.summary().entities.find((entity) => entity.label === 'Person')
    expect(person?.properties.map((property) => property.name)).toEqual(['name', 'orcid'])
    expect(person?.properties[1]).toMatchObject({ obligation: 'SHOULD', kind: 'url' })
  })

  it('names what is wrong with a property rule instead of adding it', () => {
    bridge.addEntity({ type: 'Person' })

    expect(bridge.addProperty({ entity: 'Vehicle', name: 'x' })).toContain('no rule for "Vehicle"')
    expect(bridge.addProperty({ entity: 'Person', name: 'name' })).toContain('already a rule')
    expect(bridge.addProperty({ entity: 'Person', name: 'age', obligation: 'MAYBE' })).toBe('Obligation is MUST, SHOULD or MAY.')
    expect(bridge.addProperty({ entity: 'Person', name: 'boss', kind: 'entity' })).toContain('target_type')
  })

  it('takes a full term uri as the property and finds it again by any name', () => {
    bridge.addEntity({ type: 'Person' })

    expect(bridge.addProperty({ entity: 'Person', name: 'http://schema.org/affiliation', kind: 'entity', target_type: 'Organization' })).toBeNull()
    const person = bridge.summary().entities.find((entity) => entity.label === 'Person')
    expect(person?.properties.map((property) => property.name)).toEqual(['name', 'affiliation'])
    expect(bridge.removeProperty({ entity: 'Person', name: 'http://schema.org/affiliation' })).toBeNull()
    expect(bridge.removeProperty({ entity: 'Person', name: 'affiliation' })).toContain('which has: name')
  })

  it('keeps the baseline and undoes the last change', () => {
    const root = bridge.summary().entities.find((entity) => entity.locked)
    expect(bridge.removeEntity(root?.type ?? '')).toContain('stays')

    bridge.snapshot()
    bridge.addEntity({ type: 'Organization' })
    expect(bridge.summary().entities.some((entity) => entity.label === 'Organization')).toBe(true)

    expect(bridge.undo()).toBe(true)
    expect(bridge.summary().entities.some((entity) => entity.label === 'Organization')).toBe(false)
    expect(bridge.undo()).toBe(false)
  })

  it('still undoes the last applied change after a refused tool call', async () => {
    const { profileFormTools } = await import('@/lib/assistant/profileFormTools')
    const { runTool } = await import('@/test/aiTool')
    const tools = profileFormTools(bridge, { enabled: () => false, guards: () => false, ask: async () => true })

    await runTool(tools.set_profile_basics, { name: 'RNA-seq runs' })
    expect(bridge.summary().name).toBe('RNA-seq runs')

    expect(await runTool(tools.set_profile_basics, { group: 'Other lab' })).toHaveProperty('error')

    expect(await runTool(tools.undo_profile_change, {})).toMatchObject({ undone: true })
    expect(bridge.summary().name).toBe('')
  })
})
