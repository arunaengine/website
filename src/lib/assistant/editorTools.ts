// Tools that act on the dataset editor's live draft. They are offered only
// while the editor is open, they never persist anything, and the user still
// presses Save. A delete is critical: it asks first unless the access mode is Full.
import { failedWith, quoted } from './untrusted'
import { jsonSchema, tool, type JSONSchema7, type ToolSet } from 'ai'
import {
  addEntity,
  draftValues,
  findEntity,
  findSimilarEntity,
  keptValues,
  liveIssues,
  partIds,
  removeEntity,
  renameEntity,
  rootEntity,
  rootId,
  setProperty,
  setTypes,
  VALUE_PRESETS,
  type CrateDraft,
  type DraftEntity,
  type DraftValue,
  type ProfileExpectation,
} from '@/lib/crate/editor'
import { PROFILE_SCOPE_REASON } from '@/lib/profiles/assignable'
import type { ProfileObligation, ProfilePropertyRule, ProfileValueKind } from '@/lib/profiles/types'
import type { VocabIndex } from '@/lib/profiles/vocabulary'
import type { DraftContext } from './prompt'
import { fetchOrcidRecord } from '@/lib/lookup/orcid'
import { fetchRorRecord } from '@/lib/lookup/ror'
import { stableJson } from '@/lib/utils'
import { denied, type ApprovalGate } from './types'

/** A realm profile by its slug `id` and stored `document_id`; built-in ones have no document. */
export interface ProfileChoice {
  id: string
  document_id: string
  name: string
  /** Whether a dataset of the draft's group may declare it. */
  assignable: boolean
}

/** The declared profile once its rules are loaded and the rows it asks for are seeded. */
export interface AppliedProfile {
  profile_id: string
  document_id?: string
  name?: string
  seeded_root_fields: string[]
  rules: ProfileField[]
  error?: string
}

/** One profile with its rules, as its stored crate describes them. */
export interface ProfileDetails {
  id: string
  document_id: string
  name: string
  description: string
  conforms_to_iri: string
  assignable: boolean
  entity_rules: unknown[]
  dataset_property_rules: unknown[]
  mode: unknown
  error?: string
}

export interface DatasetLocation {
  group_id?: string
  path?: string
  visibility?: 'public' | 'group'
}

/** What the editor view lends the assistant; nothing reaches into the view. */
export interface EditorBridge {
  draft: () => CrateDraft
  update: (next: CrateDraft) => Failure | void
  /** How often a load or an import put another draft in place of this one; edits do not count. */
  replaced: () => number
  /** What the system prompt says about the open draft. */
  summary: () => DraftContext
  profiles: () => ProfileChoice[]
  /** The profile rules on this entity; `types` describes one not created yet. */
  rules: (entityId: string, types?: string[]) => ProfilePropertyRule[]
  /** Resolves once the profile's rules are loaded and its rows are seeded. */
  applyProfile: (profileId: string) => Promise<AppliedProfile | Failure>
  /** Reads a profile by `id` or `document_id`; the declared one when none is named. */
  readProfile: (profileRef?: string) => Promise<ProfileDetails | Failure>
  /** Moves the draft; a stored dataset keeps its group and path. */
  setLocation: (location: DatasetLocation) => Promise<DatasetLocation | Failure>
  /** What the editor's own live checks use beside the draft. */
  advisory: () => { vocab: VocabIndex | null; expectation: ProfileExpectation | null }
  validate: () => Promise<unknown>
}

export interface Failure {
  error: string
}

const NO_ENTITY = (id: string): Failure => ({ error: `No entity ${quoted(id)} in this draft.` })

const STALE_READ =
  'Read the entity again before editing it: it was never read in this chat, or it changed since.'

function schema<INPUT>(properties: Record<string, unknown>, required: string[] = []) {
  return jsonSchema<INPUT>({ type: 'object', properties, required } as JSONSchema7)
}

const STRING = { type: 'string' } as const
const ANY_MAP = { type: 'object', additionalProperties: true } as const

function jsonValue(value: DraftValue): unknown {
  if (value.kind === 'reference') return { '@id': value.value }
  if (value.kind === 'boolean') return value.value === 'true'
  if (value.kind === 'number') return Number(value.value)
  return value.value
}

function entityJson(entity: DraftEntity): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const [property, list] of Object.entries(entity.properties)) {
    const encoded = [...keptValues(entity, property), ...list.map(jsonValue)]
    properties[property] = encoded.length === 1 ? encoded[0] : encoded
  }
  return { '@id': entity.id, '@type': entity.types, ...entity.extra, ...properties }
}

/** What the editor's own row offers for a property: its rule and its options. */
export interface ProfileField {
  property: string
  obligation?: ProfileObligation
  kind?: ProfileValueKind
  options?: string[] | Array<{ value: string; label: string }>
  description?: string
}

function presetsFor(property: string): Array<{ value: string; label: string }> | undefined {
  const presets = VALUE_PRESETS[property]
  return presets ? presets.map((preset) => ({ ...preset })) : undefined
}

function optionsOf(rule: ProfilePropertyRule): ProfileField['options'] {
  if (rule.kind === 'enum' && rule.enumOptions?.length) return [...rule.enumOptions]
  return presetsFor(rule.valueName)
}

/** The rules and the fixed choices behind the rows of one entity. */
export function fieldsOf(entity: DraftEntity, rules: ProfilePropertyRule[]): ProfileField[] {
  const fields: ProfileField[] = rules.map((rule) => {
    const options = optionsOf(rule)
    return {
      property: rule.valueName,
      obligation: rule.obligation,
      kind: rule.kind,
      ...(options ? { options } : {}),
      ...(rule.description ? { description: rule.description } : {}),
    }
  })
  for (const property of Object.keys(entity.properties)) {
    const options = fields.some((field) => field.property === property) ? undefined : presetsFor(property)
    if (options) fields.push({ property, options })
  }
  return fields
}

function sameText(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

function isFailure(value: unknown): value is Failure {
  return typeof value === 'object' && value !== null && 'error' in value
}

// MCP names a stored profile `profiles/<slug>`; the editor knows the slug alone.
function profileKey(text: string): string {
  return text.trim().replace(/^profiles\//i, '')
}

/** A profile by its slug, its document id or a unique name. */
function matchProfile(profiles: ProfileChoice[], wanted: string): ProfileChoice | Failure {
  const key = profileKey(wanted)
  const exact = profiles.find((profile) => sameText(profile.id, key) || (profile.document_id && sameText(profile.document_id, key)))
  if (exact) return exact
  const named = profiles.filter((profile) => sameText(profile.name, wanted))
  if (named.length === 1) return named[0]
  if (named.length > 1) {
    const ids = named.map((profile) => quoted(profile.id, 80)).join(', ')
    return { error: `More than one profile is named ${quoted(wanted)}: ${ids}. Name the one you mean by its id.` }
  }
  const known = profiles.map((profile) => `${quoted(profile.id, 80)} (${quoted(profile.name, 80)})`).join(', ')
  return { error: `No profile ${quoted(wanted)} in this realm.${known ? ` Available: ${known}.` : ''}` }
}

/**
 * Maps written values onto the choices the row offers. An enum rule takes one of
 * its options and nothing else; a preset property also accepts a custom value,
 * because its row keeps a free input beside the presets.
 */
function chosenValues(rules: ProfilePropertyRule[], property: string, list: DraftValue[]): DraftValue[] | Failure {
  const rule = rules.find((candidate) => candidate.valueName === property)
  const options = rule?.kind === 'enum' ? rule.enumOptions ?? [] : []
  const presets = presetsFor(property)
  const chosen: DraftValue[] = []
  for (const value of list) {
    if (options.length && value.value.trim()) {
      const option = options.find((candidate) => sameText(candidate, value.value))
      if (!option) {
        const choices = options.map((option) => quoted(option, 80)).join(', ')
        return { error: `${quoted(property)} takes one of these options: ${choices}. Nothing was written.` }
      }
      chosen.push({ ...value, value: option })
      continue
    }
    const preset = presets?.find((candidate) =>
      sameText(candidate.value, value.value) || sameText(candidate.label, value.value))
    chosen.push(preset ? { ...value, value: preset.value } : value)
  }
  return chosen
}

function rows(raw: unknown): DraftValue[] | undefined {
  return draftValues(raw)
}

interface EditInput {
  id: string
  set?: Record<string, unknown>
  push?: Record<string, unknown>
  delete?: string[]
}

/**
 * Builds the editor tool set. The read-before-edit guard lives in the closure,
 * so a new chat session starts with an empty memory of what it has read.
 */
export function editorTools(bridge: EditorBridge, gate: ApprovalGate): ToolSet {
  const seen = new Map<string, string>()

  function remember(entity: DraftEntity) {
    seen.set(entity.id, stableJson(entityJson(entity)))
  }

  function guard(entity: DraftEntity): boolean {
    return seen.get(entity.id) === stableJson(entityJson(entity))
  }

  // Nothing is written before every value passed the rules, so a refused option
  // leaves the whole call without an effect.
  function applyEdit(draft: CrateDraft, input: EditInput): CrateDraft | Failure {
    const rules = bridge.rules(input.id)
    const sets: Array<[string, DraftValue[]]> = []
    const pushes: Array<[string, DraftValue[]]> = []
    for (const [property, value] of Object.entries(input.set ?? {})) {
      const chosen = chosenValues(rules, property, rows(value) ?? [])
      if (isFailure(chosen)) return chosen
      sets.push([property, chosen])
    }
    for (const [property, value] of Object.entries(input.push ?? {})) {
      const chosen = chosenValues(rules, property, rows(value) ?? [])
      if (isFailure(chosen)) return chosen
      pushes.push([property, chosen])
    }
    let next = draft
    for (const [property, list] of sets) next = setProperty(next, input.id, property, list)
    for (const [property, list] of pushes) {
      const existing = findEntity(next, input.id)?.properties[property] ?? []
      next = setProperty(next, input.id, property, [...existing, ...list])
    }
    for (const property of input.delete ?? []) next = setProperty(next, input.id, property, [])
    return next
  }

  /** The entity as JSON-LD, with the rows' rules and options beside it. */
  function entityAnswer(entity: DraftEntity): Record<string, unknown> {
    return { ...entityJson(entity), fields: fieldsOf(entity, bridge.rules(entity.id)) }
  }

  function commit(next: CrateDraft): Failure | null {
    const before = bridge.draft()
    const result = bridge.update(next)
    if (isFailure(result)) return result
    if (bridge.draft() === before && next !== before) return { error: 'The editor did not take the change.' }
    return null
  }

  return {
    read_entity: tool({
      description: 'Reads one entity of the open draft. Required before editing it.',
      inputSchema: schema<{ id: string }>({ id: STRING }, ['id']),
      execute: ({ id }) => {
        const entity = findEntity(bridge.draft(), id)
        if (!entity) return NO_ENTITY(id)
        remember(entity)
        return entityAnswer(entity)
      },
    }),

    edit_entity: tool({
      description:
        'Changes one entity of the open draft: `set` replaces properties, `push` appends values, '
        + '`delete` removes properties. Read the entity first.',
      inputSchema: schema<EditInput>({ id: STRING, set: ANY_MAP, push: ANY_MAP, delete: { type: 'array', items: STRING } }, ['id']),
      execute: (input) => {
        const draft = bridge.draft()
        const entity = findEntity(draft, input.id)
        if (!entity) return NO_ENTITY(input.id)
        if (!guard(entity)) return { error: STALE_READ }
        const next = applyEdit(draft, input)
        if (isFailure(next)) return next
        const failure = commit(next)
        if (failure) return failure
        const updated = findEntity(next, input.id)
        if (updated) remember(updated)
        return updated ? entityAnswer(updated) : NO_ENTITY(input.id)
      },
    }),

    create_entity: tool({
      description:
        'Adds an entity to the open draft, or answers the entity that already carries that type and '
        + 'name. Link it from another entity with edit_entity.',
      inputSchema: schema<{ types: string[]; id?: string; properties?: Record<string, unknown> }>({
        types: { type: 'array', items: STRING },
        id: STRING,
        properties: ANY_MAP,
      }, ['types']),
      execute: (input) => {
        const rules = bridge.rules(input.id ?? '', input.types)
        const properties: Record<string, DraftValue[]> = {}
        for (const [property, value] of Object.entries(input.properties ?? {})) {
          const list = rows(value)
          if (!list) continue
          const chosen = chosenValues(rules, property, list)
          if (isFailure(chosen)) return chosen
          properties[property] = chosen
        }
        const type = input.types[0] ?? 'Thing'
        const name = properties.name?.[0]?.value ?? ''
        // A named entity without an explicit id reuses the match the Add dialog
        // would have offered, so one chat cannot mint two entities for one thing.
        if (!input.id?.trim() && name) {
          const known = findSimilarEntity(bridge.draft(), type, name)
          if (known) {
            remember(known)
            return {
              ...entityAnswer(known),
              note: `reused the existing entity ${known.id} with the same name`,
            }
          }
        }
        const added = addEntity(bridge.draft(), {
          type,
          ...(input.id ? { id: input.id } : {}),
          properties,
        })
        const draft = input.types.length > 1 ? setTypes(added.draft, added.entity.id, input.types) : added.draft
        const entity = findEntity(draft, added.entity.id) ?? added.entity
        const failure = commit(draft)
        if (failure) return failure
        remember(entity)
        return entityAnswer(entity)
      },
    }),

    rename_entity: tool({
      description: 'Renames an entity and rewrites every reference that pointed at the old identifier.',
      inputSchema: schema<{ id: string; new_id: string }>({ id: STRING, new_id: STRING }, ['id', 'new_id']),
      execute: (input) => {
        const draft = bridge.draft()
        if (!findEntity(draft, input.id)) return NO_ENTITY(input.id)
        if (findEntity(draft, input.new_id)) return { error: `${quoted(input.new_id)} is already taken.` }
        const next = renameEntity(draft, input.id, input.new_id)
        const failure = commit(next)
        if (failure) return failure
        seen.delete(input.id)
        const renamed = findEntity(next, input.new_id)
        if (renamed) remember(renamed)
        return { id: input.new_id }
      },
    }),

    delete_entity: tool({
      description: 'Removes an entity from the draft together with every reference to it.',
      inputSchema: schema<{ id: string }>({ id: STRING }, ['id']),
      execute: async ({ id }, { toolCallId }) => {
        const draft = bridge.draft()
        const replaced = bridge.replaced()
        if (!findEntity(draft, id)) return NO_ENTITY(id)
        if (gate.guards()) {
          const approved = await gate.ask({ id: toolCallId, name: 'delete_entity', input: { id } }, true)
          if (!approved) return denied()
        }
        // The draft may have changed, or be another dataset's, since the question was asked.
        const now = bridge.draft()
        if (now.documentId !== draft.documentId || bridge.replaced() !== replaced || !findEntity(now, id)) {
          return { error: `${quoted(id)} was not deleted: the draft was replaced or no longer has it.` }
        }
        const result = removeEntity(now, id)
        const failure = commit(result.draft)
        if (failure) return failure
        seen.delete(id)
        return { deleted: id, references_removed: result.removed }
      },
    }),

    crate_summary: tool({
      description: 'Summarizes the open draft: name, profile, group, path, visibility, entity counts, the types present '
        + 'and the profiles it may declare.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => {
        const draft = bridge.draft()
        const summary = bridge.summary()
        return {
          root_id: rootId(draft),
          name: summary.rootName ?? '',
          description: rootEntity(draft)?.properties.description?.[0]?.value ?? '',
          profile_id: summary.profileId ?? '',
          group_id: summary.groupId ?? '',
          path: summary.path ?? '',
          visibility: summary.visibility ?? 'group',
          entity_count: summary.entityCount,
          part_count: summary.partCount,
          types: summary.types,
          available_profiles: bridge.profiles(),
        }
      },
    }),

    list_parts: tool({
      description: 'Lists the data entities the draft points at, with their contentUrl.',
      inputSchema: schema<Record<string, never>>({}),
      execute: () => {
        const draft = bridge.draft()
        return [...partIds(draft)].map((id) => {
          const entity = findEntity(draft, id)
          return {
            id,
            types: entity?.types ?? [],
            name: entity?.properties.name?.[0]?.value ?? '',
            content_url: entity?.properties.contentUrl?.[0]?.value ?? '',
            encoding_format: entity?.properties.encodingFormat?.[0]?.value ?? '',
          }
        })
      },
    }),

    validate: tool({
      description: 'Runs the node check the Save button runs, and returns its findings.',
      inputSchema: schema<Record<string, never>>({}),
      execute: async () => {
        const { vocab, expectation } = bridge.advisory()
        const advisory = liveIssues(bridge.draft(), vocab, expectation).map((issue) => ({
          severity: issue.severity,
          message: issue.message,
          entity_id: issue.entityId,
        }))
        try {
          return { node: await bridge.validate(), advisory }
        } catch (cause) {
          return { node: null, advisory, error: failedWith(cause) }
        }
      },
    }),

    apply_profile: tool({
      description: 'Declares a realm metadata profile on the draft, loads its rules and seeds the rows it requires. '
        + 'Takes the profile id, its document_id or its name. An empty profile_id removes the declared profile again.',
      inputSchema: schema<{ profile_id: string }>({ profile_id: STRING }, ['profile_id']),
      execute: async ({ profile_id: profileId }) => {
        const wanted = profileId.trim()
        if (!wanted) return bridge.applyProfile('')
        const match = matchProfile(bridge.profiles(), wanted)
        if (isFailure(match)) return match
        if (!match.assignable) {
          return { error: `${quoted(match.name, 80)} cannot be declared on this draft: it is private to another group. ${PROFILE_SCOPE_REASON}` }
        }
        return bridge.applyProfile(match.id)
      },
    }),

    read_profile: tool({
      description: 'Reads a realm metadata profile with its entity and property rules. Takes the profile id, its '
        + 'document_id or its name; without one it reads the profile the draft declares.',
      inputSchema: schema<{ profile_id?: string }>({ profile_id: STRING }),
      execute: async ({ profile_id: profileId }) => {
        const wanted = profileId?.trim() || bridge.summary().profileId?.trim() || ''
        if (!wanted) return { error: 'The draft declares no profile. Name the profile to read.' }
        const match = matchProfile(bridge.profiles(), wanted)
        if (isFailure(match)) return match
        return bridge.readProfile(match.id)
      },
    }),

    set_dataset_location: tool({
      description: 'Sets where the draft is saved: the owning group_id, the path inside the group, and visibility '
        + '"public" or "group". A stored dataset keeps its group and path; only its visibility changes.',
      inputSchema: schema<DatasetLocation>({
        group_id: STRING,
        path: STRING,
        visibility: { type: 'string', enum: ['public', 'group'] },
      }),
      execute: (input) => {
        if (input.visibility && input.visibility !== 'public' && input.visibility !== 'group') {
          return { error: 'Visibility is "public" or "group".' }
        }
        return bridge.setLocation(input)
      },
    }),

    import_person_orcid: tool({
      description: 'Adds a Person entity from an ORCID identifier.',
      inputSchema: schema<{ orcid: string }>({ orcid: STRING }, ['orcid']),
      execute: async ({ orcid }) => {
        try {
          const record = await fetchOrcidRecord(orcid)
          const created = addEntity(bridge.draft(), {
            type: 'Person',
            id: record.id,
            properties: {
              name: rows(record.name) ?? [],
              ...(record.givenName ? { givenName: rows(record.givenName) ?? [] } : {}),
              ...(record.familyName ? { familyName: rows(record.familyName) ?? [] } : {}),
            },
          })
          const failure = commit(created.draft)
          if (failure) return failure
          remember(created.entity)
          return entityJson(created.entity)
        } catch (cause) {
          return { error: failedWith(cause) }
        }
      },
    }),

    import_organization_ror: tool({
      description: 'Adds an Organization entity from a ROR identifier.',
      inputSchema: schema<{ ror: string }>({ ror: STRING }, ['ror']),
      execute: async ({ ror }) => {
        try {
          const record = await fetchRorRecord(ror)
          const created = addEntity(bridge.draft(), {
            type: 'Organization',
            id: record.id,
            properties: {
              name: rows(record.name) ?? [],
              ...(record.url ? { url: rows(record.url) ?? [] } : {}),
            },
          })
          const failure = commit(created.draft)
          if (failure) return failure
          remember(created.entity)
          return entityJson(created.entity)
        } catch (cause) {
          return { error: failedWith(cause) }
        }
      },
    }),
  }
}

export { STALE_READ }
