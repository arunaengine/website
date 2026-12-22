// The icon and the words of one entity of a dataset, shared by the browser, the reference rows and the graph.
import { Scale, Tag } from '@lucide/vue'
import { typeLabel, typeName, type DraftEntity } from '@/lib/crate/editor'
import { typeIcon } from '@/lib/profiles/entityTypes'

export { typeIcon }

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
