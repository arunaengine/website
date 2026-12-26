import { apiRequest, type ApiClientOptions } from './client'
import type { StorageLocation } from './versions'

interface EntityPage {
  entities: Array<{ document_id: string; subject_iri: string; name: string | null; types: string[] }>
  next_cursor: string | null
}

export function searchEntities(query: { group_id?: string; entity_type?: string; q?: string; cursor?: string; limit: number }, client: ApiClientOptions, signal?: AbortSignal): Promise<EntityPage> {
  return apiRequest('/metadata/entities/search', { query, signal }, client)
}

export interface MetadataDocumentListItem {
  document_id: string
  group_id: string
  document_path: string
  graph_iri: string
  public: boolean
  replicas: number
  created_at: string
  updated_at: string
  rocrate_summary?: unknown
}

export interface ListMetadataResponse {
  documents: MetadataDocumentListItem[]
  limit: number
  offset: number
  total_returned: number
  /** Approximate match count (estimated per group, may over- or under-count); absent on older nodes. */
  total_estimate?: number
  /** Where the next page starts; a page may be short or empty and still name one. Absent on older nodes. */
  next_cursor?: string
}

export interface MetadataRoCrateResponse {
  rocrate: unknown
  total_data_entities?: number | null
  returned_data_entities?: number | null
  next_offset?: number | null
  next_cursor?: string | null
  /** The event the full view reflects; absent for other views and on older nodes. */
  revision?: string | null
}

// GET /metadata/{id} and the response body of PUT /metadata/{id}/rocrate,
// POST /metadata (flattened): the registry summary without rocrate_summary.
export type MetadataDocumentSummary = Omit<MetadataDocumentListItem, 'rocrate_summary'> & SavedMetadata

/** What only the answer of a write carries; absent on older nodes. */
interface SavedMetadata {
  /** The newest accepted event, usable as `expected_revision` for a later replace. */
  revision?: string | null
  /** Property names of the saved crate that no context defines, so they are not kept: the first 50 and the count. */
  unknown_properties?: { names: string[]; total: number }
}

export interface ReplaceMetadataRoCrateRequest {
  rocrate: unknown
  // Omitted keeps the document's current visibility.
  public?: boolean
  // The revision the crate was based on; a newer edit answers 412.
  expected_revision?: string
  // Shown in the dataset history; omitted lets the node choose one.
  message?: string
}

// Optional on create; omitted means the default storage location.
type CreateStorage = { storage_location?: StorageLocation }

export interface SparqlResponse {
  kind: 'Solutions' | 'Boolean'
  value: Array<Record<string, string>> | boolean
  complete: boolean
  nodes_queried: number
  nodes_failed: number
  failed_partitions: string[]
}

// The backend deserializes CreateMetadataRequest as an untagged enum with
// deny_unknown_fields, so a request must match exactly one variant shape.
export interface CreateMetadataScaffoldRequest {
  group_id: string
  path: string
  name: string
  description: string
  date_published: string
  license: string
  public?: boolean
  message?: string
}

export interface CreateMetadataRoCrateRequest {
  group_id: string
  path: string
  public?: boolean
  rocrate: unknown
  message?: string
}

export type CreateMetadataRequest = (CreateMetadataScaffoldRequest | CreateMetadataRoCrateRequest) & CreateStorage

// The API flattens the summary fields onto the response body
// (CreateMetadataResponse uses #[serde(flatten)]).
export type CreateMetadataResponse = MetadataDocumentListItem & SavedMetadata
