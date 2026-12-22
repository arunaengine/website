// One icon per entity kind, shared by the browser, the reference rows and the
// graph so the same thing never appears under two symbols.
import { Building2, Container, File as FileIcon, FileJson2, FolderTree, ListChecks, MapPin, Scale, Tag, UserRound, Workflow, Wrench } from '@lucide/vue'
import { typeLabel, typeName, type DraftEntity } from '@/lib/crate/editor'

const BY_TYPE: Record<string, typeof UserRound> = {
  Person: UserRound,
  Organization: Building2,
  File: FileIcon,
  MediaObject: FileIcon,
  Dataset: FolderTree,
  Place: MapPin,
  SoftwareApplication: Wrench,
  ContainerImage: Container,
  CreateAction: Workflow,
  Profile: ListChecks,
}

export function typeIcon(types: string[], isRoot = false) {
  if (isRoot) return FileJson2
  // A profile is also a creative work; the more telling type gives the icon.
  for (const type of types) {
    const icon = BY_TYPE[typeLabel(type)]
    if (icon) return icon
  }
  return Tag
}

/** What an entity is, in words: "creative work" is said only when nothing tells more. */
export function entityKind(entity: DraftEntity): string {
  if (entityIcon(entity) === Scale) return 'License'
  const telling = entity.types.filter((type) => typeLabel(type) !== 'CreativeWork')
  return (telling.length ? telling : entity.types).map(typeName).join(', ')
}

export function entityIcon(entity: DraftEntity | undefined, isRoot = false) {
  const icon = typeIcon(entity?.types ?? [], isRoot)
  return icon === Tag && /creativecommons\.org|spdx\.org|opensource\.org/.test(entity?.id ?? '') ? Scale : icon
}
