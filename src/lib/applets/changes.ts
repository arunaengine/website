// What approving an applet version changes, as titled sections of short lines in the form of the
// workflow review: the node's diff for a member who writes, the request alone for one who reads.
import type { Applet, VersionDiff } from '@/lib/api/applets'
import { waitingSites } from './asking'
import { grantLines, type Names } from './grants'
import { accessChange, packageWords, reviewGroups } from './review'
import { commitText } from './versions'

export interface ChangeLine {
  /** Added, removed, or the same as now. */
  sign: '+' | '-' | ''
  text: string
}

export interface ChangeSection {
  title: string
  lines: ChangeLine[]
}

const same = (text: string): ChangeLine => ({ sign: '', text })
const SIGNS = { New: '+', Gone: '-', Same: '' } as const

/** The sections of the node's diff, the version and what it is compared with first. */
export function diffSections(diff: VersionDiff, names: Names = {}): ChangeSection[] {
  const base = diff.base === null ? 'No approved version yet' : `Compared with version ${diff.base}${diff.base === diff.live ? ', the live one' : ''}`
  const sections: ChangeSection[] = [
    { title: 'Version', lines: [same(`Version ${diff.version}, commit ${commitText(diff.commit_after)}`), same(base)] },
    { title: 'Who may open it', lines: [same(accessChange(diff))] },
    { title: 'Other sites that may frame it', lines: diff.origins_added.length ? diff.origins_added.map((origin) => ({ sign: '+', text: origin })) : [same('No new site')] },
  ]
  if (diff.domains.length) sections.push({ title: 'Custom domains', lines: diff.domains.map(same) })
  const groups = reviewGroups(diff, names)
  for (const group of groups) sections.push({ title: group.title, lines: group.lines.map((line) => ({ sign: SIGNS[line.mark], text: line.text })) })
  if (!groups.length) sections.push({ title: 'What it may use', lines: [same('It reads, writes and starts nothing, before and after.')] })
  const files = [
    ...diff.files.added.map((path): ChangeLine => ({ sign: '+', text: path })),
    ...diff.files.removed.map((path): ChangeLine => ({ sign: '-', text: path })),
    ...diff.files.changed.map((path) => same(`${path}, changed`)),
  ]
  sections.push({ title: 'Files', lines: files.length ? files : [same('No file changed.')] })
  const words = (entry: VersionDiff['packages']['added'][number]) => {
    const found = packageWords(entry)
    return `${entry.name} ${entry.version}, catalog ${found.catalog}, license ${found.license}`
  }
  const packages = [
    ...diff.packages.added.map((entry): ChangeLine => ({ sign: '+', text: words(entry) })),
    ...diff.packages.removed.map((entry): ChangeLine => ({ sign: '-', text: words(entry) })),
    ...diff.packages.changed.map((entry) => same(`${words(entry)}, new version`)),
  ]
  sections.push({ title: 'Packages', lines: packages.length ? packages : [same('No package changed.')] })
  return sections
}

/** What the waiting request asks for, read from the record by a person who may not read the diff. */
export function requestSections(applet: Pick<Applet, 'access' | 'pending' | 'embedding'>, names: Names = {}): ChangeSection[] {
  const pending = applet.pending
  if (!pending) return []
  const sites = waitingSites(applet)
  const asks = grantLines(pending.grants, names).map(([label, text]) => same(`${label}: ${text}`))
  return [
    { title: 'Version', lines: [same(`Version ${pending.version}`)] },
    { title: 'Who may open it', lines: [same(accessChange({ access_before: applet.access, access_after: pending.access }))] },
    { title: 'Other sites that may frame it', lines: sites.length ? sites.map((origin) => ({ sign: '+', text: origin })) : [same('No new site')] },
    { title: 'It asks for', lines: asks.length ? asks : [same('Nothing. It reads, starts and takes in nothing.')] },
  ]
}
