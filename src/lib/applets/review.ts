// What the review of a waiting version shows: what changes in plain words, grouped by what a person
// asks, the warnings first, and who may decide (lifecycle.rs, review.rs).
import type { AppletGrants, DiffPackage, VersionDiff } from '@/lib/api/applets'
import { ACCESS_WORDS } from './access'
import { grantLines, type GrantLabel, type Names } from './grants'
import { hasGrants } from './rights'

export type Mark = 'New' | 'Gone' | 'Same'

export interface ReviewGroup {
  title: string
  lines: Array<{ mark: Mark; text: string }>
}

const GROUPS: ReadonlyArray<[string, readonly GrantLabel[]]> = [
  ['What it may read', ['Reads', 'Refers to']],
  ['Where it may write', ['Takes in files']],
  ['What it starts', ['Starts']],
  ['Limits', ['Each visitor', 'All visitors together', 'Largest upload', 'Each run', 'Runs at once']],
]

/** Each group with its new, gone and unchanged lines; a group empty before and after is left out. */
export function reviewGroups(diff: Pick<VersionDiff, 'grants_before' | 'grants_after'>, names: Names = {}): ReviewGroup[] {
  const of = (grants: AppletGrants, labels: readonly GrantLabel[]) =>
    grantLines(grants, names).filter(([label]) => labels.includes(label)).map(([label, text]) => (labels.length > 1 ? `${label}: ${text}` : text))
  return GROUPS.flatMap(([title, labels]) => {
    const before = of(diff.grants_before, labels)
    const after = of(diff.grants_after, labels)
    if (!before.length && !after.length) return []
    const lines = [
      ...after.filter((text) => !before.includes(text)).map((text) => ({ mark: 'New' as const, text })),
      ...before.filter((text) => !after.includes(text)).map((text) => ({ mark: 'Gone' as const, text })),
      ...after.filter((text) => before.includes(text)).map((text) => ({ mark: 'Same' as const, text })),
    ]
    return [{ title, lines }]
  })
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Who may open it, before and after. */
export function accessChange(diff: Pick<VersionDiff, 'access_before' | 'access_after'>): string {
  const after = lower(ACCESS_WORDS[diff.access_after].label)
  if (diff.access_before === diff.access_after) return `Stays: ${after}`
  return `From ${lower(ACCESS_WORDS[diff.access_before].label)} to ${after}`
}

export type WarningKind = 'unsandboxed' | 'shared_domains' | 'not_pending'

export interface ReviewWarning {
  kind: WarningKind
  title: string
  text: string
}

/** The warnings a review shows before the facts. */
export function reviewWarnings(diff: Pick<VersionDiff, 'unsandboxed' | 'shared_domains' | 'pending'>): ReviewWarning[] {
  const warnings: ReviewWarning[] = []
  if (diff.unsandboxed) warnings.push({ kind: 'unsandboxed', title: 'Runs without a kernel sandbox.', text: 'Work this applet starts may run on a backend of this node that declares no kernel sandbox.' })
  if (diff.shared_domains.length) warnings.push({ kind: 'shared_domains', title: 'Shared site.', text: `${diff.shared_domains.join(', ')} shares a domain with the portal, the API, S3 or the sign-in service.` })
  if (!diff.pending) warnings.push({ kind: 'not_pending', title: 'Nothing waits for approval of this version.', text: 'Access, grants and sites show the current settings unchanged.' })
  return warnings
}

/** A package line: its catalog version and license, or that it is outside the catalog. */
export function packageWords(entry: DiffPackage): { catalog: string; license: string; checked: boolean } {
  return {
    catalog: entry.catalogue_version ?? 'Not in the catalog',
    license: entry.license ?? 'Not checked',
    checked: entry.license !== null,
  }
}

export function fileCount(diff: Pick<VersionDiff, 'files'>): number {
  return diff.files.added.length + diff.files.changed.length + diff.files.removed.length
}

/** Who decides, in one sentence: grants need a group admin, a reject any member who writes. */
export function whoDecides(grants: AppletGrants, appletsOn: boolean | null, groupName: string): string {
  if (appletsOn !== true) return 'It can be approved once applets are on again. A member who writes the group\'s data may reject it.'
  if (hasGrants(grants)) return `It asks for grants, so a group admin of ${groupName} approves it. A member who writes the group's data may reject it.`
  return `A member who writes the data of ${groupName} approves or rejects it.`
}
