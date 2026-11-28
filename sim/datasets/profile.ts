// The example Profile's artifacts and the Profile check: required Dataset inputs of a mode file.
// The node runs SHACL; the simulation reads the same rules from the mode file the portal writes.
import type { ProfileValidationFinding } from '../../src/lib/api/profileValidation'
import { refIds, rootOf, typesOf, type Crate, type Entity } from './crate'

const REQUIRED = [
  ['name', 'Name', 'Text'],
  ['description', 'Description', 'Text'],
  ['license', 'License', 'URL'],
  ['keywords', 'Keywords', 'Text'],
  ['author', 'Author', 'Person'],
] as const

const MODE = {
  metadata: { name: 'Plant field study', description: 'What a plant field study dataset must describe.', version: '1.0.0' },
  classes: {
    Dataset: {
      definition: 'override',
      inputs: REQUIRED.map(([name, label, type]) => ({ id: `http://schema.org/${name}`, name, label, required: true, multiple: name === 'keywords' || name === 'author', type: [type] })),
    },
  },
}

const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Plant field study',
  type: 'object',
  required: REQUIRED.map(([name]) => name),
}

const SHAPES = `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix schema: <http://schema.org/> .

<#PlantFieldStudy> a sh:NodeShape ;
${REQUIRED.map(([name, label]) => `  sh:property [ sh:path schema:${name} ; sh:minCount 1 ; sh:name "${label}" ]`).join(' ;\n')} .
`

export const PROFILE_TEXTS = {
  html: '<h1>Plant field study</h1><p>A dataset MUST have a name, a description, a license, keywords and an author.</p>',
  schema: JSON.stringify(SCHEMA, null, 2),
  mode: JSON.stringify(MODE, null, 2),
  shapes: SHAPES,
}

interface ModeInput {
  id?: string
  name?: string
  label?: string
  required?: boolean
}

/** The required Dataset inputs of a Profile crate's mode file; none when it has no readable one. */
export function requiredInputs(profile: Crate): ModeInput[] {
  const mode = profile['@graph'].find((entity) => entity['@id'] === 'mode.json' || (entity.encodingFormat === 'application/json' && /mode/i.test(String(entity.name))))
  if (typeof mode?.text !== 'string') return []
  try {
    const parsed = JSON.parse(mode.text) as { classes?: Record<string, { inputs?: ModeInput[] }> }
    return (parsed.classes?.Dataset?.inputs ?? []).filter((input) => input.required)
  } catch {
    return []
  }
}

/** One violation per required input the root leaves empty, as craqle reports sh:minCount. */
export function profileFindings(crate: Crate, profile: Crate, revision: string): ProfileValidationFinding[] {
  const root = rootOf(crate)
  return requiredInputs(profile)
    .filter((input) => input.name && isEmpty(root, input))
    .map((input) => ({
      code: 'min_count',
      severity: 'violation',
      focus_node: './',
      path: input.id ?? `http://schema.org/${input.name}`,
      rule: 'sh:minCount',
      message: `${input.label ?? input.name} is required by the Profile.`,
      profile_revision: revision,
      completeness: 'complete',
    }))
}

function isEmpty(root: Entity | undefined, input: ModeInput): boolean {
  const short = input.name!
  const value = root?.[short] ?? (input.id ? root?.[input.id] : undefined)
  if (value === undefined || value === null || value === '') return true
  return Array.isArray(value) && value.length === 0
}

/** Whether the root records a process run, the minimum the built-in Process Run Profile asks. */
export function processRunFindings(crate: Crate): ProfileValidationFinding[] {
  const root = rootOf(crate)
  const action = refIds(root?.mentions).map((id) => crate['@graph'].find((entity) => entity['@id'] === id)).find((entity) => typesOf(entity).includes('CreateAction'))
  if (action) return []
  return [{ code: 'min_count', severity: 'violation', focus_node: './', path: 'http://schema.org/mentions', rule: 'sh:minCount', message: 'A process run crate mentions its CreateAction.', profile_revision: 'builtin', completeness: 'complete' }]
}
