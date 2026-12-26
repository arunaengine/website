import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildProfileCrate,
  updateProfileCrate,
  extractProfileSchema,
  extractShapesTexts,
  missingShapesArtifacts,
  parseProfileCrate,
  parseProfileCrateForControls,
  resolveProfileArtifacts,
} from './rocrate'
import { liftShapes } from '../shacl/lift'
import { controlsFromRules } from './controls'
import { isDatasetType } from './uri'

describe('private profile artifact context', () => {
  it('keeps a custom text rule from hiding the embedded SHACL artifact', () => {
    const propertyUri = 'https://example.org/study/text'
    const lifted = liftShapes(`
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix schema: <https://schema.org/> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <https://example.org/Shape> a sh:NodeShape ;
        sh:targetClass schema:Dataset ;
        sh:property [ sh:path <${propertyUri}> ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ] .
    `)
    const profile = buildProfileCrate({
      slug: 'text-profile', name: 'Text profile', description: 'Custom text rule', version: '1.0',
      datePublished: '2026-09-09', license: 'https://creativecommons.org/licenses/by/4.0/',
      entityRules: lifted.entities,
    })
    const parsed = parseProfileCrate(profile)

    expect(profile['@context']).toBe('https://w3id.org/ro/crate/1.2/context')
    expect(parsed.contextTerms?.text).toBe(propertyUri)
    expect(parsed.datasetPropertyRules[0]).toMatchObject({ valueName: 'text', propertyUri, obligation: 'MUST' })
    expect(parsed.shapesText).toContain(propertyUri)
    expect(missingShapesArtifacts(profile)).toEqual([])
  })

  it.each(['http://schema.org/text', 'https://schema.org/text'])('reads repaired artifacts exported with %s', async (predicate) => {
    const profile = buildProfileCrate({
      slug: 'repaired', name: 'Repaired profile', description: 'Qualified artifact text', version: '1.0',
      datePublished: '2026-09-09', license: 'https://creativecommons.org/licenses/by/4.0/',
      entityRules: liftShapes(fixture('class-chain.ttl')).entities,
    })
    const exported = structuredClone(profile)
    exported['@context'] = [profile['@context'], { text: 'https://example.org/study/text' }]
    for (const entity of exported['@graph'] as Record<string, unknown>[]) {
      if (typeof entity.text !== 'string') continue
      entity[predicate] = entity.text
      delete entity.text
    }
    const { asked, fetch } = server({})

    expect(await resolveProfileArtifacts(exported, fetch, CRATE_URL)).toBe(exported)
    expect(asked).toEqual([])
    expect(parseProfileCrate(exported).entityRules).toEqual(parseProfileCrate(profile).entityRules)
    expect(extractProfileSchema(exported)).toEqual(extractProfileSchema(profile))
    expect(extractShapesTexts(exported)).toEqual(extractShapesTexts(profile))
    expect(missingShapesArtifacts(exported)).toEqual([])
  })
})

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../shacl/__fixtures__/${name}`, import.meta.url)), 'utf8')
}

const CRATE_URL = 'https://example.org/crates/chemical-substance/ro-crate-metadata.json'

function crate(): unknown {
  return JSON.parse(fixture('chemical-substance-profile-crate.json'))
}

const shapes = () => fixture('chemical-substance.shacl.ttl')

// Serves the crate's own relative artifact paths; anything else is a miss, so a
// test can prove the resolver asked for the right file.
function server(available: Record<string, string>) {
  const asked: string[] = []
  return {
    asked,
    fetch: async (url: string) => {
      asked.push(url)
      const text = available[url]
      if (text === undefined) throw new Error(`not found: ${url}`)
      return text
    },
  }
}

describe('an externally authored profile crate', () => {
  it('finds the validation-role artifact', async () => {
    // The portal writes the `constraints` role; the DX-PROF vocabulary's own
    // term for the same artifact is `validation`, which real crates use.
    const { fetch } = server({ [`${new URL('constraints/chemical-substance.shacl.ttl', CRATE_URL)}`]: shapes() })
    const resolved = await resolveProfileArtifacts(crate(), fetch, CRATE_URL)
    expect(extractShapesTexts(resolved).shapesText).toContain('sh:NodeShape')
  })

  it('resolves artifacts against the crate url', async () => {
    const { asked, fetch } = server({ [`${new URL('constraints/chemical-substance.shacl.ttl', CRATE_URL)}`]: shapes() })
    await resolveProfileArtifacts(crate(), fetch, CRATE_URL)
    expect(asked).toContain('https://example.org/crates/chemical-substance/constraints/chemical-substance.shacl.ttl')
  })

  it('survives an unreachable side artifact', async () => {
    // A directory crate lists its prose and licence files too; one that will not
    // load must not stop the rules being read.
    const { fetch } = server({ [`${new URL('constraints/chemical-substance.shacl.ttl', CRATE_URL)}`]: shapes() })
    const resolved = await resolveProfileArtifacts(crate(), fetch, CRATE_URL)
    expect(missingShapesArtifacts(resolved)).toEqual([])
  })

  it('gives imported and stored SHACL-only profiles identical controls and additional requirements', async () => {
    const { fetch } = server({ [`${new URL('constraints/chemical-substance.shacl.ttl', CRATE_URL)}`]: shapes() })
    const resolved = await resolveProfileArtifacts(crate(), fetch, CRATE_URL)
    const parsed = parseProfileCrate(resolved)
    expect(parsed.name).toContain('ChemicalSubstance')
    // The crate carries no Describo mode file, so its rules live in the shapes.
    expect(parsed.entityRules).toHaveLength(0)
    const imported = liftShapes(parsed.shapesText ?? '')
    const stored = await parseProfileCrateForControls(resolved)
    const importedDatasetRules = imported.entities.find((entity) => isDatasetType(entity.type))?.propertyRules ?? []

    expect(imported.entities).toHaveLength(9)
    expect(imported.fieldCount).toBe(28)
    expect(stored.entityRules).toEqual(imported.entities)
    expect(controlsFromRules(stored.datasetPropertyRules, stored.entityRules)).toEqual(
      controlsFromRules(importedDatasetRules, imported.entities),
    )
    expect(stored.liftNotes).toEqual(imported.notes)
    expect(stored.liftNotes.length).toBeGreaterThan(0)
    expect(parsed.shapesText).toBe(shapes())
    expect(parsed.customShapesText).toBeUndefined()
  })

  it('keeps the source of a stored profile whose rules are not all controls through an edit', async () => {
    const source = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix schema: <http://schema.org/> .
      <https://example.org/Shape> a sh:NodeShape ;
        sh:targetClass schema:Dataset ;
        sh:property [ sh:path schema:name ; sh:minCount 1 ] ;
        sh:property [ sh:path ( schema:author schema:email ) ; sh:minCount 1 ] .
    `
    const basics = { slug: 'authored', name: 'Authored', description: 'SHACL only', version: '1.0', datePublished: '2026-12-01', license: 'https://example.org/license' }
    const stored = buildProfileCrate({ ...basics, entityRules: [] })
    // The crate of another tool in the same slot: its shapes, and no mode file.
    const graph = (stored['@graph'] as Record<string, unknown>[]).filter((entry) => !['mode.json', '#mode-resource'].includes(String(entry['@id'])))
    graph.find((entry) => entry['@id'] === 'shapes.ttl')!.text = source
    stored['@graph'] = graph

    const opened = await parseProfileCrateForControls(stored)
    expect(opened.liftNotes.length).toBeGreaterThan(0)
    const save = (parsed: typeof opened, crate: Record<string, unknown>) => updateProfileCrate(crate, buildProfileCrate({
      ...basics, entityRules: parsed.entityRules, importedMode: parsed.mode, customShapesText: parsed.customShapesText,
    }))
    const saved = save(opened, stored)
    expect(extractShapesTexts(saved).customShapesText).toBe(source)

    // The next edit keeps it once, not once more.
    const again = save(await parseProfileCrateForControls(saved), saved)
    expect(extractShapesTexts(again)).toEqual(extractShapesTexts(saved))
  })

  it('keeps every Turtle file of a profile, as Aruna checks against all of them', async () => {
    const shape = (name: string) => `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix schema: <http://schema.org/> .
      <https://example.org/${name}> a sh:NodeShape ; sh:targetClass schema:Dataset ;
        sh:property [ sh:path schema:${name} ; sh:minCount 1 ] .
    `
    const file = (id: string, encodingFormat: unknown, text: string) => ({ '@id': id, '@type': 'File', encodingFormat, text })
    const authored = {
      '@context': 'https://w3id.org/ro/crate/1.2/context',
      '@graph': [
        { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' } },
        { '@id': './', '@type': 'Dataset', name: 'Two files' },
        file('first.ttl', 'text/turtle', shape('name')),
        file('second.ttl', ['Text/Turtle; charset=utf-8', { '@id': 'https://www.nationalarchives.gov.uk/PRONOM/fmt/874' }], shape('license')),
      ],
    }
    const parsed = await parseProfileCrateForControls(authored)
    expect(parsed.datasetPropertyRules.map((rule) => rule.valueName).sort()).toEqual(['license', 'name'])
    expect(parsed.shapesText).toContain('example.org/name')
    expect(parsed.shapesText).toContain('example.org/license')

    // Beside the portal's own rules another file stays attached, whichever comes first.
    const basics = { slug: 'own', name: 'Own', description: 'Portal rules', version: '1.0', datePublished: '2026-12-01', license: 'https://example.org/license', entityRules: parsed.entityRules }
    const own = buildProfileCrate(basics)
    const extra = file('extra.ttl', 'text/turtle', shape('publisher'))
    const crateOf = (graph: unknown[]) => ({ ...own, '@graph': graph })
    for (const graph of [[extra, ...own['@graph'] as unknown[]], [...own['@graph'] as unknown[], extra]]) {
      expect(parseProfileCrate(crateOf(graph))).toMatchObject({ shapesText: parseProfileCrate(own).shapesText, customShapesText: extra.text })
    }
    const saved = updateProfileCrate(crateOf([...own['@graph'] as unknown[], extra]), buildProfileCrate({ ...basics, customShapesText: extra.text }))
    expect(parseProfileCrate(saved).customShapesText).toBe(extra.text)

    // Fields that became controls keep no second copy, which would hold a changed one to its old rule.
    expect(parsed.customShapesText).toBeUndefined()
    // Two files can restrict one field in different ways, which a single control cannot hold, so both stay attached.
    const colours = (name: string, list: string) => shape(name).replaceAll(`schema:${name}`, 'schema:color').replace('sh:minCount 1', `sh:in ( ${list} )`)
    const graph = authored['@graph'].map((entry) => ('text' in entry ? { ...entry, text: entry['@id'] === 'first.ttl' ? colours('warm', '"red" "green"') : colours('cold', '"green" "blue"') } : entry))
    const both = await parseProfileCrateForControls({ ...authored, '@graph': graph })
    expect(both.customShapesText).toContain('<https://example.org/warm>')
    expect(both.customShapesText).toContain('<https://example.org/cold>')
  })

  it('names the file it cannot reach', async () => {
    // Uploaded as a single ro-crate-metadata.json there is no base to resolve
    // the relative artifact path against, so the import must say which file.
    const { fetch } = server({})
    const resolved = await resolveProfileArtifacts(crate(), fetch)
    expect(extractShapesTexts(resolved).shapesText).toBeUndefined()
    expect(missingShapesArtifacts(resolved)).toEqual(['constraints/chemical-substance.shacl.ttl'])
  })
})

describe('a public profile crate', () => {
  it('keeps the shapes text next to the external copy', () => {
    const basics = {
      slug: 'public', name: 'Public profile', description: 'External artifacts', version: '1.0',
      datePublished: '2026-09-13', license: 'https://creativecommons.org/licenses/by/4.0/',
      entityRules: liftShapes(fixture('class-chain.ttl')).entities,
    }
    const external = (name: string) => ({
      id: `https://w3id.org/aruna/data/${name}`,
      contentUrl: `https://s3.example.test/profiles-group/profiles/public/${name}`,
      contentSize: 1,
      sha256: 'a'.repeat(64),
    })
    const embedded = buildProfileCrate(basics)
    const published = buildProfileCrate({
      ...basics,
      externalArtifacts: {
        html: external('profile.html'), schema: external('schema.json'),
        mode: external('mode.json'), shapes: external('shapes.ttl'),
      },
    })
    const entities = published['@graph'] as Record<string, unknown>[]
    const shapes = entities.find((entity) => entity['@id'] === external('shapes.ttl').id)
    const mode = entities.find((entity) => entity['@id'] === external('mode.json').id)

    expect(shapes).toMatchObject({ contentUrl: external('shapes.ttl').contentUrl })
    expect(typeof shapes?.text).toBe('string')
    expect(mode?.text).toBeUndefined()
    expect(extractShapesTexts(published)).toEqual(extractShapesTexts(embedded))
    expect(missingShapesArtifacts(published)).toEqual([])
  })
})

describe('preserving an edited profile crate', () => {
  const input = {
    slug: 'example', name: 'Profile', description: 'Description', version: '1.0',
    datePublished: '2026-09-01', license: 'https://example.org/license', entityRules: [],
  }
  const role = 'http://www.w3.org/ns/dx/prof/hasArtifact'
  const external = (name: string) => ({
    id: `https://w3id.org/aruna/data/${name}`, contentUrl: `https://example.org/${name}`,
    contentSize: 10, sha256: 'a'.repeat(64),
  })

  it('keeps the root identity and links after backend identifier expansion', () => {
    const generated = buildProfileCrate(input)
    const original = JSON.parse(JSON.stringify(generated).replaceAll('"./"', '"https://example.org/profile/"'))
    const result = updateProfileCrate(original, buildProfileCrate({ ...input, name: 'Edited' }))
    const entries = result['@graph'] as Record<string, unknown>[]
    expect(entries.filter((entry) => entry['@id'] === 'https://example.org/profile/')).toHaveLength(1)
    expect(entries.some((entry) => entry['@id'] === './')).toBe(false)
    expect(entries.find((entry) => entry['@id'] === 'profile.html')?.about).toEqual({ '@id': 'https://example.org/profile/' })
    expect(entries.find((entry) => entry['@id'] === 'https://example.org/profile/')?.name).toBe('Edited')
  })

  it('replaces public artifact identities without retaining stale text or losing custom attributes', () => {
    const original = buildProfileCrate(input)
    const originalEntries = original['@graph'] as Record<string, unknown>[]
    originalEntries.find((entry) => entry['@id'] === 'mode.json')!['https://example.org/note'] = { keep: true }
    const generated = buildProfileCrate({ ...input, name: 'Edited', externalArtifacts: {
      html: external('html'), schema: external('schema'), mode: external('mode'), shapes: external('shapes'),
    } })
    const result = updateProfileCrate(original, generated)
    const entries = result['@graph'] as Record<string, unknown>[]
    expect(entries.find((entry) => entry['@id'] === '#mode-resource')?.[role]).toEqual({ '@id': external('mode').id })
    expect(entries.find((entry) => entry['@id'] === external('mode').id)).toMatchObject({
      contentUrl: external('mode').contentUrl, 'https://example.org/note': { keep: true },
    })
    expect(entries.find((entry) => entry['@id'] === external('mode').id)).not.toHaveProperty('text')
    expect(entries.some((entry) => entry['@id'] === 'mode.json')).toBe(false)
    expect(entries.find((entry) => entry['@id'] === external('shapes').id)?.text).toBeTypeOf('string')
  })

  it('preserves custom artifact collisions and references to previous generated artifacts', () => {
    const original = buildProfileCrate(input)
    const entries = original['@graph'] as Record<string, unknown>[]
    const descriptor = entries.find((entry) => entry['@id'] === '#mode-resource')!
    descriptor['@id'] = '#imported-mode'
    const customMode = structuredClone(entries.find((entry) => entry['@id'] === 'mode.json')!)
    entries.push({ '@id': '#annotation', about: { '@id': 'profile.html' }, 'https://example.org/note': 'keep' })
    const generated = buildProfileCrate({ ...input, externalArtifacts: {
      html: external('html'), schema: external('schema'), mode: external('mode'), shapes: external('shapes'),
    } })
    const result = updateProfileCrate(original, generated)['@graph'] as Record<string, unknown>[]
    expect(result).toContainEqual(customMode)
    expect(result).toContainEqual(entries.find((entry) => entry['@id'] === 'profile.html'))
    expect(result).toContainEqual(entries.find((entry) => entry['@id'] === '#annotation'))
    expect(result.find((entry) => entry['@id'] === './')?.hasPart).toEqual(expect.arrayContaining([{ '@id': 'profile.html' }]))
  })

  it('reuses generated slots across repeated saves when imported names collide', () => {
    const original = buildProfileCrate(input)
    const entries = original['@graph'] as Record<string, unknown>[]
    entries.find((entry) => entry['@id'] === '#mode-resource')!['@type'] = 'CreativeWork'
    const customMode = structuredClone(entries.find((entry) => entry['@id'] === 'mode.json')!)
    const first = updateProfileCrate(original, buildProfileCrate({ ...input, name: 'First' }))
    const second = updateProfileCrate(first, buildProfileCrate({ ...input, name: 'Second' }))
    const saved = second['@graph'] as Record<string, unknown>[]
    expect(saved).toHaveLength((first['@graph'] as unknown[]).length)
    expect(saved).toContainEqual(customMode)
    expect(saved.find((entry) => entry['@id'] === '#mode-resource-2')?.[role]).toEqual({ '@id': 'mode.json-2' })
    expect(String(saved.find((entry) => entry['@id'] === 'mode.json-2')?.text)).toContain('Second')
    expect(parseProfileCrate(second).mode?.metadata?.name).toBe('Second')
  })

  it('removes stale external artifact fields when a public profile becomes embedded', () => {
    const original = buildProfileCrate({ ...input, externalArtifacts: {
      html: external('html'), schema: external('schema'), mode: external('mode'), shapes: external('shapes'),
    } })
    const result = updateProfileCrate(original, buildProfileCrate({ ...input, name: 'Embedded' }))
    const entries = result['@graph'] as Record<string, unknown>[]
    const mode = entries.find((entry) => entry['@id'] === 'mode.json')!
    expect(mode.text).toBeTypeOf('string')
    for (const key of ['contentUrl', 'contentSize', 'sha256']) expect(mode).not.toHaveProperty(key)
    expect(entries.find((entry) => entry['@id'] === '#mode-resource')?.[role]).toEqual({ '@id': 'mode.json' })
    expect(parseProfileCrate(result).mode?.metadata?.name).toBe('Embedded')
    expect(new Set(entries.map((entry) => entry['@id'])).size).toBe(entries.length)
  })

  it.each(['crate', 'artifact'])('preserves a text term shadowed by the %s context', (scope) => {
    const original = buildProfileCrate(input)
    const context = { text: 'https://example.org/custom/text' }
    if (scope === 'crate') original['@context'] = [original['@context'], context]
    for (const entry of original['@graph'] as Record<string, unknown>[]) {
      if (!('text' in entry)) continue
      if (scope === 'artifact') entry['@context'] = context
      entry['http://schema.org/text'] = entry.text
      entry.text = 'unmodeled custom value'
    }
    const result = updateProfileCrate(original, buildProfileCrate({ ...input, name: 'Edited' }))
    const entries = result['@graph'] as Record<string, unknown>[]
    expect(entries.find((entry) => entry['@id'] === 'profile.html')).toMatchObject({
      text: 'unmodeled custom value', 'http://schema.org/text': expect.stringContaining('Edited'),
    })
    expect(extractShapesTexts(result).shapesText).toBeDefined()
    expect(parseProfileCrate(result).mode?.metadata?.name).toBe('Edited')
  })

  it('refuses a malformed original rather than replacing it with a generated subset', () => {
    expect(() => updateProfileCrate({}, buildProfileCrate(input))).toThrow('original profile could not be read')
  })
})
