// The features in effect on the answering node (/system/realm/features/effective).
// Any realm member reads them; with a group the caller needs READ on it. Older nodes lack the route.
import { apiRequest, type ApiClientOptions } from './client'

/** The feature keys the node knows today; an answer may carry more. */
export type FeatureKey =
  | 'runs'
  | 'workflows'
  | 'notebooks'
  | 'applets'
  | 'vault'
  | 'assistant'
  | 'plugins'
  | 'connectors'
  | 'shares'
  | 'placement'
  | 'profiles'
  | 'repositories'
  | 's3-keys'
  | 'watches'
  | 'federation'
  | 'automations'

/** `unknown` while the node cannot read the realm configuration. */
export type FeatureStateValue = 'on' | 'off' | 'unknown'

/** The layer that decided the state; `unreadable` goes with `unknown`. */
export type FeatureReason = 'node' | 'realm' | 'group' | 'default' | 'dependency' | 'unreadable'

export interface FeatureState {
  state: FeatureStateValue
  reason: FeatureReason
  /** The needed feature, present only while that one is off. */
  dependency?: FeatureKey
}

export interface EffectiveFeatures {
  /** The node that answered; another node of the realm can answer differently. */
  node_id: string
  /** Null for the realm level answer. */
  group_id: string | null
  features: Record<string, FeatureState>
}

/** The features in effect on this node, for one group or at realm level without one. */
export function getEffectiveFeatures(groupId?: string | null, client: ApiClientOptions = {}) {
  return apiRequest<EffectiveFeatures>('/system/realm/features/effective', { query: { group_id: groupId } }, client)
}

/** How the realm sets one feature; `forced_off` ignores group exceptions. */
export type FeatureSetting = { mode: 'scoped'; default: boolean; groups: Record<string, boolean> } | { mode: 'forced_off' }

/** The realm feature policy by key; a missing key uses its built-in default. */
export interface FeaturePolicy {
  features: Record<string, FeatureSetting>
  /** The stored revision, on a node that keeps one; a save names it as `expected_revision`. */
  revision?: string | number | null
}

/** The stored policy; needs READ on the realm configuration admin path. */
export function getFeaturePolicy(client: ApiClientOptions = {}) {
  return apiRequest<FeaturePolicy>('/system/realm/features', {}, client)
}

/**
 * Replaces the whole policy. With `expected` the node refuses the save with 409 once another
 * save changed the revision; without a revision a later write wins.
 */
export function setFeaturePolicy(policy: FeaturePolicy, client: ApiClientOptions = {}, expected?: string | number | null) {
  const body = expected === undefined || expected === null ? { features: policy.features } : { features: policy.features, expected_revision: expected }
  return apiRequest<FeaturePolicy>('/system/realm/features', { method: 'PUT', body: JSON.stringify(body) }, client)
}
