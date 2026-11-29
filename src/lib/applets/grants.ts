// What an applet may read, write and start, and its limits, as short labeled lines. A visitor limit
// counts uploads, form submissions and run starts together (runtime.rs), so its unit names all three.
import type { Applet, AppletGrants, AppletLimits } from '@/lib/api/applets'
import { formatBytes, formatNumber, truncateMiddle } from '@/lib/utils'
import { hasGrants } from './rights'

const NB = ' '

/** Names of things a line mentions; a missing name falls back to a short ID. */
export interface Names {
  workflow?: (id: string) => string | null | undefined
}

export type GrantLabel = 'Reads' | 'Refers to' | 'Starts' | 'Takes in files' | LimitLabel
export type LimitLabel = 'Each visitor' | 'All visitors together' | 'Largest upload' | 'Each run' | 'Runs at once'

/** A permission path without the realm, group and node it always starts with. */
export function shortPath(pattern: string): string {
  return pattern.replace(/^\/[^/]+\/g\/[^/]+\/data\/[^/]+\//, '')
}

export const uses = (count: number) => `${formatNumber(count)}${NB}${count === 1 ? 'upload, form or run' : 'uploads, forms or runs'}`

/** A run's time in whole hours or minutes: "1 hour", "15 min". */
export function durationWords(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes % 60 === 0) return `${formatNumber(minutes / 60)}${NB}${minutes === 60 ? 'hour' : 'hours'}`
  return `${formatNumber(minutes)}${NB}min`
}

const join = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/** One run's caps in words, "no cap" when none is set. */
export function runWords(cores: number | null, ramBytes: number | null, walltimeMs: number | null): string {
  const parts = [
    cores !== null ? `${formatNumber(cores)}${NB}${cores === 1 ? 'CPU core' : 'CPU cores'}` : null,
    ramBytes !== null ? `${formatBytes(ramBytes)} memory` : null,
    walltimeMs !== null ? durationWords(walltimeMs) : null,
  ].filter((part): part is string => part !== null)
  return parts.length ? `up to ${join(parts)}` : 'no cap'
}

function often(hourly: number | null, daily: number | null): string {
  if (hourly !== null && daily !== null) return `up to ${uses(hourly)} an hour and ${formatNumber(daily)} a day`
  if (hourly !== null) return `up to ${uses(hourly)} an hour`
  if (daily !== null) return `up to ${uses(daily)} a day`
  return 'no cap'
}

/** Every limit as a labeled sentence; a limit left empty reads "no cap". */
export function limitWords(limits: Partial<AppletLimits>): Array<[LimitLabel, string]> {
  const value = (key: keyof AppletLimits) => limits[key] ?? null
  const daily = value('applet_daily')
  const active = value('active_runs')
  return [
    ['Each visitor', often(value('visitor_hourly'), value('visitor_daily'))],
    ['All visitors together', daily !== null ? `up to ${uses(daily)} a day` : 'no cap'],
    ['Largest upload', value('upload_bytes') !== null ? formatBytes(value('upload_bytes')!) : 'no cap'],
    ['Each run', runWords(value('cpu_cores'), value('ram_bytes'), value('walltime_ms'))],
    ['Runs at once', active !== null ? `up to ${formatNumber(active)}` : 'no cap'],
  ]
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The grants as short lines, one fact each; limits only where one is set. */
export function grantLines(grants: AppletGrants | null, names: Names = {}): Array<[GrantLabel, string]> {
  if (!grants) return []
  const lines: Array<[GrantLabel, string]> = []
  for (const pattern of grants.read) lines.push(['Reads', shortPath(pattern)])
  for (const pattern of grants.references) lines.push(['Refers to', shortPath(pattern)])
  const start = grants.start
  if (start?.kind === 'workflow') {
    const name = names.workflow?.(start.workflow_id) ?? truncateMiddle(start.workflow_id, 8, 4)
    lines.push(['Starts', `Workflow ${name}, version${NB}${start.version}`])
  } else if (start) {
    lines.push(['Starts', `Tool ${start.tool_id} ${start.version}`])
  }
  if (grants.submissions) lines.push(['Takes in files', `${grants.submissions.bucket}/${grants.submissions.prefix}, one folder per visitor`])
  for (const [label, text] of limitWords(grants.limits)) if (text !== 'no cap') lines.push([label, capital(text)])
  return lines
}

/** One sentence on what approving the waiting version changes, from the record alone. */
export function requestText(applet: Pick<Applet, 'pending' | 'live_version'>): string | null {
  const pending = applet.pending
  if (!pending) return null
  const what = applet.live_version !== null ? `update of version ${applet.live_version}` : 'first approval'
  const count = grantLines(pending.grants).length
  const grants = hasGrants(pending.grants) ? `${count} ${count === 1 ? 'grant' : 'grants'}` : 'no grants'
  return `Version ${pending.version}, ${what}, ${grants}`
}
