// Who may tag a dataset with which profile, in one place (decision P9). The
// portal shows the rule everywhere it matters; the node is the authority.
import type { MetadataProfile } from '@/data/types'

/**
 * Group-scoped assignment: a private profile is usable by datasets of its own
 * group, and public profiles by everyone (DECISIONS P9; the node resolves group
 * profiles through its validation channel). Off only for a node that predates it.
 */
export const GROUP_SCOPED_PROFILES: boolean = true

/** The one name of a profile: its document, as a path name is unique only in its group. */
export function profileKey(profile?: Pick<MetadataProfile, 'id' | 'documentId'>): string {
  return profile?.documentId ?? profile?.id ?? ''
}

/** The profile a stored name means: a document id, or an older path name that only one profile has. */
export function profileNamed(profiles: readonly MetadataProfile[], name?: string | null): MetadataProfile | undefined {
  const named = profiles.filter((profile) => profile.id === name)
  return profiles.find((profile) => name && profile.documentId === name) ?? (named.length === 1 ? named[0] : undefined)
}

export type ProfileScope = 'Public' | 'Group only' | 'Built-in'

/** True when a dataset in `groupId` may declare this profile. */
export function isAssignableProfile(profile: MetadataProfile, groupId?: string): boolean {
  if (profile.builtIn || profile.managed) return true
  return GROUP_SCOPED_PROFILES && Boolean(groupId) && profile.groupId === groupId
}

/** How the profile's reach is named in lists and badges. */
export function profileScope(profile: MetadataProfile): ProfileScope {
  if (profile.builtIn) return 'Built-in'
  return profile.managed ? 'Public' : 'Group only'
}

/** Why a profile the reader can see is missing from a dataset's picker. */
export const PROFILE_SCOPE_REASON = GROUP_SCOPED_PROFILES
  ? "Only public profiles and profiles of this dataset's group can be assigned."
  : 'Only public profiles can be assigned to a dataset.'

/** What a group-only profile is good for, while the node resolves public ones only. */
export const GROUP_PROFILE_HINT = GROUP_SCOPED_PROFILES
  ? 'For this group’s datasets'
  : 'Saved for this group. No dataset can declare it yet, the node resolves public profiles only.'
