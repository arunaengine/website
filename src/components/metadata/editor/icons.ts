// One icon per entity kind, shared by the browser, the reference rows and the
// graph so the same thing never appears under two symbols.
import { Building2, File as FileIcon, FileJson2, FolderTree, Tag, User } from '@lucide/vue'
import { typeLabel, type DraftEntity } from '@/lib/crate/editor'

const BY_TYPE: Record<string, typeof User> = {
  Person: User,
  Organization: Building2,
  File: FileIcon,
  MediaObject: FileIcon,
  Dataset: FolderTree,
}

export function typeIcon(types: string[], isRoot = false) {
  if (isRoot) return FileJson2
  for (const type of types) {
    const icon = BY_TYPE[typeLabel(type)]
    if (icon) return icon
  }
  return Tag
}

export function entityIcon(entity: DraftEntity | undefined, isRoot = false) {
  return typeIcon(entity?.types ?? [], isRoot)
}
