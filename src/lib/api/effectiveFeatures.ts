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
