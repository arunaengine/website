// A listing nested from the flat paths a tool passed: every folder with what it holds below it.
import type { TreeEntry } from './types'

export interface TreeRow {
  path: string
  name: string
  depth: number
  folder: boolean
  /** The size of a file, or of all files below a folder when each of them names one. */
  size?: number
  /** The files below a folder. */
  files: number
}

interface Node extends TreeRow {
  children: Node[]
  sized: boolean
}

/** The nested listing, folders before files and both by name. */
function treeOf(entries: readonly TreeEntry[]): Node[] {
  const top: Node[] = []
  const seen = new Map<string, Node>()
  const add = (path: string, folder: boolean): Node => {
    const known = seen.get(path)
    if (known) return known
    const cut = path.lastIndexOf('/')
    const parent = cut > 0 ? add(path.slice(0, cut), true) : null
    const node: Node = { path, name: path.slice(cut + 1), depth: parent ? parent.depth + 1 : 0, folder, files: 0, children: [], sized: true }
    seen.set(path, node)
    ;(parent?.children ?? top).push(node)
    return node
  }
  for (const entry of entries) {
    const node = add(entry.path, entry.kind === 'folder')
    if (entry.size !== undefined) node.size = entry.size
    else if (!node.folder) node.sized = false
  }
  const settle = (nodes: Node[]) => {
    nodes.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'en', { numeric: true }))
    for (const node of nodes) {
      if (!node.children.length) continue
      node.folder = true
      settle(node.children)
      node.files = node.children.reduce((sum, child) => sum + (child.folder ? child.files : 1), 0)
      node.sized = node.children.every((child) => child.sized)
      if (node.sized) node.size = node.children.reduce((sum, child) => sum + (child.size ?? 0), 0)
    }
  }
  settle(top)
  return top
}

/** The rows on screen while the folders in `open` are open. */
export function treeRows(entries: readonly TreeEntry[], open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (nodes: Node[]) => {
    for (const { children, sized: _sized, ...row } of nodes) {
      rows.push(row)
      if (row.folder && open.has(row.path)) walk(children)
    }
  }
  walk(treeOf(entries))
  return rows
}

/** The folders to open at first: from the top down, as long as the rows stay within `most`. */
export function openAtFirst(entries: readonly TreeEntry[], most: number): Set<string> {
  const open = new Set<string>()
  let count = treeRows(entries, open).length
  for (let level = treeOf(entries); level.length; level = level.flatMap((node) => (open.has(node.path) ? node.children : []))) {
    for (const node of level) {
      if (!node.children.length || count + node.children.length > most) continue
      open.add(node.path)
      count += node.children.length
    }
  }
  return open
}
