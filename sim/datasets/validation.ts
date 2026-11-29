// The Profile verdict of a crate: which Profile its root conforms to and what that Profile finds.
import type { ProfileValidationFinding, ProfileValidationStatusResponse } from '../../src/lib/api/profileValidation'
import { refIds, rootOf, type Crate } from './crate'
import { processRunFindings, profileFindings } from './profile'
import { PROFILE_PREFIX, type SimDocument } from './model'
import type { DatasetStore } from './store'

export const EVALUATOR = 'craqle-shacl-core/0.3'
const PROCESS_RUN = 'https://w3id.org/ro/wfrun/process/0.5'

export interface Verdict {
  state: 'not_profiled' | 'valid' | 'invalid'
  profileId: string | null
  profileIri: string | null
  profileRevision: string | null
  findings: ProfileValidationFinding[]
}

/** A group Profile resolves for its own group, a public one for every group. */
export function verdictOf(store: DatasetStore, crate: Crate, groupId: string | null): Verdict {
  const conforms = refIds(rootOf(crate)?.conformsTo)
  const local = conforms.find((id) => id.startsWith(PROFILE_PREFIX))
  if (local) {
    const profileId = local.slice(PROFILE_PREFIX.length)
    const profile = store.documents.get(profileId)
    if (!profile || !(profile.public || profile.groupId === groupId)) {
      const finding: ProfileValidationFinding = { code: 'profile_not_registered', severity: 'violation', focus_node: './', path: null, rule: 'profile_not_registered', message: `No registered Profile answers ${local}.`, profile_revision: null, completeness: 'complete' }
      return { state: 'invalid', profileId, profileIri: local, profileRevision: null, findings: [finding] }
    }
    const revision = store.head(profile).event
    const findings = profileFindings(crate, store.head(profile).crate, revision)
    return { state: findings.length ? 'invalid' : 'valid', profileId, profileIri: local, profileRevision: revision, findings }
  }
  if (conforms.includes(PROCESS_RUN)) {
    const findings = processRunFindings(crate)
    return { state: findings.length ? 'invalid' : 'valid', profileId: null, profileIri: PROCESS_RUN, profileRevision: 'builtin', findings }
  }
  return { state: 'not_profiled', profileId: null, profileIri: null, profileRevision: null, findings: [] }
}

/** The stored status of the document's current revision, validated when it was accepted. */
export function statusOf(store: DatasetStore, document: SimDocument): ProfileValidationStatusResponse {
  const head = store.head(document)
  const verdict = verdictOf(store, head.crate, document.groupId)
  return {
    document_id: document.id,
    dataset_revision: head.event,
    state: verdict.state,
    profile_id: verdict.profileId,
    profile_iri: verdict.profileIri,
    profile_revision: verdict.profileRevision,
    evaluator: EVALUATOR,
    validated_at_ms: head.atMs,
    findings: verdict.findings,
    completeness: 'complete',
    stale_reason: null,
  }
}
