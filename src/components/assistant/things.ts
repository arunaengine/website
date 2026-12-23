// The icon of each kind of thing the assistant changes, the same as on the pages of the portal.
import type { Component } from 'vue'
import { AppWindow, Database, File, FileJson2, Folder, GitBranch, LayoutDashboard, ListChecks, NotebookPen, Package, SquarePen, Tag, Workflow } from '@lucide/vue'
import type { Thing } from '@/lib/assistant/types'

const ICONS: Record<Thing, Component> = {
  dataset: FileJson2,
  profile: ListChecks,
  entity: Tag,
  bucket: Package,
  folder: Folder,
  file: File,
  run: Workflow,
  workflow: GitBranch,
  notebook: NotebookPen,
  applet: AppWindow,
  desk: LayoutDashboard,
  query: Database,
  tool: SquarePen,
}

export const thingIcon = (thing: Thing): Component => (Object.hasOwn(ICONS, thing) ? ICONS[thing] : SquarePen)
