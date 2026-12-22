// Portal feature switches. A realm admin turns features on or off for the realm and its groups
// (/system/realm/features); a node can turn one off for itself. A person's own `ui.feature.<key>`
// set to `off` only hides a feature that is on; it never turns one on.
import {
  AppWindow,
  Bell,
  Cable,
  GitBranch,
  Globe,
  KeyRound,
  Library,
  Link2,
  ListChecks,
  Lock,
  MapPinned,
  NotebookPen,
  Plug,
  Sparkles,
  Workflow,
  Zap,
} from '@lucide/vue'
import type { FeatureKey, FeatureReason, FeatureStateValue } from '@/lib/api/effectiveFeatures'
import { featureEnabled } from '@/lib/config'

/** The portal's name of a feature: the node's key, except `compute`, the older name of `runs`. */
export type PortalFeature =
  | 'compute'
  | 'workflows'
  | 'notebooks'
  | 'automations'
  | 'applets'
  | 'assistant'
  | 'plugins'
  | 'vault'
  | 'connectors'
  | 'shares'
  | 'placement'
  | 's3-keys'
  | 'profiles'
  | 'repositories'
  | 'watches'
  | 'federation'

export interface FeatureInfo {
  key: PortalFeature
  /** The key the node uses in the policy and in its answers. */
  node: FeatureKey
  label: string
  description: string
  icon: unknown
  /** The feature this one needs (Feature::parent). */
  needs?: PortalFeature
  /** Off until a realm admin turns it on (Feature::built_in). */
  offByDefault?: boolean
  /** What the node refuses while the feature is off. */
  stops: string
  /** What else happens while it is off. */
  note?: string
  /** What people can still do while it is off. */
  still?: string
  /** Deployment flags of which at least one must be on. */
  flags?: string[]
}

export const FEATURE_GROUPS: { label: string; features: FeatureInfo[] }[] = [
  {
    label: 'Compute',
    features: [
      { key: 'compute', node: 'runs', label: 'Runs', icon: Workflow, description: 'Start tool runs and jobs on compute nodes.', stops: 'New runs and jobs', flags: ['tes', 'jobs'] },
      { key: 'workflows', node: 'workflows', label: 'Workflows', icon: GitBranch, needs: 'compute', description: 'Build, import and run workflows.', stops: 'New workflow runs, new tools and new workflow versions', flags: ['workflows'] },
      { key: 'notebooks', node: 'notebooks', label: 'Notebooks', icon: NotebookPen, needs: 'compute', description: 'Interactive notebook sessions.', stops: 'New notebook sessions', flags: ['tes'] },
      {
        key: 'automations',
        node: 'automations',
        label: 'Automatic workflow starts',
        icon: Zap,
        needs: 'workflows',
        offByDefault: true,
        description: 'Workflows start by themselves: on a schedule, when data arrives or when a run ends.',
        stops: 'New and changed triggers other than Manual',
        note: 'Workflows set to start by themselves start nothing while it is off.',
        still: 'People can still start a workflow by hand.',
      },
    ],
  },
  {
    label: 'Apps and assistant',
    features: [
      { key: 'applets', node: 'applets', label: 'Applets', icon: AppWindow, offByDefault: true, description: 'Small pages and forms that others can use.', stops: 'New applets, builds and releases', note: 'Live applets are not served while it is off.' },
      { key: 'assistant', node: 'assistant', label: 'Assistant', icon: Sparkles, description: 'The chat assistant and its providers.', stops: 'New chats and calls to assistant providers' },
      { key: 'plugins', node: 'plugins', label: 'Plugins', icon: Plug, description: 'Install and run plugins in groups.', stops: 'New installs, plugin changes and hooks' },
    ],
  },
  {
    label: 'Data and access',
    features: [
      { key: 'vault', node: 'vault', label: 'Vault', icon: Lock, description: 'Encrypted secrets of people, groups and nodes.', stops: 'New secrets and reading secret values' },
      { key: 'connectors', node: 'connectors', label: 'Connectors', icon: Cable, description: 'Link external storage to groups.', stops: 'New and changed connectors' },
      { key: 'shares', node: 'shares', label: 'Shared links', icon: Link2, description: 'Links that open data without a sign-in.', stops: 'New shared links', note: 'Existing links stop opening while it is off.' },
      { key: 'placement', node: 'placement', label: 'Placement', icon: MapPinned, description: 'Choose where data and records are stored.', stops: 'Changes to where data and records are stored' },
      { key: 's3-keys', node: 's3-keys', label: 'S3 access keys', icon: KeyRound, description: 'Keys for S3 tools.', stops: 'New S3 access keys' },
    ],
  },
  {
    label: 'Metadata',
    features: [
      { key: 'profiles', node: 'profiles', label: 'Profiles', icon: ListChecks, description: 'Create and edit metadata profiles.', stops: 'New and changed profiles and new checks against them' },
      { key: 'repositories', node: 'repositories', label: 'Repositories', icon: Library, description: 'Import from and publish to repositories.', stops: 'New imports and publications' },
    ],
  },
  {
    label: 'Notices and realms',
    features: [
      { key: 'watches', node: 'watches', label: 'Watches', icon: Bell, description: 'Get notified about changes.', stops: 'New and changed watches' },
      { key: 'federation', node: 'federation', label: 'Federation', icon: Globe, description: 'Trust and exchange with other realms.', stops: 'New and changed trust with other realms' },
    ],
  },
]

export const FEATURES: FeatureInfo[] = FEATURE_GROUPS.flatMap((group) => group.features)

/** What still works while a feature is off. */
export const FEATURE_KEEPS = ['Stored data stays readable.', 'Running work continues.']

export interface FeatureContext {
  attributes: Record<string, string>
  /** The state for the person's group on the connected node; `unknown` until it answers. */
  inEffect: FeatureStateValue
  /** An older portal switch hides it from this person (`olderHides`). */
  olderHidden?: boolean
}

export interface OlderContext {
  /** The older flat map of /system/realm/portal-features; null while it is not known. */
  older: Record<string, boolean> | null
  attributes: Record<string, string>
  isRealmAdmin: boolean
  /** The layer that decided the feature on the node, when it answered. */
  reason?: FeatureReason
}

export function featureInfo(key: PortalFeature): FeatureInfo | undefined {
  return FEATURES.find((info) => info.key === key)
}

/** The feature of a node key, or undefined for a key this portal does not know. */
export function nodeFeature(key: string): FeatureInfo | undefined {
  return FEATURES.find((info) => info.node === key)
}

export function featureAttribute(key: PortalFeature): string {
  return `ui.feature.${key}`
}

/** "Workflows are", "Vault is". */
export function featureVerb(info: FeatureInfo): 'is' | 'are' {
  return info.label.endsWith('s') ? 'are' : 'is'
}

/** Whether this deployment serves the feature at all. */
export function featureAvailable(key: PortalFeature): boolean {
  const flags = featureInfo(key)?.flags
  return !flags || flags.some(featureEnabled)
}

/** Whether the person hid the feature from their own menus. */
export function hiddenByPerson(key: PortalFeature, attributes: Record<string, string>): boolean {
  return attributes[featureAttribute(key)] === 'off'
}

/** Offered in menus: served here, not off for the person's group, and not hidden by them. */
export function featureShown(key: PortalFeature, context: FeatureContext): boolean {
  return featureAvailable(key) && context.inEffect !== 'off' && !hiddenByPerson(key, context.attributes) && !context.olderHidden
}

/**
 * The older flat map hides a feature from members while the policy sets nothing for it, as it did
 * before the policy: realm admins see it, and a person's own stored `on` shows it.
 */
export function olderHides(key: PortalFeature, context: OlderContext): boolean {
  if (context.isRealmAdmin || context.older?.[key] !== false) return false
  if (context.attributes[featureAttribute(key)] === 'on') return false
  return context.reason !== 'realm' && context.reason !== 'group'
}
