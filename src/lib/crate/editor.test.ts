import { beforeAll, describe, expect, it } from 'vitest'
import {
  typeName,
  addEntity,
  alignValueKinds,
  allowedKinds,
  addValue,
  autoId,
  changeKind,
  customPropertyKey,
  displayName,
  entityName,
  findEntity,
  fromRoCrate,
  linkProperties,
  liveIssues,
  newDraft,
  promoteValue,
  referencesTo,
  orderedEntities,
  removeEntity,
  removeValue,
  renameEntity,
  setProperty,
  setTypes,
  toRoCrate,
  updateValue,
  valueKindsFor,
  type CrateDraft,
  type ProfileExpectation,
  type ProfileShape,
} from './editor'
import type { ProfilePropertyRule } from '@/lib/profiles/types'
import { addFilePart, addSubcratePart } from './references'
import { loadVocabIndex, type VocabIndex } from '@/lib/profiles/vocabulary'

let vocab: VocabIndex
beforeAll(async () => {
  vocab = await loadVocabIndex()
})

function seeded(): CrateDraft {
  const draft = newDraft()
  const named = addValue(
    { ...draft, entities: [{ ...draft.entities[0], properties: { ...draft.entities[0].properties, name: [] } }] },
    './',
    'name',
    { kind: 'text', value: 'Example dataset' },
  )
  const person = addEntity(named, { type: 'Person', name: 'Ada Lovelace' })
  return addValue(person.draft, './', 'author', { kind: 'reference', value: person.entity.id })
}

function propertyRule(overrides: Partial<ProfilePropertyRule>): ProfilePropertyRule {
  const valueName = overrides.valueName ?? 'rule'
  return {
    id: valueName,
    label: valueName,
    description: '',
    kind: 'text',
    propertyUri: `http://schema.org/${valueName}`,
    valueName,
    obligation: 'MUST',
    ...overrides,
  }
}

function shape(label: string, rules: ProfilePropertyRule[]): ProfileShape {
  return {
    label,
    required: rules.filter((rule) => rule.obligation === 'MUST'),
    recommended: rules.filter((rule) => rule.obligation === 'SHOULD'),
    optional: rules.filter((rule) => rule.obligation === 'MAY'),
  }
}

function expectation(overrides: Partial<ProfileExpectation> = {}): ProfileExpectation {
  return {
    name: 'Genomics',
    root: shape('Root dataset', []),
    shapes: {},
    types: [],
    contents: [],
    ...overrides,
  }
}

describe('crate draft', () => {
  it('leaves empty rows out of the crate', () => {
    // A blank row is a prompt, not a value; an empty literal would satisfy a profile by accident.
    const graph = toRoCrate(newDraft())['@graph'] as Array<Record<string, unknown>>
    const root = graph.find((node) => node['@id'] === './')

    expect(root).not.toHaveProperty('name')
    expect(root).not.toHaveProperty('license')
    expect(root).toHaveProperty('datePublished')
  })

  it('promotes a text value into a named entity', () => {
    const draft = addValue(newDraft(), './', 'publisher', { kind: 'text', value: 'ACME Research' })
    const promoted = promoteValue(draft, './', 'publisher', 0, 'Organization')

    expect(promoted?.entity).toMatchObject({
      id: '#acme-research',
      types: ['Organization'],
      properties: { name: [{ kind: 'text', value: 'ACME Research' }] },
    })
    expect(findEntity(promoted!.draft, './')?.properties.publisher).toEqual([
      { kind: 'reference', value: '#acme-research' },
    ])
  })

  it('promotes a license preset under its URL with the preset name', () => {
    // newDraft seeds an empty license row; the preset replaces it in place.
    const draft = updateValue(newDraft(), './', 'license', 0, 'https://creativecommons.org/licenses/by/4.0/')
    const promoted = promoteValue(draft, './', 'license', 0, 'CreativeWork')

    expect(promoted?.entity).toMatchObject({
      id: 'https://creativecommons.org/licenses/by/4.0/',
      types: ['CreativeWork'],
      properties: { name: [{ kind: 'text', value: 'CC BY 4.0' }] },
    })
  })

  it('promotes an email address into a mailto contact', () => {
    const draft = addValue(newDraft(), './', 'contactPoint', { kind: 'text', value: 'team@example.org' })
    const promoted = promoteValue(draft, './', 'contactPoint', 0, 'ContactPoint')

    expect(promoted?.entity).toMatchObject({
      id: 'mailto:team@example.org',
      properties: { email: [{ kind: 'text', value: 'team@example.org' }] },
    })
  })

  it('refuses to promote a reference or an empty value', () => {
    const draft = addValue(newDraft(), './', 'publisher', { kind: 'reference', value: '#org' })
    expect(promoteValue(draft, './', 'publisher', 0, 'Organization')).toBeUndefined()
    expect(promoteValue(newDraft(), './', 'license', 0, 'CreativeWork')).toBeUndefined()
  })

  it('describes a license linked as a bare URL', () => {
    // An imported crate names the license by IRI only; More details creates the work under it.
    const license = 'https://creativecommons.org/licenses/by/4.0/'
    const draft = updateValue(newDraft(), './', 'license', 0, license)
    const linked = { ...draft, entities: draft.entities.map((entity) => (entity.id === './'
      ? { ...entity, properties: { ...entity.properties, license: [{ kind: 'reference' as const, value: license }] } }
      : entity)) }
    const promoted = promoteValue(linked, './', 'license', 0, 'CreativeWork')

    expect(promoted?.entity).toMatchObject({ id: license, types: ['CreativeWork'], properties: { name: [{ kind: 'text', value: 'CC BY 4.0' }] } })
    expect(findEntity(promoted!.draft, './')?.properties.license).toEqual([{ kind: 'reference', value: license }])
    expect(promoteValue(promoted!.draft, './', 'license', 0, 'CreativeWork')).toBeUndefined()
  })

  it('round trips a crate through the model', () => {
    const crate = toRoCrate(seeded())
    const draft = fromRoCrate(crate)

    expect(toRoCrate(draft)).toEqual(crate)
    expect(displayName(draft.entities[1])).toBe('Ada Lovelace')
    // A name with a language has no row, so it is kept aside, and still names the entity.
    const german = { '@value': 'Bodenproben', '@language': 'de' }
    for (const name of [german, [german, { '@value': 'Soil samples', '@language': 'en' }]]) {
      const root = fromRoCrate({ '@graph': [{ '@id': './', '@type': 'Dataset', name }] }).entities[0]
      expect([displayName(root), entityName(root)]).toEqual(['Bodenproben', 'Bodenproben'])
    }
  })

  it('keeps a profile declared on the metadata descriptor', () => {
    const workflowProfile = { '@id': 'https://w3id.org/workflowhub/workflow-ro-crate/1.0' }
    const crate = {
      '@context': 'https://w3id.org/ro/crate/1.1/context',
      '@graph': [
        {
          '@id': 'ro-crate-metadata.json',
          '@type': 'CreativeWork',
          conformsTo: [{ '@id': 'https://w3id.org/ro/crate/1.1' }, workflowProfile],
          about: { '@id': './' },
        },
        { '@id': './', '@type': 'Dataset', name: 'Workflow crate' },
      ],
    }
    const graph = toRoCrate(fromRoCrate(crate))['@graph'] as Array<Record<string, unknown>>
    const descriptor = graph.find((node) => node['@id'] === 'ro-crate-metadata.json')

    expect(descriptor?.conformsTo).toEqual([{ '@id': 'https://w3id.org/ro/crate/1.2' }, workflowProfile])
  })

  it('keeps a custom property through the crate without a context change', () => {
    const key = customPropertyKey(vocab, 'sampleCount')
    expect(key).toBe('https://w3id.org/aruna/terms/sampleCount')
    expect(customPropertyKey(vocab, 'ex:device')).toBe('ex:device')
    expect(customPropertyKey(vocab, 'https://example.org/t')).toBe('https://example.org/t')
    expect(customPropertyKey(vocab, 'sample count')).toBe('')
    expect(customPropertyKey(vocab, 'familyName')).toBe('')

    const crate = toRoCrate(addValue(seeded(), './', key, { kind: 'text', value: '12' }))
    const root = (crate['@graph'] as Array<Record<string, unknown>>).find((node) => node['@id'] === './')
    expect(root?.[key]).toBe('12')
    expect(crate['@context']).toBe('https://w3id.org/ro/crate/1.2/context')
    expect(fromRoCrate(crate).entities[0].properties[key]).toEqual([{ kind: 'text', value: '12' }])
  })

  it('keeps unknown properties and types verbatim', () => {
    const crate = {
      '@context': 'https://w3id.org/ro/crate/1.1/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', conformsTo: { '@id': 'x' }, about: { '@id': './' } },
        { '@id': './', '@type': ['Dataset', 'UnknownThing'], name: 'Kept', weird: { nested: { deep: [1, 2] } } },
        { '@id': '#odd', '@type': 'UnknownResearchThing', retained: true, count: 3 },
      ],
    }
    const draft = fromRoCrate(crate)
    const graph = toRoCrate(draft)['@graph'] as Array<Record<string, unknown>>

    expect(draft.entities[0].types).toEqual(['Dataset', 'UnknownThing'])
    expect(graph.find((node) => node['@id'] === './')).toMatchObject({ weird: { nested: { deep: [1, 2] } } })
    expect(graph.find((node) => node['@id'] === '#odd')).toMatchObject({ retained: true, count: 3 })
  })

  it('keeps a typed value beside one no row can show', () => {
    const license = { '@id': '#terms', '@type': 'CreativeWork', name: 'Own terms' }
    const draft = fromRoCrate({
      '@context': 'https://w3id.org/ro/crate/1.2/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' } },
        { '@id': './', '@type': 'Dataset', author: [], hasPart: [], license, datePublished: { '@value': '2020-01-01' } },
      ],
    })
    const added = [
      ['author', { kind: 'reference', value: '#ada' }],
      ['hasPart', { kind: 'reference', value: 's3://bucket/one.csv' }],
      ['license', { kind: 'url', value: 'https://spdx.org/licenses/MIT.html' }],
      ['datePublished', { kind: 'date', value: '2026-12-24' }],
    ] as const
    const filled = added.reduce((next, [property, value]) => addValue(next, './', property, value), draft)

    expect(toRoCrate(filled)['@graph']).toContainEqual({
      '@id': './',
      '@type': 'Dataset',
      author: { '@id': '#ada' },
      hasPart: { '@id': 's3://bucket/one.csv' },
      license: [license, 'https://spdx.org/licenses/MIT.html'],
      // The node takes one publication date, so the typed one replaces the kept one.
      datePublished: '2026-12-24',
    })
    expect(toRoCrate(draft)['@graph']).toContainEqual(expect.objectContaining({ author: [], license }))
    expect(liveIssues(draft).map((issue) => issue.property)).toEqual(['name', 'description'])
  })

  it('keeps one entry when an imported crate names a part twice', () => {
    const crate = {
      '@context': 'https://w3id.org/ro/crate/1.1/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', conformsTo: { '@id': 'x' }, about: { '@id': './' } },
        { '@id': './', '@type': 'Dataset', hasPart: [{ '@id': 's3://bucket/one.csv' }, { '@id': 's3://bucket/one.csv' }] },
        { '@id': 's3://bucket/one.csv', '@type': 'File', name: 'one.csv' },
      ],
    }
    const draft = fromRoCrate(crate)

    expect(draft.entities[0].properties.hasPart).toEqual([
      { kind: 'reference', value: 's3://bucket/one.csv' },
    ])
  })

  it('keeps an absolute class IRI while editing types', () => {
    const iri = 'http://purl.org/dc/terms/Agent'
    const created = addEntity(newDraft(), { type: iri, id: '#agent' }).draft
    const added = setTypes(created, '#agent', [iri, 'Person'])
    const removed = setTypes(added, '#agent', [iri])

    expect(findEntity(added, '#agent')?.types).toEqual([iri, 'Person'])
    expect(findEntity(removed, '#agent')?.types).toEqual([iri])
  })

  it('numbers the slug of a repeated name', () => {
    const first = autoId('Ada Lovelace', [])
    const second = autoId('Ada Lovelace', [first])

    expect(first).toBe('#ada-lovelace')
    expect(second).toBe('#ada-lovelace-2')
  })

  it('rewrites the references of a renamed entity', () => {
    const draft = renameEntity(seeded(), '#ada-lovelace', 'https://orcid.org/0000-0002-1825-0097')

    expect(findEntity(draft, 'https://orcid.org/0000-0002-1825-0097')).toBeDefined()
    expect(draft.entities[0].properties.author[0].value).toBe('https://orcid.org/0000-0002-1825-0097')
  })

  it('reports what pointed at a removed entity', () => {
    const { draft, removed } = removeEntity(seeded(), '#ada-lovelace')

    expect(removed).toEqual([{ entityId: './', property: 'author' }])
    expect(draft.entities).toHaveLength(1)
    expect(draft.entities[0].properties.author).toBeUndefined()
  })

  it('drops the property when its last value goes', () => {
    const draft = removeValue(seeded(), './', 'author', 0)

    expect(draft.entities[0].properties.author).toBeUndefined()
  })

  it('changes a value kind without losing what was typed', () => {
    const draft = changeKind(seeded(), './', 'name', 0, 'longtext')

    expect(draft.entities[0].properties.name[0]).toEqual({ kind: 'longtext', value: 'Example dataset' })
  })

  it('lists the root first, then the parts, then the rest', () => {
    const draft = addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv', encodingFormat: 'text/csv' })
    const order = orderedEntities(draft).map((entity) => entity.id)

    expect(order).toEqual(['./', 's3://bucket/one.csv', '#ada-lovelace'])
    expect(draft.entities[0].properties.hasPart[0].value).toBe('s3://bucket/one.csv')
  })

  it('links another dataset as a subcrate part', () => {
    const draft = addSubcratePart(seeded(), {
      iri: 'https://example.test/crates/child',
      name: 'Child dataset',
      identifier: 'doc-2',
      subjectOf: 'https://api.example.test/metadata/doc-2/rocrate',
    })
    const child = findEntity(draft, 'https://example.test/crates/child')

    expect(child?.types).toEqual(['Dataset'])
    expect(child?.properties.conformsTo[0].value).toBe('https://w3id.org/ro/crate')
    expect(findEntity(draft, 'https://api.example.test/metadata/doc-2/rocrate')?.types).toEqual(['CreativeWork'])
  })

  it('offers the value kinds a property range allows', () => {
    expect(valueKindsFor(vocab, 'author')).toEqual(['reference'])
    expect(valueKindsFor(vocab, 'datePublished')).toEqual(['date', 'datetime'])
    expect(valueKindsFor(vocab, 'license')).toEqual(['reference', 'url'])
    expect(valueKindsFor(vocab, 'somethingInvented')).toEqual(['text'])
  })

  it('keeps text and a link on offer when the range is unknown', () => {
    expect(allowedKinds(vocab, 'somethingInvented')).toEqual(['text', 'reference'])
    expect(allowedKinds(vocab, 'author')).toEqual(['reference'])
  })

  it('names the root properties a type can be linked through', () => {
    const names = linkProperties(vocab, ['Dataset'], ['Person']).map((term) => term.name)

    expect(names).toContain('author')
    expect(names).not.toContain('keywords')
  })
})

describe('type names', () => {
  it('shows a plain name and keeps the schema name otherwise', () => {
    expect(typeName('IndividualProduct')).toBe('Instrument')
    expect(typeName('http://schema.org/SoftwareApplication')).toBe('Software')
    expect(typeName('Person')).toBe('Person')
  })
})

describe('references', () => {
  it('lists every place an entity is referenced from', () => {
    const draft = addValue(seeded(), './', 'publisher', { kind: 'reference', value: '#ada-lovelace' })

    expect(referencesTo(draft, '#ada-lovelace')).toEqual([
      { entityId: './', property: 'author', index: 0 },
      { entityId: './', property: 'publisher', index: 0 },
    ])
  })
})

describe('live issues', () => {
  it('asks the root for the four things a dataset needs', () => {
    const issues = liveIssues(newDraft())

    // The node rejects a crate without name or description; a license only reads badly.
    expect(issues.filter((issue) => issue.severity === 'error').map((issue) => issue.property)).toEqual(['name', 'description'])
    expect(issues.map((issue) => issue.property)).toEqual(['name', 'description', 'license'])
  })

  it('warns about an entity without a name', () => {
    const draft = addEntity(seeded(), { type: 'Person', id: '#nobody' }).draft

    expect(liveIssues(draft).some((issue) => issue.entityId === '#nobody' && issue.severity === 'warning')).toBe(true)
  })

  it('reports a reference that resolves to nothing', () => {
    const draft = addValue(seeded(), './', 'publisher', { kind: 'reference', value: '#ghost' })
    const issue = liveIssues(draft).find((entry) => entry.property === 'publisher')

    expect(issue?.severity).toBe('error')
    expect(issue?.message).toContain('#ghost')
  })

  it('accepts an external reference URL', () => {
    const draft = addValue(seeded(), './', 'publisher', { kind: 'reference', value: 'https://ror.org/02nv7yv05' })

    expect(liveIssues(draft).some((issue) => issue.property === 'publisher')).toBe(false)
  })

  it('warns when a reference leaves the property range', () => {
    const place = addEntity(seeded(), { type: 'Place', name: 'Giessen' })
    const draft = addValue(place.draft, './', 'author', { kind: 'reference', value: place.entity.id })
    const issue = liveIssues(draft, vocab).find((entry) => entry.key.startsWith('range:'))

    expect(issue?.severity).toBe('warning')
    expect(issue?.message).toContain('Person')
  })

  it('passes on what a selected profile asks for', () => {
    const profile = expectation({
      root: shape('Root dataset', [propertyRule({ valueName: 'identifier' })]),
      types: ['Person', 'Place'],
    })
    const issues = liveIssues(seeded(), null, profile)

    expect(issues.find((issue) => issue.key === 'profile:./:identifier'))
      .toMatchObject({ severity: 'error', message: 'Genomics requires identifier.' })
    expect(issues.map((issue) => issue.key)).toContain('profileType:Place')
    expect(issues.map((issue) => issue.key)).not.toContain('profileType:Person')
  })

  it('advises rather than blocks on a recommended property', () => {
    const profile = expectation({
      root: shape('Root dataset', [propertyRule({ valueName: 'citation', obligation: 'SHOULD' })]),
    })
    const issue = liveIssues(seeded(), null, profile).find((entry) => entry.key === 'profile:./:citation')

    expect(issue).toMatchObject({ severity: 'warning', entityId: './', property: 'citation' })
    expect(issue?.message).toBe('Genomics recommends citation.')
  })

  it('checks a nested entity against its own shape', () => {
    // The rules follow the type of the entity the profile's reference created.
    const profile = expectation({
      shapes: {
        Person: shape('Run agent', [
          propertyRule({ valueName: 'affiliation' }),
          propertyRule({ valueName: 'email', obligation: 'SHOULD' }),
        ]),
      },
    })
    const issues = liveIssues(seeded(), null, profile)
      .filter((issue) => issue.entityId === '#ada-lovelace')

    expect(issues.find((issue) => issue.property === 'affiliation'))
      .toMatchObject({ severity: 'error', message: 'Genomics requires affiliation on the run agent.' })
    expect(issues.find((issue) => issue.property === 'email'))
      .toMatchObject({ severity: 'warning', message: 'Genomics recommends email on the run agent.' })
  })

  it('blocks a value the profile wants as a number', () => {
    const geo = addEntity(seeded(), { type: 'GeoCoordinates', name: 'Site' })
    const draft = addValue(geo.draft, geo.entity.id, 'latitude', { kind: 'text', value: 'fifty' })
    const profile = expectation({
      shapes: { GeoCoordinates: shape('Site', [propertyRule({ valueName: 'latitude', label: 'Latitude', kind: 'number' })]) },
    })
    const issue = liveIssues(draft, null, profile).find((entry) => entry.key === `profile:number:${geo.entity.id}:latitude`)

    expect(issue).toMatchObject({ severity: 'error', message: 'Latitude on Site must be a number.' })
    const fixed = addValue(geo.draft, geo.entity.id, 'latitude', { kind: 'text', value: '50.6' })
    expect(liveIssues(fixed, null, profile).some((entry) => entry.key.startsWith('profile:number:'))).toBe(false)
  })

  it('retypes a coordinate to what the profile or the vocabulary expects', () => {
    const geo = addEntity(seeded(), { type: 'GeoCoordinates', name: 'Site' })
    const asText = addValue(
      addValue(geo.draft, geo.entity.id, 'latitude', { kind: 'text', value: '50.6' }),
      geo.entity.id, 'longitude', { kind: 'text', value: 'eight' })
    const numberRule = expectation({
      shapes: { GeoCoordinates: shape('Site', [propertyRule({ valueName: 'latitude', kind: 'number' })]) },
    })

    const byRule = alignValueKinds(asText, null, numberRule)
    expect(findEntity(byRule, geo.entity.id)?.properties.latitude).toEqual([{ kind: 'number', value: '50.6' }])
    const byVocab = alignValueKinds(asText, vocab, null)
    expect(findEntity(byVocab, geo.entity.id)?.properties.latitude).toEqual([{ kind: 'number', value: '50.6' }])
    expect(findEntity(byVocab, geo.entity.id)?.properties.longitude).toEqual([{ kind: 'text', value: 'eight' }])
    expect(toRoCrate(byVocab)['@graph']).toContainEqual(expect.objectContaining({ latitude: 50.6 }))

    const textRule = expectation({
      shapes: { GeoCoordinates: shape('Site', [propertyRule({ valueName: 'latitude', kind: 'text' })]) },
    })
    expect(findEntity(alignValueKinds(byRule, null, textRule), geo.entity.id)?.properties.latitude)
      .toEqual([{ kind: 'text', value: '50.6' }])
    expect(alignValueKinds(byRule, null, numberRule)).toBe(byRule)
  })

  it('writes a URL as a link only where the profile asks for one outside the dataset', () => {
    const author = propertyRule({ valueName: 'author', kind: 'entity', entitySources: ['existing-external', 'existing-crate'] })
    const profile = expectation({ root: shape('Root dataset', [author]) })
    const orcid = 'https://orcid.org/0000-0002-1825-0097'
    const typed = addValue(addValue(seeded(), './', 'author', { kind: 'url', value: orcid }), './', 'url', { kind: 'url', value: orcid })
    const rootOf = (draft: CrateDraft) => (toRoCrate(draft)['@graph'] as Record<string, unknown>[]).find((node) => node['@id'] === './')

    const draft = alignValueKinds(typed, null, profile)
    expect(rootOf(draft)).toMatchObject({ author: [{ '@id': '#ada-lovelace' }, { '@id': orcid }], url: orcid })
    expect(rootOf(alignValueKinds(typed, null, expectation()))).toMatchObject({ author: [{ '@id': '#ada-lovelace' }, orcid] })
    // Text that is no address stays text, so nothing points at a thing that is not there.
    expect(rootOf(updateValue(draft, './', 'author', 1, 'Ada'))).toMatchObject({ author: [{ '@id': '#ada-lovelace' }, 'Ada'] })

    // Read back, the link stands in its URL row, and it stays a link without the profile.
    const read = alignValueKinds(fromRoCrate(toRoCrate(draft)), null, profile)
    expect(read.entities[0].properties.author).toEqual(draft.entities[0].properties.author)
    expect(alignValueKinds(read, null, profile)).toBe(read)
    expect(rootOf(alignValueKinds(read, null, null))).toEqual(rootOf(draft))
  })

  it('writes only a whole web address as a link, without the spaces around it', () => {
    const written = (value: string) => {
      const draft = addValue(newDraft(), './', 'author', { kind: 'url', value, link: true })
      return (toRoCrate(draft)['@graph'] as Array<Record<string, unknown>>).find((node) => node['@id'] === './')?.author
    }
    expect(written(' https://orcid.org/0000-0002-1825-0097 ')).toEqual({ '@id': 'https://orcid.org/0000-0002-1825-0097' })
    expect(written('https://')).toBe('https://')
    expect(written('https://example.org/ada Ada')).toBe('https://example.org/ada Ada')
  })

  it('leaves an outside identifier that is no web address as it is stored', () => {
    const author = propertyRule({ valueName: 'author', kind: 'entity', entitySources: ['existing-external'] })
    const draft = setProperty(seeded(), './', 'author', [{ kind: 'reference', value: 'urn:uuid:1' }])

    expect(alignValueKinds(draft, null, expectation({ root: shape('Root dataset', [author]) }))).toBe(draft)
  })

  it('keeps text whose digits a number would lose', () => {
    const software = addEntity(seeded(), { type: 'SoftwareApplication', id: '#tool', name: 'Tool' })
    const versioned = addValue(software.draft, '#tool', 'version', { kind: 'text', value: '3.10' })
    const draft = addValue(versioned, '#tool', 'position', { kind: 'text', value: '007' })

    expect(toRoCrate(alignValueKinds(draft, vocab, null))['@graph'])
      .toContainEqual(expect.objectContaining({ '@id': '#tool', version: '3.10', position: '007' }))
  })

  it('writes the next version as it is typed', () => {
    const software = addEntity(seeded(), { type: 'SoftwareApplication', id: '#tool', name: 'Tool' })
    // An earlier save may have left a number, which must not cut the corrected version again.
    for (const version of [{ kind: 'text', value: '3.9' }, { kind: 'number', value: '3.1' }] as const) {
      const stored = addValue(software.draft, '#tool', 'version', version)
      const edited = updateValue(alignValueKinds(stored, vocab, null), '#tool', 'version', 0, '3.10')

      expect(toRoCrate(edited)['@graph']).toContainEqual(expect.objectContaining({ '@id': '#tool', version: '3.10' }))
    }
  })

  it('keeps the number a profile asks of a linked file', () => {
    const file = addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv' })
    const draft = addValue(file, 's3://bucket/one.csv', 'version', { kind: 'number', value: '3' })
    const profile = expectation({
      shapes: { MediaObject: shape('File', [propertyRule({ valueName: 'version', kind: 'integer' })]) },
    })

    expect(toRoCrate(alignValueKinds(draft, vocab, profile))['@graph'])
      .toContainEqual(expect.objectContaining({ '@id': 's3://bucket/one.csv', version: 3 }))
  })

  it('keeps the version of a linked dataset when the profile asks the root for a number', () => {
    const part = addFilePart(seeded(), { id: 's3://bucket/one/', name: 'one' })
    const versioned = addValue(part, 's3://bucket/one/', 'version', { kind: 'text', value: '3.9' })
    const draft = {
      ...versioned,
      entities: versioned.entities.map((entity) => (entity.id === 's3://bucket/one/' ? { ...entity, types: ['Dataset'] } : entity)),
    }
    const root = shape('Dataset', [propertyRule({ valueName: 'version', kind: 'number' })])

    expect(toRoCrate(alignValueKinds(draft, vocab, expectation({ root, shapes: { Dataset: root } })))['@graph'])
      .toContainEqual(expect.objectContaining({ '@id': 's3://bucket/one/', version: '3.9' }))
  })

  it('names an empty row by the rule that asked for it', () => {
    // One message per missing value: the rule says it better than the row does.
    const profile = expectation({
      shapes: { Person: shape('Run agent', [propertyRule({ valueName: 'email', obligation: 'SHOULD' })]) },
    })
    const draft = addValue(seeded(), '#ada-lovelace', 'email', { kind: 'text', value: '' })
    const issues = liveIssues(draft, null, profile).filter((issue) => issue.property === 'email')

    expect(issues).toHaveLength(1)
    expect(issues[0].message).toContain('Genomics recommends')
  })

  it('asks a linked file for what the profile asks of files, as the node does', () => {
    const profile = expectation({ shapes: { MediaObject: shape('File', [propertyRule({ valueName: 'encodingFormat', obligation: 'MUST' })]) } })
    const draft = addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv', type: 'File' })

    const asked = (one: Parameters<typeof liveIssues>[0], rules = profile) => liveIssues(one, null, rules).some((issue) => issue.entityId === 's3://bucket/one.csv' && issue.key.startsWith('profile:'))
    expect(asked(draft)).toBe(true)
    // The picker names the format as schema.org does, whatever short name the profile gives it.
    const named = expectation({ shapes: { MediaObject: shape('File', [propertyRule({ valueName: 'mimeType', propertyUri: 'http://schema.org/encodingFormat', obligation: 'MUST' })]) } })
    expect(asked(draft, named)).toBe(true)
    expect(asked(addValue(draft, 's3://bucket/one.csv', 'encodingFormat', { kind: 'text', value: 'text/csv' }), named)).toBe(false)
  })

  it('leaves a linked file to its own checks', () => {
    // A profile that describes the root must not ask a folder for the same rows.
    const profile = expectation({ root: shape('Root dataset', [propertyRule({ valueName: 'identifier' })]) })
    const draft = addFilePart(seeded(), { id: 's3://bucket/one.csv', name: 'one.csv', type: 'Dataset' })
    const issues = liveIssues(draft, null, profile)

    expect(issues.some((issue) => issue.entityId === 's3://bucket/one.csv' && issue.key.startsWith('profile:')))
      .toBe(false)
  })

  it('names the entry a profile wants the parts list to hold', () => {
    // A required instance is checked against the row, not against a hidden list.
    const profile = expectation({
      contents: [{
        id: 'parts',
        label: 'Has part',
        description: '',
        kind: 'entity' as const,
        propertyUri: 'http://schema.org/hasPart',
        valueName: 'hasPart',
        obligation: 'MUST' as const,
        requiredInstances: [{ name: 'index.html', hint: 'The landing page.' }],
      }],
    })
    const issue = liveIssues(seeded(), null, profile).find((entry) => entry.key.startsWith('contents:'))

    expect(issue).toMatchObject({ severity: 'error', property: 'hasPart' })
    expect(issue?.message).toContain('index.html')
    expect(issue?.message).toContain('The landing page.')
  })

  it('reports a file the dataset cannot reach, as the node would', () => {
    const draft = addEntity(seeded(), { type: 'File', id: 's3://bucket/stray.csv', name: 'stray.csv' }).draft
    const issue = liveIssues(draft).find((entry) => entry.key.startsWith('orphan:'))

    expect(issue).toMatchObject({ severity: 'error', entityId: 's3://bucket/stray.csv' })
    expect(issue?.message).toContain('stray.csv')
  })

  it('warns about a value left empty', () => {
    const draft = addValue(seeded(), './', 'keywords', { kind: 'text', value: '' })

    expect(liveIssues(draft).some((issue) => issue.key.startsWith('empty:'))).toBe(true)
  })
})
