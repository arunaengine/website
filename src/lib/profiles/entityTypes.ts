// Curated, extensible catalogue of RO-Crate entity types offered in the profile
// builder. URIs keep the `http://schema.org/<Type>` convention so isDatasetType
// (suffix `/Dataset`) and schemaFromEntityRules resolve types unchanged. Authors
// can add their own types, remembered as a user preference in localStorage.

import type { Component } from 'vue'
import { Building2, Container, File as FileIcon, FileJson2, FolderTree, ListChecks, MapPin, Tag, UserRound, Workflow, Wrench } from '@lucide/vue'
import { termNameFromUri } from './uri'

// One icon per entity kind, so the same thing never appears under two symbols in the profile pages,
// the dataset editor and the graph.
const TYPE_ICONS: Record<string, Component> = {
  Person: UserRound,
  Organization: Building2,
  File: FileIcon,
  MediaObject: FileIcon,
  Dataset: FolderTree,
  Place: MapPin,
  SoftwareApplication: Wrench,
  ContainerImage: Container,
  CreateAction: Workflow,
  Profile: ListChecks,
}

export function typeIcon(types: readonly string[], isRoot = false): Component {
  if (isRoot) return FileJson2
  // A profile is also a creative work; the more telling type gives the icon.
  for (const type of types) {
    const icon = TYPE_ICONS[termNameFromUri(type)]
    if (icon) return icon
  }
  return Tag
}

// Short human label for a type URI ("http://schema.org/Person" -> "Person").
// A thin re-export of the shared term-name helper so entity-type call sites read
// intent-fully; both names resolve identically.
export { termNameFromUri as entityTypeLabel } from './uri'

// A type in plain words: "ContainerImage" reads as "Container image". Names that say nothing outside
// the vocabulary get the word people use.
const TYPE_WORDS: Record<string, string> = { CreateAction: 'Run action', MediaObject: 'File' }

export function entityTypeWords(type: string): string {
  const name = termNameFromUri(type)
  return TYPE_WORDS[name] ?? name.replace(/([a-z0-9])([A-Z])(?=[a-z])/g, (_, before: string, next: string) => `${before} ${next.toLowerCase()}`)
}

export interface EntityTypeOption {
  uri: string
  label: string
  description: string
}

export interface CustomEntityType {
  uri: string
  label: string
}

export const CURATED_ENTITY_TYPES: EntityTypeOption[] = [
  { uri: 'http://schema.org/Dataset', label: 'Dataset', description: 'A collection of data, the root Dataset and any nested datasets.' },
  { uri: 'http://schema.org/Person', label: 'Person', description: 'A person, e.g. an author, creator or contributor.' },
  { uri: 'http://schema.org/Organization', label: 'Organization', description: 'An organization such as a lab, institution or publisher.' },
  { uri: 'http://schema.org/CreativeWork', label: 'CreativeWork', description: 'A generic creative work referenced by the RO-Crate.' },
  { uri: 'http://schema.org/ScholarlyArticle', label: 'ScholarlyArticle', description: 'A scholarly article or publication.' },
  { uri: 'http://schema.org/SoftwareSourceCode', label: 'SoftwareSourceCode', description: 'Source code for a piece of software.' },
  { uri: 'http://schema.org/SoftwareApplication', label: 'SoftwareApplication', description: 'A runnable software application or tool.' },
  { uri: 'http://schema.org/MediaObject', label: 'MediaObject', description: 'A media file such as audio, video or a document.' },
  { uri: 'http://schema.org/ImageObject', label: 'ImageObject', description: 'An image file.' },
  { uri: 'http://schema.org/Place', label: 'Place', description: 'A geographic location or place.' },
  { uri: 'http://schema.org/Event', label: 'Event', description: 'An event such as a run, experiment or workshop.' },
  { uri: 'http://schema.org/ContactPoint', label: 'ContactPoint', description: 'A contact point for a person or organization.' },
  { uri: 'http://schema.org/DefinedTerm', label: 'DefinedTerm', description: 'A term from a controlled vocabulary or ontology.' },
  { uri: 'http://schema.org/Taxon', label: 'Taxon', description: 'A biological taxon, e.g. a species.' },
]

const CUSTOM_TYPES_KEY = 'aruna.customEntityTypes'
const CURATED_URIS = new Set(CURATED_ENTITY_TYPES.map((type) => type.uri))

export function loadCustomEntityTypes(): CustomEntityType[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TYPES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Partial<CustomEntityType> => Boolean(item) && typeof item.uri === 'string')
      .map((item) => ({ uri: item.uri as string, label: item.label || termNameFromUri(item.uri as string) }))
  } catch {
    return []
  }
}

// Remember a user-entered custom type so it appears as a normal option next time.
// Curated URIs and duplicates are skipped. Returns the updated custom list.
export function saveCustomEntityType(uri: string): CustomEntityType[] {
  const existing = loadCustomEntityTypes()
  if (CURATED_URIS.has(uri) || existing.some((type) => type.uri === uri)) return existing
  const next = [...existing, { uri, label: termNameFromUri(uri) }]
  try {
    localStorage.setItem(CUSTOM_TYPES_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage failures (private mode, quota); the option still shows this session.
  }
  return next
}
