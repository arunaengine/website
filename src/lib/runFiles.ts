// The files of a run record as one tree: a folder row for each place its inputs came from and its
// results went to, then everything else the dataset lists. A file inside a listed folder stays there.
import { parseDataIdentity } from '@/lib/crate/dataIdentity'
import type { DataEntityNode } from '@/lib/dataEntities'
import { groupFiles, type FileGroup } from '@/lib/fileGroups'
import { sourceHost, type RunCrateFileRef, type RunCrateModel } from '@/lib/runCrate'

export type RunRole = 'inputs' | 'results'

export interface RunFolder {
  role: RunRole
  group: FileGroup
}

export interface RunRow extends DataEntityNode {
  /** Set on a folder row this tree adds. */
  folder?: RunFolder
  /** What the run says about the file. */
  file?: RunCrateFileRef
}

/** The roles of each file, by its id; one file can be an input and a result. */
export function runRoles(run: RunCrateModel): Map<string, Set<RunRole>> {
  const roles = new Map<string, Set<RunRole>>()
  const add = (files: RunCrateFileRef[], role: RunRole) =>
    files.forEach((file) => roles.set(file.id, (roles.get(file.id) ?? new Set<RunRole>()).add(role)))
  add(run.inputs, 'inputs')
  add(run.outputs, 'results')
  return roles
}

// A stored file's own name ("genome.fasta") says more than the input's name ("genome"); a file
// below the shared folder reads by its path from there.
function fileLabel(file: RunCrateFileRef, group: FileGroup, endpoint?: string | null): string {
  const key = parseDataIdentity(file, endpoint).s3?.key
  if (key?.startsWith(group.folder) && key.length > group.folder.length) return key.slice(group.folder.length)
  return file.name.split('/').filter(Boolean).pop() ?? file.name
}

export function runFileTree(tree: DataEntityNode[], run: RunCrateModel, endpoint?: string | null): RunRow[] {
  const byId = new Map(tree.map((row) => [row.id, row]))
  const refs = new Map([...run.inputs, ...run.outputs].map((file) => [file.id, file]))
  const placed = new Set<string>()
  const rows: RunRow[] = []
  // The database and release an input belongs to name its folder, so they need no row of their own.
  const parts = new Set<string>()

  const add = (role: RunRole, files: RunCrateFileRef[]) => {
    const loose = files.filter((file) => {
      const row = byId.get(file.id)
      return !placed.has(file.id) && !(row && (row.directory || row.depth))
    })
    for (const group of groupFiles(loose, endpoint, 1)) {
      group.files.forEach((file) => placed.add(file.id))
      ;[group.database, group.release].forEach((part) => part && parts.add(part.id))
      const known = Boolean(group.bucket || group.database || group.release)
      const id = `run:${role}:${group.key}`
      if (known) {
        rows.push({ id, name: role === 'inputs' ? 'Inputs' : 'Results', types: [], depth: 0, parentId: '', directory: true, childIds: group.files.map((file) => file.id), folder: { role, group } })
      }
      for (const file of group.files) {
        const row = byId.get(file.id) ?? { id: file.id, types: ['File'], contentSize: file.contentSize, contentUrl: file.contentUrl, contentUrls: file.contentUrls, directory: false, childIds: [] }
        rows.push({ ...row, name: fileLabel(file, group, endpoint), depth: known ? 1 : 0, parentId: known ? id : '', file })
      }
    }
  }
  add('inputs', run.inputs)
  add('results', run.outputs)
  const rest = tree.filter((row) => !placed.has(row.id) && !(parts.has(row.id) && !row.childIds.length))
  return [...rows, ...rest.map((row) => ({ ...row, file: refs.get(row.id) }))]
}

/** The rows of one role with the folders above them, and everything inside a folder of that role. */
export function rowsOfRole(rows: RunRow[], roles: Map<string, Set<RunRole>>, role: RunRole): RunRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const isRole = (row: RunRow) => row.folder?.role === role || Boolean(roles.get(row.id)?.has(role))
  const kept = new Set<string>()
  for (const row of rows) {
    const line: RunRow[] = []
    for (let above: RunRow | undefined = row; above; above = byId.get(above.parentId)) line.push(above)
    if (isRole(row)) line.forEach((above) => kept.add(above.id))
    // A file listed below a folder of both kinds follows its own role, not its neighbor's.
    else if (!roles.has(row.id) && line.some((above) => above !== row && isRole(above))) kept.add(row.id)
  }
  return rows.filter((row) => kept.has(row.id))
}

/** The release and links that say which database or release a folder of files is. */
export function folderNote(group: FileGroup): { name: string; release: string; links: string[] } {
  const version = group.release?.version ?? group.database?.version
  return {
    name: group.database?.name ?? group.release?.name ?? '',
    release: version ? `Release ${version}` : '',
    links: [...new Set([...(group.database?.links ?? []), ...(group.release?.links ?? [])])],
  }
}

/** What the run says about one file beyond its name; `deviceName` names a device of the realm. */
export function fileNotes(file: RunCrateFileRef | undefined, deviceName: (id: string) => string): string[] {
  if (!file) return []
  const named = Boolean(file.partOf?.length)
  return [
    file.device ? `From ${deviceName(file.device) || 'a device'}` : '',
    file.version && !named ? `Release ${file.version}` : '',
    file.identifier && !named ? `DOI ${file.identifier}` : '',
    file.servedBy ? `Read from ${sourceHost(file.servedBy)}` : '',
  ].filter(Boolean)
}
