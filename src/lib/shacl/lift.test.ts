import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { liftShapes, type LiftResult } from './lift'
import { shapesFromEntityRules } from './projection'
import { normalizeTypeUri, sameSchemaOrgType } from '../profiles/uri'
import type { ProfileEntityRule } from '../profiles/types'

const PREFIXES = [
  '@prefix ex: <http://example.org/> .',
  '@prefix schema: <http://schema.org/> .',
  '@prefix sh: <http://www.w3.org/ns/shacl#> .',
  '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
]

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url)), 'utf8')
}

function lift(name: string): LiftResult {
  return liftShapes(fixture(name))
}

function entityFor(result: LiftResult, type: string): ProfileEntityRule | undefined {
  return result.entities.find((entity) => sameSchemaOrgType(entity.type, type))
}

function ruleFor(entity: ProfileEntityRule | undefined, valueName: string) {
  return entity?.propertyRules.find((rule) => rule.valueName === valueName)
}

// An entity-kind rule whose target types resolve to NO entity rule renders a
// sub-form with no fields of its own. This is the invariant the whole transitive
// resolution exists to hold, so every fixture is checked against it.
function danglingRules(result: LiftResult): string[] {
  const dangling: string[] = []
  for (const entity of result.entities) {
    for (const rule of entity.propertyRules) {
      if (rule.kind !== 'entity') continue
      const targets = rule.entityTypes ?? []
      const resolves = targets.some((target) => entityFor(result, target))
      if (!resolves) dangling.push(`${entity.className}/${rule.valueName} -> ${targets.join(', ') || '(none)'}`)
    }
  }
  return dangling
}

function signature(entities: ProfileEntityRule[]): string {
  return JSON.stringify(
    entities.map((entity) => [
      entity.type,
      entity.className,
      entity.propertyRules.map((rule) => [rule.valueName, rule.kind, rule.obligation, rule.entityTypes ?? []]),
    ]),
  )
}

describe('several rules for one field', () => {
  const rule = (name: string, rest: string) => `ex:${name} a sh:NodeShape ; sh:targetClass schema:Dataset ; sh:property [ sh:path schema:color ; ${rest} ] .`
  const read = (...rests: string[]) => liftShapes([...PREFIXES, ...rests.map((rest, at) => rule(`Rule${at}`, rest))].join('\n'))
  const note = {
    kind: 'partial',
    message: 'Several rules for “Color”. The form follows one of them.',
    scopes: ['Root dataset'],
  }

  it.each([
    ['lengths', 'sh:minLength 2 ; sh:maxLength 5', 'sh:minLength 3 ; sh:maxLength 9'],
    ['ranges', 'sh:minInclusive 1', 'sh:minInclusive 2'],
    ['choices', 'sh:in ( "red" "green" )', 'sh:in ( "green" "blue" )'],
    ['value types', 'sh:datatype xsd:string', 'sh:datatype xsd:date'],
    ['targets', 'sh:class schema:Person', 'sh:class schema:Organization'],
    ['a text and a target', 'sh:datatype xsd:string', 'sh:class schema:Person'],
    ['levels', 'sh:minCount 1', 'sh:minCount 1 ; sh:severity sh:Warning'],
  ])('says once that the form follows one of them: %s', (_name, first, second) => {
    expect(read(first, second).notes).toEqual([note])
    expect(read(second, first).notes).toEqual([note])
  })

  it('says nothing when the rules agree or add to each other', () => {
    for (const rules of [
      ['sh:in ( "red" "green" ) ; sh:minLength 2', 'sh:in ( "green" "red" ) ; sh:minLength 2'],
      ['sh:class schema:Person', 'sh:class <https://schema.org/Person>'],
      ['sh:or ( [ sh:datatype xsd:string ] [ sh:datatype <http://www.w3.org/1999/02/22-rdf-syntax-ns#langString> ] )', 'sh:or ( [ sh:datatype <http://www.w3.org/1999/02/22-rdf-syntax-ns#langString> ] [ sh:datatype xsd:string ] )'],
      ['sh:minCount 1', 'sh:minCount 2 ; sh:severity sh:Violation', 'sh:datatype xsd:string ; sh:maxCount 3', 'sh:maxLength 9'],
    ]) expect(read(...rules).notes).toEqual([])
  })
})

describe('value shapes end the chain', () => {
  it('inlines a literal-only shape', () => {
    // TextValueShape is an sh:or over string and langString: the value itself.
    const result = lift('value-shape.ttl')
    const substance = entityFor(result, 'http://schema.org/ChemicalSubstance')
    expect(ruleFor(substance, 'name')?.kind).toBe('text')
    expect(ruleFor(substance, 'position')?.kind).toBe('integer')
    expect(danglingRules(result)).toEqual([])
  })

  it('gives a literal shape no rule', () => {
    const result = lift('value-shape.ttl')
    expect(result.entities.map((entity) => entity.className)).toEqual(['ChemicalSubstance'])
  })
})

describe('composition through sh:node', () => {
  it('folds the base shape rules in', () => {
    const result = lift('extends-chain.ttl')
    const term = entityFor(result, 'http://schema.org/DefinedTerm')
    expect(term).toBeDefined()
    expect(term?.propertyRules.map((rule) => rule.valueName).sort()).toEqual(['name', 'termCode'])
    expect(ruleFor(entityFor(result, 'http://schema.org/ChemicalSubstance'), 'chemicalRole')?.entityTypes)
      .toEqual(['http://schema.org/DefinedTerm'])
    expect(danglingRules(result)).toEqual([])
  })
})

describe('union target types', () => {
  it('keeps every stated type', () => {
    const result = lift('union-type.ttl')
    const substance = entityFor(result, 'http://schema.org/ChemicalSubstance')
    expect(ruleFor(substance, 'hasBioChemEntityPart')?.entityTypes).toEqual([
      'http://schema.org/BioChemEntity',
      'http://schema.org/Gene',
      'http://schema.org/Protein',
    ])
    expect(ruleFor(substance, 'image')?.entityTypes).toEqual([
      'http://schema.org/ImageObject',
      'http://schema.org/MediaObject',
    ])
    // The first member carries the form; the rest are extra accepted types.
    expect(entityFor(result, 'http://schema.org/BioChemEntity')).toBeDefined()
    expect(entityFor(result, 'http://schema.org/ImageObject')).toBeDefined()
    expect(danglingRules(result)).toEqual([])
  })
})

describe('target bindings', () => {
  it.each(['GrantShape', 'FundingDetails'])('binds %s to the class on its referencing property', (shapeName) => {
    const result = liftShapes(fixture('study-grant.ttl').replaceAll('GrantShape', shapeName))
    expect(result.entities.map((entity) => entity.className)).toEqual(['Dataset', 'Grant'])
    const dataset = entityFor(result, 'http://schema.org/Dataset')
    const grant = entityFor(result, 'http://schema.org/Grant')
    expect(dataset?.propertyRules.map((rule) => rule.valueName).sort())
      .toEqual(['funding', 'measurementTechnique', 'spatialCoverage', 'temporalCoverage'])
    expect(ruleFor(dataset, 'funding')).toMatchObject({
      kind: 'entity', entityTypes: ['http://schema.org/Grant'], obligation: 'MUST',
    })
    expect(ruleFor(dataset, 'funding')?.multipleValues).toBeFalsy()
    expect(grant?.propertyRules.map((rule) => rule.valueName).sort()).toEqual(['funder', 'identifier'])
    expect(ruleFor(grant, 'identifier')).toMatchObject({ obligation: 'MUST' })
    expect(ruleFor(grant, 'identifier')?.multipleValues).toBeFalsy()
    expect(ruleFor(grant, 'funder')).toMatchObject({ kind: 'entity', entityTypes: ['http://schema.org/Organization'] })
  })

  it('merges into the shape they bind', () => {
    const result = lift('target-binding.ttl')
    expect(result.entities.map((entity) => entity.className).sort()).toEqual(['Dataset', 'Profile'])
    expect(entityFor(result, 'http://www.w3.org/ns/dx/prof/Profile')?.propertyRules.map((rule) => rule.valueName))
      .toEqual(['version'])
    expect(danglingRules(result)).toEqual([])
  })
})

describe('diamonds and cycles', () => {
  it('yields one rule per type', () => {
    const result = lift('diamond.ttl')
    expect(result.entities.filter((entity) => entity.className === 'Person')).toHaveLength(1)
    expect(danglingRules(result)).toEqual([])
  })

  it('terminates on mutual references', () => {
    const result = lift('cycle.ttl')
    expect(result.entities.map((entity) => entity.className).sort()).toEqual(['Dataset', 'Organization', 'Person'])
    expect(ruleFor(entityFor(result, 'http://schema.org/Person'), 'knows')?.entityTypes)
      .toEqual(['http://schema.org/Person'])
    expect(danglingRules(result)).toEqual([])
  })
})

// A base lattice: every shape on a level composes every shape on the next one.
// Composition that is not memoized walks width^depth distinct paths through it.
function lattice(width: number, depth: number): string {
  const level = (index: number) => Array.from({ length: width }, (_, node) => `ex:L${index}N${node}`).join(', ')
  const lines = [
    ...PREFIXES,
    `ex:TopShape a sh:NodeShape ; sh:class schema:Person ; sh:node ${level(0)} ;`,
    '    sh:property [ sh:path schema:name ; sh:datatype xsd:string ] .',
  ]
  for (let index = 0; index < depth; index++) {
    for (let node = 0; node < width; node++) {
      const bases = index + 1 < depth ? `sh:node ${level(index + 1)} ;` : ''
      lines.push(`ex:L${index}N${node} a sh:NodeShape ; ${bases}`)
      lines.push(`    sh:property [ sh:path schema:p${index}x${node} ; sh:datatype xsd:string ] .`)
    }
  }
  return lines.join('\n')
}

// One straight composition chain, deeper than the inheritance cap allows.
function deepChain(depth: number): string {
  const lines = [
    ...PREFIXES,
    'ex:TopShape a sh:NodeShape ; sh:class schema:Person ; sh:node ex:D0 ;',
    '    sh:property [ sh:path schema:name ; sh:datatype xsd:string ] .',
  ]
  for (let index = 0; index < depth; index++) {
    const base = index + 1 < depth ? `sh:node ex:D${index + 1} ;` : ''
    lines.push(`ex:D${index} a sh:NodeShape ; ${base}`)
    lines.push(`    sh:property [ sh:path schema:d${index} ; sh:datatype xsd:string ] .`)
  }
  return lines.join('\n')
}

describe('alternative paths', () => {
  it('renders the first member as the field', () => {
    const result = liftShapes([
      ...PREFIXES,
      'ex:DatasetShape a sh:NodeShape ; sh:targetClass schema:Dataset ;',
      '    sh:property [ sh:path [ sh:alternativePath ( schema:author schema:creator ) ] ; sh:minCount 1 ] .',
    ].join('\n'))
    const dataset = entityFor(result, 'http://schema.org/Dataset')
    expect(ruleFor(dataset, 'author')?.obligation).toBe('MUST')
    expect(ruleFor(dataset, 'creator')).toBeUndefined()
    expect(result.notes.some((note) => note.kind === 'partial' && note.message.includes('several paths'))).toBe(true)
  })

  it('still skips a sequence path', () => {
    const result = liftShapes([
      ...PREFIXES,
      'ex:DatasetShape a sh:NodeShape ; sh:targetClass schema:Dataset ;',
      '    sh:property [ sh:path ( schema:author schema:name ) ; sh:minCount 1 ] .',
    ].join('\n'))
    expect(result.notes.some((note) => note.kind === 'no-field')).toBe(true)
  })
})

// Copies of the node's shipped domain/core/src/repository/datacite.ttl and publisher.ttl.
describe('the built-in repository shapes', () => {
  const result = liftShapes([fixture('repository-datacite.ttl'), fixture('repository-publisher.ttl')].join('\n'))
  const dataset = entityFor(result, 'http://schema.org/Dataset')

  it('lifts every required record field onto the root dataset', () => {
    expect(result.entities).toHaveLength(1)
    expect(dataset?.propertyRules.map((rule) => [rule.valueName, rule.kind, rule.obligation])).toEqual([
      ['name', 'text', 'MUST'],
      ['datePublished', 'date', 'MUST'],
      ['author', 'entity', 'MUST'],
      ['license', 'url', 'SHOULD'],
      ['publisher', 'text', 'MUST'],
    ])
  })

  it('keeps the single plain text fields single-valued', () => {
    for (const name of ['name', 'datePublished', 'publisher']) expect(ruleFor(dataset, name)?.multipleValues).toBeFalsy()
  })

  it('points creators at people and organizations', () => {
    expect(ruleFor(dataset, 'author')?.entityTypes).toEqual(['http://schema.org/Person', 'http://schema.org/Organization'])
    expect(result.notes.some((note) => note.message.includes('taken from the shape name'))).toBe(false)
  })
})

describe('wide base lattices', () => {
  it('composes each shape once', { timeout: 10_000 }, () => {
    // Without memoization this walks 4^12 paths, which hangs the tab.
    const result = liftShapes(lattice(4, 12))
    const person = entityFor(result, 'http://schema.org/Person')
    expect(person?.propertyRules).toHaveLength(4 * 12 + 1)
    expect(ruleFor(person, 'p11x3')).toBeDefined()
  })
})

describe('the inheritance depth cap', () => {
  it('reports where it cut', () => {
    const result = liftShapes(deepChain(40))
    const person = entityFor(result, 'http://schema.org/Person')
    expect(ruleFor(person, 'd0')).toBeDefined()
    expect(ruleFor(person, 'd39')).toBeUndefined()
    const capped = result.notes.find((note) => note.message.includes('levels deep'))
    expect(capped?.kind).toBe('partial')
    expect(capped?.scopes).toEqual(['http://example.org/D32'])
  })
})

describe('inherited sh:class', () => {
  it('reaches through the whole chain', () => {
    const result = lift('class-chain.ttl')
    expect(result.entities.map((entity) => entity.className).sort()).toEqual(['Dataset', 'Person'])
    const person = entityFor(result, 'http://schema.org/Person')
    expect(person?.propertyRules.map((rule) => rule.valueName).sort()).toEqual(['email', 'jobTitle', 'name'])
    expect(ruleFor(entityFor(result, 'http://schema.org/Dataset'), 'author')?.entityTypes)
      .toEqual(['http://schema.org/Person'])
    expect(danglingRules(result)).toEqual([])
  })
})

describe('the ChemicalSubstance binding', () => {
  const result = lift('chemical-substance.shacl.ttl')

  it('resolves the whole shape graph', () => {
    expect(result.shapeCount).toBe(12)
    expect(result.entities).toHaveLength(9)
    expect(result.fieldCount).toBe(28)
    expect(result.entities.map((entity) => entity.className)).toEqual([
      'Dataset',
      'InCrateEntity',
      'DefinedTerm',
      'PropertyValue',
      'BioChemEntity',
      'ImageObject',
      'Profile',
      'ResourceDescriptor',
      'ChemicalSubstance',
    ])
  })

  it('leaves no reference without a form', () => {
    expect(danglingRules(result)).toEqual([])
  })

  it('round trips a URL rule that accepts a link or a string', () => {
    const entity: ProfileEntityRule = {
      id: 'dataset', label: 'Dataset', description: '', type: 'http://schema.org/Dataset', className: 'Dataset',
      propertyRules: [{
        id: 'license', label: 'License', description: 'License URL.', kind: 'url',
        propertyUri: 'http://schema.org/license', valueName: 'license', obligation: 'MUST',
      }],
    }
    const turtle = shapesFromEntityRules({ slug: 'fixture', name: 'Fixture' }, [entity])
    expect(turtle).toContain('sh:or ( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ] )')

    const license = ruleFor(entityFor(liftShapes(turtle), 'http://schema.org/Dataset'), 'license')
    expect(license?.kind).toBe('url')
    expect(license?.pattern).toBeUndefined()
  })

  it('reads a numeric range without a datatype as a number', () => {
    // A text rule would emit xsd:string beside sh:minInclusive and refuse every value.
    const turtle = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix schema: <https://schema.org/> .
      <https://example.org/GeoShape> a sh:NodeShape ;
        sh:targetClass schema:GeoCoordinates ;
        sh:property [ sh:path schema:latitude ; sh:minCount 1 ; sh:minInclusive -90 ; sh:maxInclusive 90 ] .
    `
    const geo = entityFor(liftShapes(turtle), 'http://schema.org/GeoCoordinates')
    const latitude = ruleFor(geo, 'latitude')

    expect(latitude?.kind).toBe('number')
    expect(latitude).toMatchObject({ minValue: -90, maxValue: 90, obligation: 'MUST' })
  })

  it('reads literal properties as text', () => {
    const substance = entityFor(result, 'http://schema.org/ChemicalSubstance')
    expect(ruleFor(substance, 'name')?.kind).toBe('text')
    expect(ruleFor(substance, 'description')?.kind).toBe('longtext')
    expect(ruleFor(substance, 'alternateName')?.kind).toBe('text')
    expect(ruleFor(substance, 'identifier')?.kind).toBe('text')
  })

  it('mints a type outside the parse base', () => {
    // The file resolves its own prefix against the crate base IRI; an arcp type
    // would travel into the exported profile as a class of nothing.
    const minted = entityFor(result, 'https://w3id.org/aruna/profiles/imported#InCrateEntity')
    expect(minted).toBeDefined()
    expect(result.entities.every((entity) => !entity.type.startsWith('arcp:'))).toBe(true)
  })

  it('keeps every rule saveable', () => {
    // Both blocking builder gates: no empty entity, no repeated class name.
    const names = result.entities.map((entity) => entity.className)
    expect(new Set(names).size).toBe(names.length)
    expect(result.entities.every((entity) => entity.propertyRules.length > 0)).toBe(true)
  })
})

describe('projection round trip', () => {
  // The SHACL form of an entity reference that allows external reuse cannot
  // state its target type (an untyped IRI would fail the class check), so a
  // bare-Turtle re-import loses those types once. mode.json is the lossless
  // channel for a saved profile. Pinned here so the loss stays where it is:
  // it must happen in the FIRST generation and never grow after it.
  const names = [
    'value-shape.ttl',
    'extends-chain.ttl',
    'union-type.ttl',
    'target-binding.ttl',
    'diamond.ttl',
    'cycle.ttl',
    'chemical-substance.shacl.ttl',
  ]

  for (const name of names) {
    it(`reaches a fixed point for ${name}`, () => {
      const first = liftShapes(fixture(name))
      const second = liftShapes(shapesFromEntityRules({ slug: 'fixture', name: 'Fixture' }, first.entities))
      const third = liftShapes(shapesFromEntityRules({ slug: 'fixture', name: 'Fixture' }, second.entities))
      expect(signature(second.entities)).toBe(signature(third.entities))
      // The entity SET itself never degrades, only the reuse-allowing targets.
      expect(second.entities.map((entity) => entity.type).sort()).toEqual(first.entities.map((entity) => entity.type).sort())
      expect(danglingRules(third)).toEqual(danglingRules(second))
    })
  }
})

describe('entity references without sh:node', () => {
  const entities: ProfileEntityRule[] = [
    {
      id: 'dataset',
      label: 'Dataset',
      description: '',
      type: 'http://schema.org/Dataset',
      className: 'Dataset',
      propertyRules: [{
        id: 'about',
        label: 'About',
        description: '',
        kind: 'entity',
        propertyUri: 'http://schema.org/about',
        valueName: 'about',
        obligation: 'MUST',
        entityTypes: ['http://schema.org/Person'],
      }],
    },
    {
      id: 'person',
      label: 'Person',
      description: '',
      type: 'http://schema.org/Person',
      className: 'Person',
      propertyRules: [{
        id: 'name',
        label: 'Name',
        description: '',
        kind: 'text',
        propertyUri: 'http://schema.org/name',
        valueName: 'name',
        obligation: 'SHOULD',
      }],
    },
  ]
  const turtle = shapesFromEntityRules({ slug: 'fixture', name: 'Fixture' }, entities)

  it('lifts the reference and the target form', () => {
    const result = liftShapes(turtle)

    expect(turtle).not.toContain('sh:node ')
    expect(ruleFor(entityFor(result, 'http://schema.org/Dataset'), 'about')?.entityTypes).toEqual(['http://schema.org/Person'])
    expect(ruleFor(entityFor(result, 'http://schema.org/Person'), 'name')?.obligation).toBe('SHOULD')
    expect(danglingRules(result)).toEqual([])
  })

  it('lifts a stored sh:node profile the same', () => {
    // Profiles saved before the change still name the target shape.
    const stored = turtle.replace(
      'sh:class schema:Person',
      'sh:class schema:Person ;\n  sh:node <https://w3id.org/aruna/profiles/fixture#shape-Person>',
    )

    expect(stored).toContain('sh:node ')
    expect(signature(liftShapes(stored).entities)).toBe(signature(liftShapes(turtle).entities))
  })
})

describe('type URI normalization', () => {
  it('passes a minted type through', () => {
    // Load bearing: lift mints types under schemes the projection must emit
    // verbatim. Prefixing schema.org onto them corrupts every export.
    expect(normalizeTypeUri('https://w3id.org/aruna/profiles/imported#InCrateEntity'))
      .toBe('https://w3id.org/aruna/profiles/imported#InCrateEntity')
    expect(normalizeTypeUri('arcp://name,aruna-portal/crate/#InCrateEntity'))
      .toBe('arcp://name,aruna-portal/crate/#InCrateEntity')
    expect(normalizeTypeUri('urn:example:Specimen')).toBe('urn:example:Specimen')
    expect(normalizeTypeUri('Dataset')).toBe('http://schema.org/Dataset')
    expect(normalizeTypeUri('Person')).toBe('http://schema.org/Person')
    expect(normalizeTypeUri('')).toBe('')
  })
})

describe('a list of allowed URLs', () => {
  it('comes back as the choice it was, from the rules the portal writes', () => {
    const urls = ['https://example.org/by/4.0/', 'https://example.org/cc0/1.0/']
    const root: ProfileEntityRule = { id: 'dataset', label: 'Root dataset', description: '', type: 'http://schema.org/Dataset', className: 'Dataset', propertyRules: [
      { id: 'license', label: 'License', description: '', kind: 'select-url', propertyUri: 'http://schema.org/license', valueName: 'license', obligation: 'MUST', valueOptions: urls },
    ] }
    const result = liftShapes(shapesFromEntityRules({ slug: 'example', name: 'Example' }, [root]))

    expect(ruleFor(entityFor(result, 'http://schema.org/Dataset'), 'license')).toMatchObject({ kind: 'select-url', valueOptions: urls })
    expect(result.notes).toEqual([])
  })

  it('stays the choice when the rule also says that a link or a text is allowed', () => {
    const result = liftShapes([...PREFIXES, `ex:Root a sh:NodeShape ; sh:targetClass schema:Dataset ; sh:property [ sh:path schema:license ;
      sh:or ( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ] ) ; sh:in ( "https://example.org/cc0/1.0/" <https://example.org/cc0/1.0/> ) ] .`].join('\n'))

    expect(ruleFor(entityFor(result, 'http://schema.org/Dataset'), 'license')).toMatchObject({ kind: 'select-url', valueOptions: ['https://example.org/cc0/1.0/'] })
  })
})
