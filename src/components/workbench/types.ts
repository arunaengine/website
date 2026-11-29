// The shapes the Workbench stores and hands around: window kinds, windows, layouts and file references.

/** Every kind of window the Desk can hold; `KINDS` in kinds.ts describes each one. */
export type WindowKind =
  | 'files'
  | 'start'
  | 'create'
  | 'number'
  | 'chart'
  | 'table'
  | 'list'
  | 'note'
  | 'file'
  | 'applet'
  | 'assistant'

/** One window on the Desk. `x`, `y`, `w` and `h` count grid steps of 24 px from the top left. */
export interface WindowSpec {
  /** Unique within its layout. */
  id: string
  kind: WindowKind
  /** The name a person gave the window; null shows the kind's name. */
  title: string | null
  x: number
  y: number
  w: number
  h: number
  /** What the window shows, owned by its kind and stored with the layout. Keep it small. */
  settings: Record<string, unknown>
}

/** One personal layout of the Desk, a name and its windows. A layout and a board are one thing. */
export interface LayoutSpec {
  id: string
  name: string
  windows: WindowSpec[]
}

/**
 * A file or folder in a bucket; a folder key ends with `/`. `nodeId` names the node that holds
 * the bucket, null while it is not known; a reader resolves it before any call to that node.
 */
export interface FileRef {
  nodeId: string | null
  bucket: string
  key: string
}
