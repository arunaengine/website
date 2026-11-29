// The shapes the datasets area keeps: documents, revisions and their ids.
import { hashParts } from '../random'
import type { Crate } from './crate'

export const GRAPH_PREFIX = 'https://w3id.org/aruna/'
export const PROFILE_PREFIX = 'https://w3id.org/aruna/profile/'

/** One accepted write: the metadata event and the Git commit of its ARC snapshot. */
export interface Revision {
  event: string
  commit: string
  parents: string[]
  crate: Crate
  atMs: number
  by: string
  message: string
}

export interface KeptChange {
  id: string
  branch: string | null
  tag: string | null
  revision: Revision
}

export interface SimDocument {
  id: string
  groupId: string
  path: string
  public: boolean
  createdAtMs: number
  /** Newest first per branch; `main` holds the live metadata. */
  branches: Map<string, Revision[]>
  tags: Map<string, string>
  /** Writes that lost a race between two holders, kept until merged or discarded. */
  conflicts: KeptChange[]
  location: { bucket: string; prefix: string; default: boolean }
}

/** A 40 hex digit commit id, the same for the same document, branch, parent and time. */
export function commitId(...parts: Array<string | number>): string {
  return [0, 1, 2, 3, 4].map((turn) => hashParts('commit', turn, ...parts).toString(16).padStart(8, '0')).join('')
}
