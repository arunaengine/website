import { describe, expect, it } from 'vitest'
import { firstRequest, newForm, newSpec, openStep, readSpec, slugOf, specGrants, specText, specWishes } from './spec'

describe('applet built by hand', () => {
  it('starts private and asks the steps in order', () => {
    const spec = newSpec()
    expect(spec.access).toBe('private')
    expect(openStep(spec, '')).toBe('data')
    expect(openStep({ ...spec, kind: 'chart', source: { type: 'table', bucket: 'b', ns: 'n', table: 't' } }, '')).toBe('look')
    expect(openStep({ ...spec, kind: 'table', source: { type: 'table', bucket: 'b', ns: 'n', table: 't' } }, '')).toBe('name')
    expect(openStep({ ...spec, kind: 'form', form: { ...newForm(), bucket: 'reads' } }, 'Submit reads')).toBeNull()
  })

  it('asks for the grants of its form only: where uploads go and what it starts', () => {
    const form = { ...newForm(), bucket: 'reads', start: { workflow_id: '01KW', version: 2 } }
    expect(specGrants({ ...newSpec(), kind: 'form', form })).toEqual({ read: [], references: [], submissions: { bucket: 'reads', prefix: 'uploads/' }, start: { kind: 'workflow', workflow_id: '01KW', version: 2 } })
    expect(specGrants({ ...newSpec(), kind: 'table', source: { type: 'table', bucket: 'b', ns: 'n', table: 't' } })).toEqual({ read: [], references: [], submissions: null, start: null })
  })

  it('makes an address of one DNS label and reads its own applet.json back', () => {
    expect(slugOf('  Field trial yields, for partners! ')).toBe('field-trial-yields-for-partners')
    expect(slugOf('x'.repeat(60)).length).toBe(40)
    const spec = { ...newSpec(), kind: 'form' as const, form: newForm() }
    expect(readSpec(specText(spec))).toEqual(spec)
    expect(readSpec('{"kind":"numbers"}')).toBeNull()
    expect(readSpec('not json')).toBeNull()
  })
})

describe('the wishes of a builder applet', () => {
  it('reads who may open it and the workflow its form starts, and nothing from another file', () => {
    const spec = { ...newSpec(), kind: 'form' as const, access: 'group_members' as const, form: { ...newForm(), bucket: 'reads', automation: '01KAUTO' } }
    expect(specWishes(specText(spec))).toEqual({ access: 'group_members', automation: '01KAUTO', uploads: { bucket: 'reads', prefix: 'uploads/' } })
    expect(specWishes('{"kind":"table","access":"everyone"}')).toEqual({ access: null, automation: null, uploads: null })
    expect(specWishes('not json')).toEqual({ access: null, automation: null, uploads: null })
  })

  it('counts a request as the first only while no version was approved and none waits', () => {
    expect(firstRequest({ pending: null, versions: [{ approved_by: null }] })).toBe(true)
    expect(firstRequest({ pending: {}, versions: [] })).toBe(false)
    expect(firstRequest({ pending: null, versions: [{ approved_by: 'u2' }] })).toBe(false)
  })
})
